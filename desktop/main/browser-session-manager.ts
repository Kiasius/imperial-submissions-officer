import { BrowserWindow, session, type Session, type WebContents } from "electron";
import { APP_NAME } from "../../lib/branding";
import { HUMAN_VERIFICATION_PATTERN } from "./connectors/authentication-state";
import { isAllowedCredentialFormAction, isAllowedCredentialUrl } from "./credential-origin";
import { removePartitionDirectory } from "./storage-maintenance";

const DEFAULT_BACKGROUND_WINDOW_IDLE_MS = 180_000; // Reclaim idle hidden renderers 3 minutes after sync completes
const DEFAULT_NAVIGATION_TIMEOUT_MS = 30_000;
const DEFAULT_EVALUATE_TIMEOUT_MS = 12_000;

export type CapturedPage = {
  platform: "research-square" | "ssrn" | "scholarone" | "snapp" | "editorial-manager" | "taylor-francis" | "mdpi";
  pageUrl: string;
  pageTitle: string;
  pageText: string;
  tables: Array<Array<Array<{ text: string; lines: string[]; href: string | null }>>>;
  links: Array<{ text: string; href: string }>;
  blocks: Array<{ text: string; links: Array<{ text: string; href: string }> }>;
  capturedAt: string;
  loginSignals: {
    passwordField: boolean;
    loginText: boolean;
    authenticatedText: boolean;
    researchSquareUserApi: boolean | null;
  };
};

type BrowserAccount = {
  id: string;
  label?: string;
  platformKey: "research-square" | "ssrn" | "scholarone" | "snapp" | "editorial-manager" | "taylor-francis" | "mdpi" | "tracking-url";
  profilePartition: string;
  loginUrl: string;
  dashboardUrl: string | null;
};

const allowedRemoteProtocol = (value: string) => {
  try { return new URL(value).protocol === "https:"; }
  catch { return false; }
};

export class BrowserSessionManager {
  private readonly accountWindows = new Map<string, Set<BrowserWindow>>();
  private readonly primaryWindows = new Map<string, BrowserWindow>();
  private readonly backgroundWindows = new Map<string, BrowserWindow>();
  private readonly backgroundEvictionTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly activeAccountOps = new Map<string, number>();
  private readonly credentialSubmissions = new Map<string, string>();
  private readonly credentialFilledPages = new Map<string, string>();
  private readonly authenticatedUrls = new Map<string, string>();
  private readonly lastBackgroundLoginAt = new Map<string, number>();
  private readonly profileSessions = new Map<string, Session>();
  private readonly pendingProfileFlushes = new Map<string, ReturnType<typeof setTimeout>>();
  private interactiveSettledListener: ((accountId: string) => void) | null = null;
  private isShuttingDown = false;

  constructor(
    private readonly dataDirectory?: string,
    private readonly backgroundWindowIdleMs = DEFAULT_BACKGROUND_WINDOW_IDLE_MS,
  ) {}

  async openInteractive(account: BrowserAccount, target = account.loginUrl, options?: { forceReload?: boolean }): Promise<void> {
    const existing = this.bestWindow(account.id);
    if (existing) {
      this.primaryWindows.set(account.id, existing);
      existing.show();
      existing.focus();
      await this.navigate(existing.webContents, target, options?.forceReload);
      return;
    }
    const window = this.createRemoteWindow(account, false);
    this.primaryWindows.set(account.id, window);
    await this.navigate(window.webContents, target, options?.forceReload);
    window.show();
  }

  onInteractiveSettled(listener: (accountId: string) => void): void {
    this.interactiveSettledListener = listener;
  }

  resetCredentialAssistance(account: BrowserAccount): void {
    this.credentialSubmissions.delete(account.id);
    this.credentialFilledPages.delete(account.id);
  }

  async capture(account: BrowserAccount, target?: string, options?: { forceReload?: boolean }): Promise<CapturedPage> {
    const destination = target ?? account.dashboardUrl ?? account.loginUrl;
    this.beginAccountOp(account.id);
    if (account.platformKey === "snapp") {
      try {
        const primary = this.primaryWindows.get(account.id);
        if (primary && !primary.isDestroyed()) {
          // Springer Nature keeps part of its authenticated SPA state in the
          // verification window itself. A second BrowserWindow can therefore be
          // redirected back to sign-in even though it shares the same Electron
          // session partition. Reuse the persistent verification window for
          // SNAPP checks; closing it in the toolbar only hides it, so scheduled
          // work can continue without discarding this window-scoped state.
          return await this.capturePersistentPrimary(primary, destination, account.platformKey);
        }
        // Start a durable visible SNAPP browser even when the application was
        // just relaunched. It shares the encrypted account session and becomes
        // the reusable primary window for every manuscript URL.
        const window = this.createRemoteWindow(account, account.platformKey !== "snapp");
        this.primaryWindows.set(account.id, window);
        return await this.capturePersistentPrimary(window, destination, account.platformKey);
      } finally {
        this.endAccountOp(account.id);
      }
    }
    // Keep one hidden browser per account instead of creating a fresh renderer
    // for every poll. ScholarOne and several publisher identity pages retain a
    // small part of their authenticated journey in window-scoped storage. The
    // persistent account partition keeps cookies/local storage on disk, while
    // this reusable hidden window keeps that short-lived state between checks.
    // It is never shown by a normal or scheduled synchronization.
    const window = this.backgroundWindow(account);
    const needsRenderedInteraction = account.platformKey === "taylor-francis";
    if (needsRenderedInteraction) {
      // T&F's Angular article accordion ignores input while its BrowserWindow
      // is fully hidden. Render the reusable account window transparently and
      // off-screen so native disclosure clicks work without flashing a login
      // or dashboard window in front of the user.
      window.setOpacity(0);
      window.setPosition(-10_000, -10_000, false);
      window.showInactive();
      window.webContents.focus();
    }
    try {
      const isScholarOneRoot = account.platformKey === "scholarone"
        && sameDocument(destination, account.dashboardUrl ?? account.loginUrl);
      if (isScholarOneRoot) {
        const currentUrl = window.webContents.getURL();
        const justLoggedIn = Date.now() - (this.lastBackgroundLoginAt.get(account.id) ?? 0) < 30_000;
        // ScholarOne's bare journal root (/site) frequently renders the login
        // form even while the hidden window already holds an active Author
        // Center session (URL_MASK / NEXT_PAGE). Stay inside the authenticated
        // session instead of navigating back to the bare login URL.
        if (sameScholarOneSite(currentUrl, destination) && !sameDocument(currentUrl, destination)) {
          if (justLoggedIn) {
            await preparePlatformPage(window.webContents, account.platformKey).catch(() => undefined);
            const captured = await captureVisiblePage(window.webContents, account.platformKey);
            if (confirmedAuthenticatedLanding(captured)) {
              this.authenticatedUrls.set(account.id, captured.pageUrl);
              return captured;
            }
          } else {
            try {
              window.webContents.reload();
              await waitForSettledPage(window.webContents);
              await preparePlatformPage(window.webContents, account.platformKey).catch(() => undefined);
              const reloaded = await captureVisiblePage(window.webContents, account.platformKey);
              if (confirmedAuthenticatedLanding(reloaded)) {
                this.authenticatedUrls.set(account.id, reloaded.pageUrl);
                return reloaded;
              }
            } catch {
              // Fall back to the journal root below if the reload fails.
            }
          }
        } else {
          const rememberedUrl = this.authenticatedUrls.get(account.id);
          if (rememberedUrl && sameScholarOneSite(rememberedUrl, destination) && !sameDocument(rememberedUrl, destination)) {
            try {
              await this.navigate(window.webContents, rememberedUrl);
              await waitForSettledPage(window.webContents);
              await preparePlatformPage(window.webContents, account.platformKey).catch(() => undefined);
              const resumed = await captureVisiblePage(window.webContents, account.platformKey);
              if (confirmedAuthenticatedLanding(resumed)) {
                this.authenticatedUrls.set(account.id, resumed.pageUrl);
                return resumed;
              }
            } catch {
              // Fall back to the journal root below if the remembered URL expired.
            }
          }
        }
      }
      await this.navigate(window.webContents, destination, options?.forceReload);
      await waitForSettledPage(window.webContents);
      await preparePlatformPage(window.webContents, account.platformKey).catch(() => undefined);
      const captured = await captureVisiblePage(window.webContents, account.platformKey);
      if (account.platformKey === "scholarone" && confirmedAuthenticatedLanding(captured)) {
        this.authenticatedUrls.set(account.id, captured.pageUrl);
      }
      return captured;
    } finally {
      if (needsRenderedInteraction && !window.isDestroyed()) window.hide();
      this.endAccountOp(account.id);
      this.scheduleBackgroundEviction(account);
    }
  }

  async attemptBackgroundLogin(
    account: BrowserAccount,
    target: string,
    credentials: { username: string; password: string },
  ): Promise<CapturedPage> {
    this.beginAccountOp(account.id);
    try {
      // SNAPP authentication and manuscript capture must share window-scoped
      // state as well as cookies. Recover the window used by capture().
      let window = account.platformKey === "snapp" ? this.primaryWindows.get(account.id) : undefined;
      if (!window || window.isDestroyed()) {
        window = this.backgroundWindow(account);
        if (account.platformKey === "snapp") this.primaryWindows.set(account.id, window);
      }
      this.resetCredentialAssistance(account);
      await this.navigate(window.webContents, target, true);
      await waitForSettledPage(window.webContents).catch(() => undefined);
      let last = await captureAuthenticationPage(window.webContents, account.platformKey);
      let submitAttempts = 0;
      let stalledAfterSubmit = 0;
      for (let attempt = 0; attempt < 18; attempt += 1) {
        if (confirmedAuthenticatedLanding(last)) break;
        if (account.platformKey === "scholarone" && !last.loginSignals.passwordField
          && /session (?:has )?(?:expired|timed out)|please log in again|your session expired/i.test(last.pageText)) {
          await this.navigate(window.webContents, target, true).catch(() => undefined);
          await waitForSettledPage(window.webContents).catch(() => undefined);
          last = await captureAuthenticationPage(window.webContents, account.platformKey);
          continue;
        }
        if (stalledAfterSubmit >= 2 && submitAttempts < 3) {
          this.resetCredentialAssistance(account);
          stalledAfterSubmit = 0;
        }
        const action = await this.assistLogin(account, credentials, window, { useDomFallback: submitAttempts >= 1 });
        if (action === "SUBMITTED") {
          submitAttempts += 1;
          stalledAfterSubmit = 0;
        } else if (action === "NONE" && submitAttempts > 0) {
          stalledAfterSubmit += 1;
        }
        await new Promise((resolve) => setTimeout(resolve, attempt < 3 ? 750 : 1_000));
        await waitForSettledPage(window.webContents).catch(() => undefined);
        last = await captureAuthenticationPage(window.webContents, account.platformKey);
        if (HUMAN_VERIFICATION_PATTERN.test(last.pageText)) break;
      }
      // ScholarOne may finish login on a role-selection page whose only
      // authenticated control is “Author”. Enter it before classifying the
      // result so a successful silent login is not mistaken for a challenge.
      await preparePlatformPage(window.webContents, account.platformKey).catch(() => undefined);
      last = await captureAuthenticationPage(window.webContents, account.platformKey);
      if (account.platformKey === "scholarone" && confirmedAuthenticatedLanding(last)) {
        this.lastBackgroundLoginAt.set(account.id, Date.now());
        this.authenticatedUrls.set(account.id, last.pageUrl);
      }
      await this.flushProfile(account);
      return last;
    } finally {
      this.endAccountOp(account.id);
      if (account.platformKey !== "snapp") this.scheduleBackgroundEviction(account);
    }
  }

  private async capturePersistentPrimary(
    window: BrowserWindow,
    destination: string,
    platform: BrowserAccount["platformKey"],
  ): Promise<CapturedPage> {
    await this.navigate(window.webContents, destination);
    await waitForSettledPage(window.webContents);
    // SNAPP only treats the Show history interaction reliably when the
    // persistent authenticated browser is fully visible and focused. This is
    // intentionally a visible web-mode synchronization: the window remains
    // open after capture and is never auto-hidden or auto-closed.
    if (platform === "snapp") {
      window.setOpacity(1);
      window.show();
      window.focus();
      window.webContents.focus();
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    const currentHost = (() => {
      try { return new URL(window.webContents.getURL()).hostname.toLowerCase(); }
      catch { return ""; }
    })();
    if (currentHost.includes("idp") || currentHost.includes("authenticator")) {
      // Let the connector classify the staged email/password page first. The
      // login assistant will complete it and trigger a new capture after the
      // browser reaches the manuscript URL.
      return await captureVisiblePage(window.webContents, platform);
    }
    await preparePlatformPage(window.webContents, platform).catch(() => undefined);
    return await captureVisiblePage(window.webContents, platform);
  }

  async captureInteractive(account: BrowserAccount): Promise<CapturedPage | null> {
    const windows = this.liveWindows(account.id);
    // The primary verification window owns the current authentication journey.
    // A stale, separately opened manuscript tab may still contain dashboard
    // wording after the shared session has expired; it must not make a new
    // email/password window look authenticated and stop credential assistance.
    const primary = this.primaryWindows.get(account.id);
    const window = primary && !primary.isDestroyed()
      ? primary
      : windows.slice().reverse().find((candidate) => allowedRemoteProtocol(candidate.webContents.getURL()));
    if (!window || !allowedRemoteProtocol(window.webContents.getURL())) return null;
    await waitForSettledPage(window.webContents);
    const page = await captureAuthenticationPage(window.webContents, account.platformKey);
    if (account.platformKey === "scholarone" && confirmedAuthenticatedLanding(page)) {
      this.authenticatedUrls.set(account.id, page.pageUrl);
    }
    return page;
  }

  async flushProfile(account: BrowserAccount): Promise<void> {
    await this.flushPartition(account.profilePartition);
  }

  async assistLogin(
    account: BrowserAccount,
    credentials: { username: string; password: string },
    targetWindow?: BrowserWindow,
    options?: { useDomFallback?: boolean },
  ): Promise<"USERNAME" | "PASSWORD" | "SUBMITTED" | "NONE"> {
    for (const window of targetWindow ? [targetWindow] : this.liveWindows(account.id).slice().reverse()) {
      const topUrl = window.webContents.getURL();
      if (!isAllowedCredentialUrl(account, topUrl)) continue;
      // Inner login documents are checked first because Editorial Manager puts
      // its username/password form in a frame beneath default2.aspx.
      // Every frame's actual URL and login form submission target must belong
      // to this account's explicit platform/journal allowlist before any
      // saved credential is ever passed to the renderer.
      for (const frame of window.webContents.mainFrame.framesInSubtree.slice().reverse()) {
        if (frame.isDestroyed() || frame.detached) continue;
        const frameUrl = frame.url || topUrl;
        if (!isAllowedCredentialUrl(account, frameUrl)) continue;
        const stageInfo = await evaluatePageOr(frame, `(() => {
          const visible = (node) => Boolean(node && node.offsetParent !== null && !node.disabled);
          const inputs = Array.from(document.querySelectorAll('input')).filter(visible);
          const passwordInput = inputs.find((node) => node.type === 'password' || /password/i.test((node.name || '') + ' ' + (node.id || '')));
          const hasPassword = Boolean(passwordInput);
          const hasUsername = inputs.some((node) => ['email','text'].includes(node.type || 'text'));
          const form = (passwordInput || inputs[0])?.closest('form');
          const action = form?.getAttribute('action') || '';
          return {
            stageKey: [location.href, action, hasUsername ? 'U' : '-', hasPassword ? 'P' : '-'].join('|'),
            action,
            locationHref: location.href,
          };
        })()`, { stageKey: frameUrl, action: "", locationHref: frameUrl });
        if (!isAllowedCredentialUrl(account, stageInfo.locationHref)) continue;
        if (!isAllowedCredentialFormAction(account, stageInfo.locationHref, stageInfo.action)) continue;
        const submissionKey = `${frameUrl}|${stageInfo.stageKey}`;
        const isInteractiveAssist = !targetWindow;
        if (isInteractiveAssist && this.credentialFilledPages.get(account.id) === submissionKey) {
          // Do not overwrite manual edits in the visible verification window
          // once this login stage has already been assisted once.
          continue;
        }
        const maySubmit = this.credentialSubmissions.get(account.id) !== submissionKey;
        const actionResult = await evaluatePageOr<string>(frame, String.raw`(() => {
          const visible = (node) => Boolean(node && node.offsetParent !== null && !node.disabled);
          const inputs = Array.from(document.querySelectorAll('input')).filter(visible);
          const passwordInputs = inputs.filter((node) => node.type === 'password' || /password/i.test((node.name || '') + ' ' + (node.id || '')));
          const pageText = String(document.body?.innerText || '').slice(0, 12000);
          // Never auto-fill password-change / reset forms or overwrite inputs
          // after the publisher has explicitly rejected the saved credentials.
          if (passwordInputs.length > 1) return 'NONE';
          if (passwordInputs.some((node) => /\b(?:new|confirm|repeat|retype)\b|new[-_]?pass|confirm[-_]?pass/i.test((node.name || '') + ' ' + (node.id || '') + ' ' + (node.placeholder || '') + ' ' + (node.getAttribute('aria-label') || '')))) return 'NONE';
          if (/\binvalid\s+(?:user\s*id|username|email|login|password|credentials)\b|\bincorrect\s+(?:user\s*id|username|password)\b|\blogin\s+(?:failed|unsuccessful)\b|\bauthentication\s+failed\b|user\s*id\s+and\s+password\s+do\s+not\s+match/i.test(pageText)) return 'NONE';
          const platform = ${JSON.stringify(account.platformKey)};
          const allControls = Array.from(document.querySelectorAll('a[href],button,input[type=submit],input[type=button],[role=button]')).filter(visible);
          const controlText = (node) => String(node.textContent || node.value || node.getAttribute('aria-label') || node.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
          const federatedOrRecovery = (node) => /orcid|institution|single sign|\bsso\b|openid|send login details|forgot|register|create account/i.test(controlText(node));
          let password = passwordInputs[0];
          let username;

          if (platform === 'editorial-manager') {
            // The publication home page can contain newsletter/contact Email
            // fields. Never treat those as credentials. Enter the role-specific
            // Author login first, then require username and password to belong
            // to that same login form/frame.
            if (!password) {
              const traditionalDetails = document.querySelector('#traditionalLoginCollapsible');
              if (traditionalDetails && traditionalDetails.tagName === 'DETAILS' && !traditionalDetails.open && visible(traditionalDetails)) {
                traditionalDetails.open = true;
                return 'USERNAME';
              }
              const proceedEntry = allControls.find((node) => /^proceed\s+to\s+log[ ]*in\b/i.test(controlText(node)) && !federatedOrRecovery(node));
              const authorEntry = allControls.find((node) => /^(?:author\s+)?log[ ]*in\s+as\s+author$|^author\s+log[ ]*in$|^log[ ]*in\s+as\s+author$/i.test(controlText(node)) && !federatedOrRecovery(node));
              const genericEntry = allControls.find((node) => (/^log[ ]*in$/i.test(controlText(node))
                || (node.tagName === 'A' && /(?:^|\/)login\.asp(?:$|[?#])/i.test(node.getAttribute('href') || ''))) && !federatedOrRecovery(node));
              const entry = proceedEntry || authorEntry || genericEntry;
              if (entry) { entry.click(); return 'USERNAME'; }
              return 'NONE';
            }
            const loginForm = password.closest('form');
            const loginInputs = loginForm ? Array.from(loginForm.querySelectorAll('input')).filter(visible) : inputs;
            username = loginInputs.find((node) => ['email','text'].includes(node.type || 'text')
              && /user(?:name|id)?|login(?:name|id)?|account/i.test((node.name || '') + ' ' + (node.id || '') + ' ' + (node.autocomplete || '')))
              || loginInputs.find((node) => ['email','text'].includes(node.type || 'text') && node !== password);
            if (!username) return 'NONE';
          } else if (platform === 'taylor-francis') {
            // Submission Portal offers ORCID beside the normal T&F account.
            // Choose only the ordinary email/account entry and never allow an
            // ORCID/SSO control to satisfy the generic “Log in” matcher.
            if (!password) {
              const ordinaryEntry = allControls.find((node) => /^(?:log[ ]*in|sign[ ]*in|continue)(?:\s+(?:with|using)\s+(?:email|taylor\s*(?:&|and)\s*francis(?:\s+account)?))?$/i.test(controlText(node))
                && !federatedOrRecovery(node));
              if (ordinaryEntry && !inputs.some((node) => node.type === 'email' || /email|username/i.test((node.name || '') + ' ' + (node.id || '')))) {
                ordinaryEntry.click(); return 'USERNAME';
              }
            }
            const loginForm = password?.closest('form') || inputs.find((node) => node.type === 'email')?.closest('form');
            const loginInputs = loginForm ? Array.from(loginForm.querySelectorAll('input')).filter(visible) : inputs;
            password = password || loginInputs.find((node) => node.type === 'password');
            username = loginInputs.find((node) => ['email','text'].includes(node.type || 'text')
              && /user|login|email|account/i.test((node.name || '') + ' ' + (node.id || '') + ' ' + (node.autocomplete || '')));
            if (!username && !password) return 'NONE';
          } else {
            username = inputs.find((node) => ['email','text'].includes(node.type || 'text') && /user|login|email|account/i.test((node.name || '') + ' ' + (node.id || '') + ' ' + (node.autocomplete || '')))
              || inputs.find((node) => ['email','text'].includes(node.type || 'text'));
          }
          const set = (node, value) => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            setter?.call(node, value); node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true }));
          };
          let changed = 'NONE';
          if (username && !username.value) { set(username, ${JSON.stringify(credentials.username)}); changed = 'USERNAME'; }
          if (password && !password.value) { set(password, ${JSON.stringify(credentials.password)}); changed = 'PASSWORD'; }
          // Research Square and some publisher identity pages render the login
          // form behind a cookie/privacy layer. Never auto-accept optional
          // tracking cookies on behalf of the user: only dismiss via an
          // explicit reject/necessary-only button if available; otherwise wait
          // for the researcher to make their own privacy choice.
          const oneTrustReject = document.querySelector('#onetrust-reject-all-handler');
          if (visible(oneTrustReject)) {
            oneTrustReject.click();
            return changed === 'NONE' ? 'USERNAME' : changed;
          }
          const consentLayer = Array.from(document.querySelectorAll('[role=dialog],#onetrust-banner-sdk,[class*=cookie],[id*=cookie]')).filter(visible)
            .find((node) => /your privacy|cookie preferences|accept all cookies|reject optional cookies/i.test(String(node.textContent || '')));
          if (consentLayer) {
            const rejectOptional = Array.from(consentLayer.querySelectorAll('button,a,[role=button]')).filter(visible)
              .find((node) => /^(?:reject(?: all| optional| non-essential)?(?: cookies)?|(?:only )?(?:essential|necessary)(?: cookies)?(?: only)?|decline(?: optional| all)?)$/i.test(String(node.textContent || node.getAttribute('aria-label') || '').trim()));
            if (rejectOptional) { rejectOptional.click(); return changed === 'NONE' ? 'USERNAME' : changed; }
            return changed;
          }
          const ready = password ? Boolean(password.value) : Boolean(username?.value);
          if (!ready || (!username && !password)) return changed;
          const form = (password || username)?.closest('form');
          // ScholarOne's visible Log In anchor sits beside, not inside, the
          // username/password form. Search the whole document after scoping the
          // fields, otherwise requestSubmit() silently does nothing on this
          // legacy page.
          const controls = Array.from((form || document).querySelectorAll('button,input[type=submit],input[type=button],[role=button],a')).filter(visible);
          const eligibleControls = controls.filter((node) => !federatedOrRecovery(node));
          const authorSubmit = platform === 'editorial-manager'
            ? eligibleControls.find((node) => /author/i.test(controlText(node)) && /log[ ]*in/i.test(controlText(node)))
            : null;
          const scholarOneCandidate = platform === 'scholarone'
            ? document.querySelector('#logInButton')
            : null;
          const scholarOneSubmit = scholarOneCandidate && visible(scholarOneCandidate) ? scholarOneCandidate : null;
          const submit = scholarOneSubmit
            || authorSubmit
            || eligibleControls.find((node) => /^(?:log[ ]*in|sign[ ]*in|continue|next|submit)$/i.test(controlText(node)))
            || eligibleControls.find((node) => node.type === 'submit');
          if (!${JSON.stringify(maySubmit)}) return changed;
          if (submit && platform === 'scholarone') {
            submit.scrollIntoView({ block: 'center', inline: 'nearest' });
            if (${JSON.stringify(Boolean(options?.useDomFallback))}) {
              submit.click();
              if (form?.requestSubmit) {
                try { form.requestSubmit(); } catch {}
              }
              return 'SUBMITTED';
            }
            const rect = submit.getBoundingClientRect();
            return ['TRUSTED_SUBMIT', Math.round(rect.left + rect.width / 2), Math.round(rect.top + rect.height / 2)].join('|');
          }
          if (submit) { submit.click(); return 'SUBMITTED'; }
          if (form?.requestSubmit) { form.requestSubmit(); return 'SUBMITTED'; }
          return changed;
        })()`, "NONE");
        const [action, xValue, yValue] = actionResult.split("|");
        if (action === "TRUSTED_SUBMIT") {
          const x = Math.round(Number(xValue)); const y = Math.round(Number(yValue));
          if (Number.isFinite(x) && Number.isFinite(y) && x > 0 && y > 0) {
            await dispatchTrustedPageClick(window.webContents, x, y);
          }
        }
        if (action === "SUBMITTED" || action === "TRUSTED_SUBMIT") this.credentialSubmissions.set(account.id, submissionKey);
        if (isInteractiveAssist && action !== "NONE") this.credentialFilledPages.set(account.id, submissionKey);
        if (action !== "NONE") return action === "TRUSTED_SUBMIT" ? "SUBMITTED" : action as "USERNAME" | "PASSWORD" | "SUBMITTED";
      }
    }
    return "NONE";
  }

  completeInteractive(account: BrowserAccount): void {
    // Authentication state and window ownership are deliberately separate.
    // The caller may mark the account connected and start a background sync,
    // but only the user may hide/close the visible verification window.
    void account;
  }

  async clearProfile(account: BrowserAccount): Promise<void> {
    this.cancelBackgroundEviction(account.id);
    for (const window of this.liveWindows(account.id)) window.destroy();
    this.accountWindows.delete(account.id);
    this.primaryWindows.delete(account.id);
    this.backgroundWindows.delete(account.id);
    this.credentialSubmissions.delete(account.id);
    this.credentialFilledPages.delete(account.id);
    this.authenticatedUrls.delete(account.id);
    this.lastBackgroundLoginAt.delete(account.id);
    const pendingFlush = this.pendingProfileFlushes.get(account.profilePartition);
    if (pendingFlush) clearTimeout(pendingFlush);
    this.pendingProfileFlushes.delete(account.profilePartition);
    const profileSession = this.profileSession(account);
    await profileSession.clearStorageData();
    await profileSession.clearCache();
    await profileSession.clearCodeCaches({}).catch(() => undefined);
    await profileSession.cookies.flushStore();
    profileSession.flushStorageData();
    this.profileSessions.delete(account.profilePartition);
    if (this.dataDirectory) await removePartitionDirectory(this.dataDirectory, account.profilePartition);
  }

  closeAll(): void {
    this.isShuttingDown = true;
    for (const timer of this.backgroundEvictionTimers.values()) clearTimeout(timer);
    this.backgroundEvictionTimers.clear();
    for (const timer of this.pendingProfileFlushes.values()) clearTimeout(timer);
    this.pendingProfileFlushes.clear();
    // Cookie changes are normally flushed as soon as they arrive. Do one last
    // best-effort flush before destroying the account windows as well. Each
    // ScholarOne journal has its own persistent partition, so this cannot
    // overwrite a sibling journal's session.
    for (const profile of this.profileSessions.values()) {
      void profile.cookies.flushStore();
      profile.flushStorageData();
    }
    for (const windows of this.accountWindows.values()) {
      for (const window of windows) if (!window.isDestroyed()) window.destroy();
    }
    this.accountWindows.clear();
    this.primaryWindows.clear();
    this.backgroundWindows.clear();
    this.credentialSubmissions.clear();
    this.credentialFilledPages.clear();
    this.authenticatedUrls.clear();
    this.lastBackgroundLoginAt.clear();
  }

  private profileSession(account: BrowserAccount): Session {
    const existing = this.profileSessions.get(account.profilePartition);
    if (existing) return existing;
    const profile = session.fromPartition(account.profilePartition, { cache: true });
    this.profileSessions.set(account.profilePartition, profile);
    // Electron persists `persist:` partitions, but session cookies can still
    // remain buffered until later in the process lifetime. Flush the cookie DB
    // and DOM storage shortly after every change so a completed publisher login
    // survives hiding the window, quitting the app, and syncing another site.
    profile.cookies.on("changed", () => this.scheduleProfileFlush(account.profilePartition));
    return profile;
  }

  private scheduleProfileFlush(partition: string): void {
    const pending = this.pendingProfileFlushes.get(partition);
    if (pending) clearTimeout(pending);
    const timer = setTimeout(() => {
      this.pendingProfileFlushes.delete(partition);
      void this.flushPartition(partition);
    }, 250);
    timer.unref?.();
    this.pendingProfileFlushes.set(partition, timer);
  }

  private async flushPartition(partition: string): Promise<void> {
    const profile = this.profileSessions.get(partition) ?? session.fromPartition(partition, { cache: true });
    this.profileSessions.set(partition, profile);
    await profile.cookies.flushStore();
    profile.flushStorageData();
  }

  private liveWindows(accountId: string): BrowserWindow[] {
    const windows = this.accountWindows.get(accountId);
    if (!windows) return [];
    for (const window of windows) if (window.isDestroyed()) windows.delete(window);
    return [...windows];
  }

  private bestWindow(accountId: string, destination?: string): BrowserWindow | null {
    const windows = this.liveWindows(accountId);
    if (destination) {
      const exact = windows.find((window) => sameDocument(window.webContents.getURL(), destination));
      if (exact) return exact;
      const provider = windows.find((window) => sameProvider(window.webContents.getURL(), destination));
      if (provider) return provider;
    }
    const primary = this.primaryWindows.get(accountId);
    if (primary && !primary.isDestroyed()) return primary;
    return windows.at(-1) ?? null;
  }

  private registerWindow(account: BrowserAccount, window: BrowserWindow, temporary = false, hidden = false): void {
    const windows = this.accountWindows.get(account.id) ?? new Set<BrowserWindow>();
    windows.add(window);
    this.accountWindows.set(account.id, windows);
    window.on("close", (event) => {
      if (!temporary && !this.isShuttingDown) {
        event.preventDefault();
        window.hide();
      }
    });
    window.on("closed", () => {
      windows.delete(window);
      if (this.primaryWindows.get(account.id) === window) this.primaryWindows.delete(account.id);
      if (this.backgroundWindows.get(account.id) === window) this.backgroundWindows.delete(account.id);
      if (windows.size === 0) this.accountWindows.delete(account.id);
    });
    window.webContents.on("did-create-window", (child) => this.registerWindow(account, child));
    // Injecting controls during dom-ready mutates the document before modern
    // publisher SPAs hydrate. ScholarOne can then render a completely blank
    // page. Wait until the remote document has finished loading and add the
    // toolbar as a body overlay only in visible interactive windows.
    window.webContents.on("did-finish-load", () => {
      if (!hidden) setTimeout(() => void installNavigationToolbar(window.webContents, account.label ?? account.platformKey), 250);
      this.scheduleProfileFlush(account.profilePartition);
    });
    window.webContents.on("did-stop-loading", () => this.scheduleProfileFlush(account.profilePartition));
    if (!temporary) {
      window.webContents.on("did-stop-loading", () => {
        if (this.primaryWindows.get(account.id) === window) this.interactiveSettledListener?.(account.id);
      });
    }
  }

  private createRemoteWindow(account: BrowserAccount, hidden: boolean, temporary = false): BrowserWindow {
    const profileSession = this.profileSession(account);
    profileSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    profileSession.setPermissionCheckHandler(() => false);
    const window = new BrowserWindow({
      width: 1180,
      height: 860,
      show: !hidden,
      title: `${account.platformKey} sign-in · ${APP_NAME}`,
      backgroundColor: "#ffffff",
      webPreferences: {
        partition: account.profilePartition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    });
    this.registerWindow(account, window, temporary, hidden);
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (!allowedRemoteProtocol(url)) return { action: "deny" };
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 1040,
          height: 800,
          webPreferences: {
            partition: account.profilePartition,
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
          },
        },
      };
    });
    window.webContents.on("will-navigate", (event, url) => {
      if (!allowedRemoteProtocol(url)) event.preventDefault();
    });
    window.webContents.on("will-redirect", (event, url) => {
      if (!allowedRemoteProtocol(url)) event.preventDefault();
    });
    window.webContents.on("will-frame-navigate", (event) => {
      const targetUrl = event.url;
      if (targetUrl === "about:blank" || targetUrl === "about:srcdoc") return;
      if (!allowedRemoteProtocol(targetUrl)) event.preventDefault();
    });
    return window;
  }

  private beginAccountOp(accountId: string): void {
    this.cancelBackgroundEviction(accountId);
    this.activeAccountOps.set(accountId, (this.activeAccountOps.get(accountId) ?? 0) + 1);
  }

  private endAccountOp(accountId: string): void {
    const next = (this.activeAccountOps.get(accountId) ?? 0) - 1;
    if (next <= 0) this.activeAccountOps.delete(accountId);
    else this.activeAccountOps.set(accountId, next);
  }

  private isAccountBusy(accountId: string): boolean {
    return (this.activeAccountOps.get(accountId) ?? 0) > 0;
  }

  private backgroundWindow(account: BrowserAccount): BrowserWindow {
    this.cancelBackgroundEviction(account.id);
    const existing = this.backgroundWindows.get(account.id);
    if (existing && !existing.isDestroyed()) return existing;
    const window = this.createRemoteWindow(account, true);
    this.backgroundWindows.set(account.id, window);
    return window;
  }

  private cancelBackgroundEviction(accountId: string): void {
    const existing = this.backgroundEvictionTimers.get(accountId);
    if (existing) clearTimeout(existing);
    this.backgroundEvictionTimers.delete(accountId);
  }

  /**
   * Release hidden background sync renderers after a short idle window so
   * multi-account syncs do not keep 10–20 Chromium renderer processes resident
   * for hours. Cookies and DOM storage are flushed to the persistent partition
   * beforehand so authentication survives untouched; SNAPP primary windows and
   * any visible interactive windows are never evicted.
   */
  private scheduleBackgroundEviction(account: BrowserAccount): void {
    if (this.isShuttingDown || this.backgroundWindowIdleMs <= 0 || this.isAccountBusy(account.id)) return;
    this.cancelBackgroundEviction(account.id);
    const timer = setTimeout(() => {
      this.backgroundEvictionTimers.delete(account.id);
      void this.evictIdleBackgroundWindow(account);
    }, this.backgroundWindowIdleMs);
    timer.unref?.();
    this.backgroundEvictionTimers.set(account.id, timer);
  }

  private async evictIdleBackgroundWindow(account: BrowserAccount): Promise<void> {
    if (this.isShuttingDown || this.isAccountBusy(account.id)) return;
    const window = this.backgroundWindows.get(account.id);
    if (!window || window.isDestroyed()) {
      this.backgroundWindows.delete(account.id);
      return;
    }
    if (this.primaryWindows.get(account.id) === window || window.isVisible()) return;
    const profile = this.profileSessions.get(account.profilePartition);
    if (profile) {
      await profile.cookies.flushStore().catch(() => undefined);
      profile.flushStorageData();
      await profile.clearCodeCaches({}).catch(() => undefined);
    }
    // Re-check busy status after awaiting storage flush so an overlapping sync
    // started during flush can never have its live window destroyed underneath it.
    if (this.isShuttingDown || this.isAccountBusy(account.id)) return;
    if (this.backgroundWindows.get(account.id) !== window) return;
    if (!window.isDestroyed() && !window.isVisible() && this.primaryWindows.get(account.id) !== window) {
      this.backgroundWindows.delete(account.id);
      window.destroy();
    }
  }

  private async navigate(contents: WebContents, destination: string, forceReload = false): Promise<void> {
    const clickTarget = syntheticClickTarget(destination);
    if (clickTarget) {
      await this.navigate(contents, clickTarget.baseUrl);
      await waitForSettledPage(contents);
      const activated = await activateControlByText(contents, clickTarget.label);
      if (!activated) throw new Error(`The journal menu item “${clickTarget.label}” is no longer available.`);
      await waitForSettledPage(contents);
      return;
    }
    const current = contents.getURL();
    if (!forceReload && sameDocument(current, destination)) {
      if (current !== destination) {
        await withTimeout(
          contents.executeJavaScript(`location.hash = ${JSON.stringify(new URL(destination).hash)}`, true),
          DEFAULT_EVALUATE_TIMEOUT_MS,
          "hash navigation",
        );
      }
      return;
    }
    try {
      await withTimeout(contents.loadURL(destination), DEFAULT_NAVIGATION_TIMEOUT_MS, `loading ${destination}`);
    } catch (error) {
      if (!isBenignNavigationAbort(error, contents.getURL(), destination)) throw error;
      await waitForNavigationRecovery(contents);
    }
  }
}

function syntheticClickTarget(value: string): { baseUrl: string; label: string } | null {
  try {
    const url = new URL(value);
    const label = url.searchParams.get("__submission_manager_click");
    if (!label) return null;
    url.searchParams.delete("__submission_manager_click");
    url.hash = "";
    return { baseUrl: url.toString(), label };
  } catch { return null; }
}

async function activateControlByText(contents: WebContents, label: string): Promise<boolean> {
  const script = `(() => {
    const expected = ${JSON.stringify(label)}.replace(/\\s+/g, ' ').trim().toLowerCase();
    const controls = Array.from(document.querySelectorAll('a,button,[role=button],[role=link]'));
    const control = controls.find((node) => String(node.innerText || node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || '').replace(/\\s+/g, ' ').trim().toLowerCase() === expected);
    if (!control) return false;
    control.scrollIntoView({ block: 'center', inline: 'nearest' });
    control.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    control.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
    control.click();
    return true;
  })()`;
  for (const frame of contents.mainFrame.framesInSubtree) {
    if (frame.isDestroyed() || frame.detached) continue;
    if (await evaluatePageOr(frame, script, false)) return true;
  }
  return false;
}

export function isBenignNavigationAbort(error: unknown, currentUrl: string, requestedUrl: string): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /ERR_ABORTED|ERR_BLOCKED_BY_RESPONSE/i.test(message)
    && allowedRemoteProtocol(currentUrl)
    && sameProvider(currentUrl, requestedUrl);
}

function sameDocument(left: string, right: string): boolean {
  try {
    const a = new URL(left); const b = new URL(right);
    return a.origin === b.origin && a.pathname.toLowerCase() === b.pathname.toLowerCase() && a.search === b.search;
  } catch { return false; }
}

function sameScholarOneSite(left: string, right: string): boolean {
  try {
    const a = new URL(left); const b = new URL(right);
    const siteA = a.pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
    const siteB = b.pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
    return a.origin === b.origin && Boolean(siteA) && siteA === siteB;
  } catch { return false; }
}

function sameProvider(left: string, right: string): boolean {
  try {
    const provider = (value: string) => new URL(value).hostname.split(".").slice(-2).join(".");
    return provider(left) === provider(right);
  } catch { return false; }
}

async function waitForNavigationRecovery(contents: WebContents): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 12_000) {
    if (contents.isDestroyed()) throw new Error("Browser window closed during navigation.");
    const url = contents.getURL();
    if (allowedRemoteProtocol(url) && !contents.isLoading()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

async function waitForSettledPage(contents: WebContents): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 800));
  const started = Date.now();
  let previous = "";
  while (Date.now() - started < 10_000) {
    if (contents.isDestroyed()) throw new Error("Browser window closed before the page could be read.");
    let mainState: { sig: string; ready: boolean; pendingContentFrame: boolean };
    try {
      mainState = await contents.executeJavaScript(`(() => {
        const contentFrame = document.querySelector('iframe#content, iframe[name=content]');
        const contentSrc = contentFrame ? String(contentFrame.getAttribute('src') || '').trim() : '';
        let contentHref = '';
        try { contentHref = contentFrame?.contentWindow?.location?.href || ''; } catch {}
        const pendingContentFrame = Boolean(contentFrame && (!contentSrc || contentHref === 'about:blank'));
        return {
          sig: document.title + '|' + location.href + '|' + document.readyState + '|' + (document.body?.innerText?.length || 0) + '|' + contentSrc,
          ready: document.readyState === 'complete',
          pendingContentFrame
        };
      })()`, true) as { sig: string; ready: boolean; pendingContentFrame: boolean };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300));
      continue;
    }
    const frameParts: string[] = [];
    let subframesReady = true;
    for (const frame of contents.mainFrame.framesInSubtree.slice(1, 9)) {
      if (frame.isDestroyed() || frame.detached) continue;
      const frameUrl = frame.url || "";
      if (!frameUrl || frameUrl === "about:blank") continue;
      const sub = await evaluatePageOr(frame, `({
        ready: document.readyState === 'complete',
        len: document.body?.innerText?.length || 0
      })`, { ready: false, len: 0 });
      if (!sub.ready) subframesReady = false;
      frameParts.push(`${frameUrl}|${sub.ready ? "1" : "0"}|${sub.len}`);
    }
    const signature = `${mainState.sig}##${frameParts.join(";")}`;
    if (signature === previous && !contents.isLoading() && mainState.ready && !mainState.pendingContentFrame && subframesReady) return;
    previous = signature;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

async function preparePlatformPage(contents: WebContents, platform: BrowserAccount["platformKey"]): Promise<void> {
  if (platform === "editorial-manager") {
    // Editorial Manager's default2.aspx outer shell fetches
    // SessionThreadContentPage.ashx asynchronously and only then sets
    // iframe#content src to AuthorMainMenu.aspx, mainpage.html, or login.asp.
    // Wait until the content frame renders either an authenticated Author
    // surface or a sign-in/welcome surface instead of capturing an empty shell.
    const isFramedShell = await evaluatePageOr(contents, `(() => {
      return Boolean(document.querySelector('iframe#content, iframe[name=content]'))
        || /\\/default2\\.aspx(?:$|[?#])/i.test(location.pathname);
    })()`, false);
    if (!isFramedShell) return;
    const started = Date.now();
    while (Date.now() - started < 8_000) {
      if (contents.isDestroyed()) return;
      let ready = false;
      for (const frame of contents.mainFrame.framesInSubtree.slice(0, 17)) {
        if (frame.isDestroyed() || frame.detached) continue;
        const frameReady = await evaluatePageOr(frame, `(() => {
          const text = String(document.body?.innerText || document.documentElement?.innerText || '');
          const hasPassword = Array.from(document.querySelectorAll('input[type=password]'))
            .some((node) => node.offsetParent !== null && !node.disabled);
          if (hasPassword) return true;
          if (/\\bauthor main menu\\b|submissions being processed|submissions with a decision|incomplete submissions|revisions being processed/i.test(text)) return true;
          if (/\\bplease enter the following\\b|forgot your username\\/password|register\\s*now|session (?:has )?(?:expired|timed out)|you have been logged out|welcome to\\s+editorial manager/i.test(text)) return true;
          return Array.from(document.querySelectorAll('a[href]')).some((node) => /(?:^|\\/)login\\.asp(?:$|[?#])/i.test(node.getAttribute('href') || ''));
        })()`, false);
        if (frameReady) {
          ready = true;
          break;
        }
      }
      if (ready && !contents.isLoading()) return;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return;
  }
  if (platform === "research-square") {
    // Research Square's /home route is a client-rendered SPA that hydrates
    // asynchronously before rendering My Articles or redirecting to /login.
    const isDashboardLanding = await evaluatePageOr(contents, `(() => {
      return /^\\/(?:home\\/?)?$/i.test(location.pathname);
    })()`, false);
    if (!isDashboardLanding) return;
    const started = Date.now();
    while (Date.now() - started < 6_000) {
      if (contents.isDestroyed()) return;
      const ready = await evaluatePageOr(contents, `(() => {
        if (/\\/(?:login|auth)\\b/i.test(location.pathname)) return true;
        const hasPassword = Array.from(document.querySelectorAll('input[type=password]'))
          .some((node) => node.offsetParent !== null && !node.disabled);
        if (hasPassword) return true;
        const text = String(document.body?.innerText || '');
        if (/\\bmy articles\\b|peer review timeline/i.test(text)) return true;
        return false;
      })()`, false);
      if (ready && !contents.isLoading()) return;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return;
  }
  if (platform === "scholarone") {
    const needsAuthorCenter = await evaluatePageOr(contents, `(() => {
      const visible = (node) => Boolean(node && node.offsetParent !== null && !node.disabled);
      const label = (node) => String(node.textContent || node.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
      const text = String(document.body?.innerText || '');
      return !/author center/i.test(text)
        && Array.from(document.querySelectorAll('a,button,[role=button]')).filter(visible)
          .some((node) => /^author(?:\\s+(?:center|dashboard))?(?:\\s*\\(\\d+\\)|\\s+\\d+)?$/i.test(label(node)));
    })()`, false);
    if (needsAuthorCenter) {
      const activated = await evaluatePageOr(contents, `(() => {
        const visible = (node) => Boolean(node && node.offsetParent !== null && !node.disabled);
        const label = (node) => String(node.textContent || node.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
        const control = Array.from(document.querySelectorAll('a,button,[role=button]')).filter(visible)
          .find((node) => /^author(?:\\s+(?:center|dashboard))?(?:\\s*\\(\\d+\\)|\\s+\\d+)?$/i.test(label(node)));
        if (!control) return false;
        control.click();
        return true;
      })()`, false);
      if (!activated) await activateControlByText(contents, "Author").catch(() => false);
      await waitForSettledPage(contents).catch(() => undefined);
    }
    return;
  }
  if (platform === "taylor-francis") {
    // The account landing route is a client-rendered shell. Enter My Articles
    // before capturing when the shell exposes it as a button/tab rather than
    // an ordinary link, then wait for the asynchronous article cards.
    const enteredArticles = await evaluatePageOr(contents, `(() => {
      const visible = (node) => Boolean(node && node.offsetParent !== null && !node.disabled);
      const text = String(document.body?.innerText || '');
      const alreadyHasRows = /(?:submission|manuscript)\\s*(?:id|number)\\b|(?:^|\\n)\\s*submission\\s*(?:\\n|$)/im.test(text)
        && /\\b(?:status|journal|article title)\\b/i.test(text);
      if (alreadyHasRows) return false;
      const control = Array.from(document.querySelectorAll('a,button,[role=button],[role=tab]'))
        .filter(visible)
        .find((node) => /^my\\s+articles$/i.test(String(node.textContent || node.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim()));
      if (!control) return false;
      control.click();
      return true;
    })()`, false);
    if (enteredArticles) {
      await waitForSettledPage(contents).catch(() => undefined);
      const started = Date.now();
      while (Date.now() - started < 10_000) {
        const ready = await evaluatePageOr(contents, `(() => {
          const text = String(document.body?.innerText || '');
          return /(?:submission|manuscript)\\s*(?:id|number)\\b|(?:^|\\n)\\s*submission\\s*(?:\\n|$)/im.test(text)
            || /\\b(?:active|returned|completed)\\s+(?:articles?|submissions?)\\b/i.test(text);
        })()`, false);
        if (ready) break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    // My Articles uses responsive cards whose useful metadata is sometimes
    // hidden behind an aria-expanded disclosure. Expand only in-place
    // disclosures; “View details” links remain discoverable and are scanned as
    // separate pages by the connector.
    const expanded = await evaluatePageOr(contents, `(() => {
      const visible = (node) => Boolean(node && node.offsetParent !== null && !node.disabled);
      const controls = Array.from(document.querySelectorAll('button[aria-expanded=false],[role=button][aria-expanded=false]'))
        .filter(visible)
        .filter((node) => /expand|show(?: more| details)?|article|submission/i.test(String(node.textContent || node.getAttribute('aria-label') || node.getAttribute('title') || '')))
        .slice(0, 40);
      for (const control of controls) control.click();
      return controls.length;
    })()`, 0);
    if (expanded) await new Promise((resolve) => setTimeout(resolve, 500));
    return;
  }
  if (platform !== "snapp") return;
  let historyControl: { x: number; y: number } | null = null;
  let attemptedDomActivation = false;
  let attemptedKeyboardActivation = false;
  let attemptedTrustedActivation = false;
  let domActivationAt = 0;
  let observedDialog = false;
  // SNAPP hydrates the Progress panel after the document itself has settled.
  // Re-discover the control on every attempt instead of assuming the first DOM
  // click was handled.  An already-open dialog is never clicked again.
  const started = Date.now();
  while (Date.now() - started < 12_000) {
    const state = await contents.executeJavaScript(`(() => {
    const roots = [document];
    for (let index = 0; index < roots.length; index++) {
      const root = roots[index];
      for (const node of root.querySelectorAll('*')) {
        if (node.shadowRoot) roots.push(node.shadowRoot);
        if (node.tagName === 'IFRAME') {
          try { if (node.contentDocument) roots.push(node.contentDocument); } catch {}
        }
      }
    }
    const bodyText = String(document.body?.innerText || '');
    const dialogOpen = /submission\\s+status\\s+history/i.test(bodyText)
      || roots.some((root) => Array.from(root.querySelectorAll('[role=dialog],[aria-modal=true]'))
        .some((node) => {
          if (!/submission\\s+status\\s+history/i.test(String(node.textContent || ''))) return false;
          const rect = node.getBoundingClientRect();
          const style = (node.ownerDocument.defaultView || window).getComputedStyle(node);
          return rect.width > 1 && rect.height > 1 && style.display !== 'none' && style.visibility !== 'hidden';
        }));
    const ready = dialogOpen
      && /\\b\\d{1,2}\\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\s+\\d{4}\\b/i.test(bodyText);
    const hasPasswordField = Array.from(document.querySelectorAll('input[type=password]'))
      .some((node) => node.offsetParent !== null && !node.disabled);
    if (hasPasswordField) return { open: false, ready: false, control: null, loginPrompt: true };
    if (dialogOpen) return { open: true, ready, control: null, loginPrompt: false };
    const controls = roots.flatMap((root) => Array.from(root.querySelectorAll('button,a,[role=button]')));
    const control = controls.find((node) => {
      if (!/show history/i.test(String(node.textContent || ''))) return false;
      const rect = node.getBoundingClientRect();
      const style = (node.ownerDocument.defaultView || window).getComputedStyle(node);
      return rect.width > 1
        && rect.height > 1
        && style.display !== 'none'
        && style.visibility !== 'hidden'
        && !node.hasAttribute('disabled');
    });
    if (!control) return { open: false, ready: false, control: null, loginPrompt: false };
    control.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = control.getBoundingClientRect();
    control.focus({ preventScroll: true });
    if (${JSON.stringify(!attemptedDomActivation)}) {
      control.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      control.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
      control.click();
    }
    return { open: false, ready: false, control: { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) }, loginPrompt: false };
  })()`, true) as { open: boolean; ready: boolean; control: { x: number; y: number } | null; loginPrompt?: boolean };
    if (state.ready || state.loginPrompt) return;
    if (state.open) observedDialog = true;
    if (state.control) {
      historyControl = state.control;
      if (!attemptedDomActivation) domActivationAt = Date.now();
      attemptedDomActivation = true;
    } else if (!state.open && Date.now() - started >= 4_000) {
      // Some terminal/older SNAPP pages expose Current status without a Show
      // history control; stop waiting after 4s so visible status is still read.
      return;
    }
    // When the modal exists but its history request is still loading, wait
    // without toggling it closed.  Otherwise the next pass retries after React
    // has had time to attach its event handlers.
    await new Promise((resolve) => setTimeout(resolve, state.open ? 500 : 350));
    if (
      historyControl
      && !state.open
      && attemptedDomActivation
      && !attemptedKeyboardActivation
      && Date.now() - domActivationAt >= 700
      && !await waitForSnappHistory(contents, 100)
    ) {
      // Keyboard activation is coordinate-independent and maps closely to the
      // macOS accessibility "press" action that SNAPP accepts reliably.
      contents.focus();
      contents.sendInputEvent({ type: "keyDown", keyCode: "ENTER" });
      contents.sendInputEvent({ type: "keyUp", keyCode: "ENTER" });
      attemptedKeyboardActivation = true;
    }
    if (
      historyControl
      && !state.open
      && attemptedDomActivation
      && !attemptedTrustedActivation
      && Date.now() - domActivationAt >= 1_500
      && !await waitForSnappHistory(contents, 100)
    ) {
      // Electron input is a genuine Chromium pointer action. SNAPP's React
      // control can ignore synthetic DOM clicks, especially while the account
      // window is hidden for a scheduled scan.
      contents.sendInputEvent({ type: "mouseMove", x: historyControl.x, y: historyControl.y });
      contents.sendInputEvent({ type: "mouseDown", x: historyControl.x, y: historyControl.y, button: "left", clickCount: 1 });
      contents.sendInputEvent({ type: "mouseUp", x: historyControl.x, y: historyControl.y, button: "left", clickCount: 1 });
      attemptedTrustedActivation = true;
    }
  }
  // Once the dialog has appeared, never click the same toggle again. Its
  // history request may still be completing, but the next capture can read the
  // open dialog without accidentally closing it.
  if (observedDialog || await waitForSnappHistory(contents, 250)) return;
  if (!historyControl) throw new Error("SNAPP Show history control was not found on the visible submission page.");
  // A small number of Chromium builds ignore DOM activation in a background
  // window. DevTools input remains a trusted pointer action without exposing
  // or focusing the background synchronization window.
  try {
    if (!contents.debugger.isAttached()) contents.debugger.attach("1.3");
    await contents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", x: historyControl.x, y: historyControl.y });
    await contents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mousePressed", x: historyControl.x, y: historyControl.y, button: "left", clickCount: 1 });
    await contents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseReleased", x: historyControl.x, y: historyControl.y, button: "left", clickCount: 1 });
  } finally {
    if (contents.debugger.isAttached()) contents.debugger.detach();
  }
  if (await waitForSnappHistory(contents, 10_000)) return;
  const diagnostic = await contents.executeJavaScript(`(() => {
    const controls = Array.from(document.querySelectorAll('button,a,[role=button]'));
    const control = controls.find((node) => /show history/i.test(String(node.textContent || '')));
    if (!control) return 'control=missing';
    const rect = control.getBoundingClientRect();
    return [
      'tag=' + control.tagName,
      'type=' + String(control.getAttribute('type') || ''),
      'role=' + String(control.getAttribute('role') || ''),
      'rect=' + [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)].join(','),
      'keys=' + Object.keys(control).filter((key) => /react|angular|vue/i.test(key)).join(',')
    ].join(';');
  })()`, true) as string;
  throw new Error(`SNAPP history control did not open (${diagnostic}).`);
}

async function waitForSnappHistory(contents: WebContents, timeoutMs: number): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (contents.isDestroyed()) throw new Error("Browser window closed before SNAPP history could be read.");
    try {
      const ready = await contents.executeJavaScript(`(() => {
        const text = String(document.body?.innerText || '');
        return /submission\\s+status\\s+history/i.test(text)
          && /\\b\\d{1,2}\\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\s+\\d{4}\\b/i.test(text);
      })()`, true) as boolean;
      if (ready) return true;
    } catch {
      // The page may replace its document while the history dialog is opening.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

async function captureVisiblePage(contents: WebContents, platform: BrowserAccount["platformKey"]): Promise<CapturedPage> {
  if (platform === "tracking-url") throw new Error("Direct tracking URLs do not have an authenticated dashboard parser.");
  const basic = await capturePageBasics(contents, platform);

  // Keep the four DOM projections independent. A publisher-specific widget or
  // malformed table can then degrade just that projection instead of making
  // every connector report a renderer-script failure.
  const tableCaptureScript = `(() => {
    const clean = (value, limit = 500) => String(value || '').replace(/\\s+/g, ' ').trim().slice(0, limit);
    const splitLines = (value) => String(value || '').split(/\\r?\\n/).map((line) => clean(line)).filter(Boolean).slice(0, 40);
    return Array.from(document.querySelectorAll('table')).slice(0, 30).map((table) =>
      Array.from(table.rows || []).slice(0, 300).map((row) =>
        Array.from(row.cells || []).slice(0, 30).map((cell) => {
          const anchor = cell.querySelector('a[href]');
          return {
            text: clean(cell.innerText || cell.textContent, 4000),
            lines: splitLines(cell.innerText || cell.textContent),
            href: anchor && typeof anchor.href === 'string' ? anchor.href : null
          };
        })
      )
    );
  })()`;

  const linkCaptureScript = `(() => {
    const clean = (value, limit = 500) => String(value || '').replace(/\\s+/g, ' ').trim().slice(0, limit);
    return Array.from(document.querySelectorAll('a[href],button,[role=button]')).slice(0, 700).map((node) => {
      const rawHref = node.getAttribute('href') || node.getAttribute('data-href') || '';
      const onclick = node.getAttribute('onclick') || '';
      const scripted = onclick.match(/(?:location(?:\\.href)?|window\\.open)\\s*(?:=|\\()\\s*['"]([^'"]+)['"]/i)?.[1] || '';
      let candidate = !rawHref || /^(?:javascript:|#)/i.test(rawHref) ? scripted : rawHref;
      const label = clean(node.innerText || node.textContent || node.getAttribute('aria-label') || node.getAttribute('title'));
      let href = '';
      try {
        if (candidate) {
          const resolved = new URL(candidate, location.href);
          const current = new URL(location.href);
          const sameDocumentHash = resolved.origin === current.origin && resolved.pathname === current.pathname
            && resolved.search === current.search && Boolean(resolved.hash);
          if (sameDocumentHash) candidate = '';
          else href = resolved.href;
        }
        // ScholarOne Author folders frequently use href="#" plus a JavaScript
        // form submission.  Represent that action as a same-origin synthetic
        // URL; the main process reopens the Author page and activates the exact
        // visible label, preserving the journal's hidden session fields.
        if (!href && label) {
          const action = new URL(location.href);
          action.hash = '';
          action.searchParams.set('__submission_manager_click', label);
          href = action.href;
        }
      } catch {}
      return { text: label, href };
    }).filter((item) => item.href);
  })()`;

  const blockCaptureScript = `(() => {
    const clean = (value, limit = 3800) => String(value || '').split(/\\r?\\n/).map((line) => line.replace(/\\s+/g, ' ').trim()).filter(Boolean).join('\\n').slice(0, limit);
    const selected = new Set(Array.from(document.querySelectorAll('article,section,li,[role=row],[class*=card],[class*=article],[class*=submission],[class*=manuscript],[data-testid]')));
    // Taylor & Francis frequently renders cards as anonymous nested divs.
    // Find the smallest useful ancestor around a labelled submission ID so the
    // shared parser receives one complete card rather than the whole SPA.
    for (const node of document.querySelectorAll('div,dl')) {
      const ownText = clean(node.innerText || node.textContent, 12000);
      if (!/(?:submission|manuscript)\\s*(?:id|number)\\b|(?:^|\\n)submission(?:\\n|$)/i.test(ownText)) continue;
      if (!/\\b(?:status|journal|title)\\b/i.test(ownText)) continue;
      const childHasCompleteCard = Array.from(node.children || []).some((child) => {
        const text = clean(child.innerText || child.textContent, 12000);
        return /(?:submission|manuscript)\\s*(?:id|number)\\b|(?:^|\\n)submission(?:\\n|$)/i.test(text)
          && /\\b(?:status|journal|title)\\b/i.test(text);
      });
      if (!childHasCompleteCard) selected.add(node);
    }
    return Array.from(selected)
      .slice(0, 300)
      .map((node) => ({
        text: clean(node.innerText || node.textContent),
        links: Array.from(node.querySelectorAll('a[href]')).slice(0, 25).map((anchor) => ({
          text: clean(anchor.innerText || anchor.textContent, 500),
          href: typeof anchor.href === 'string' ? anchor.href : ''
        })).filter((item) => item.href)
      }))
      .filter((item) => item.text.length > 10 || item.links.length > 0);
  })()`;

  let tables = await evaluatePageOr(contents, tableCaptureScript, [] as CapturedPage["tables"]);
  let links = await evaluatePageOr(contents, linkCaptureScript, [] as CapturedPage["links"]);
  let blocks = await evaluatePageOr(contents, blockCaptureScript, [] as CapturedPage["blocks"]);
  const supplementalText: string[] = [];
  let supplementalPasswordField = false;

  // Editorial Manager renders its login and Author Main Menu inside nested
  // frames. Reading those frames from Electron's main process works across
  // origins and does not require fragile recursive page scripts.
  for (const frame of contents.mainFrame.framesInSubtree.slice(1, 17)) {
    if (frame.isDestroyed() || frame.detached) continue;
    const frameBasic = await evaluatePageOr(frame, `(() => {
      const pageText = String(document.body?.innerText || document.documentElement?.innerText || '').slice(0, 120000);
      return {
        pageText,
        passwordField: Array.from(document.querySelectorAll('input[type=password]'))
          .some((node) => node.offsetParent !== null && !node.disabled)
      };
    })()`, { pageText: "", passwordField: false });
    if (frameBasic.pageText && !basic.pageText.includes(frameBasic.pageText)) supplementalText.push(frameBasic.pageText);
    supplementalPasswordField ||= frameBasic.passwordField;
    tables = tables.concat(await evaluatePageOr(frame, tableCaptureScript, [] as CapturedPage["tables"]));
    links = links.concat(await evaluatePageOr(frame, linkCaptureScript, [] as CapturedPage["links"]));
    blocks = blocks.concat(await evaluatePageOr(frame, blockCaptureScript, [] as CapturedPage["blocks"]));
  }

  if (platform === "taylor-francis") {
    // The Author Dashboard expands only one article card at a time. Historical
    // and rejected records therefore expose no dates until their card is
    // opened. Read every visible card in turn from the page DOM so the parser
    // can associate each journal workflow with the correct submission ID
    // without calling undocumented publisher APIs.
    blocks = blocks.concat(await captureTaylorFrancisExpandedCards(contents));
  }

  const researchSquareCitation = platform === "research-square"
    ? await evaluatePageOr(contents, `(() => ({
        title: document.querySelector('meta[name="citation_title"]')?.getAttribute('content') || '',
        publicationDate: document.querySelector('meta[name="citation_publication_date"]')?.getAttribute('content') || '',
        doi: document.querySelector('meta[name="citation_doi"]')?.getAttribute('content') || ''
      }))()`, { title: "", publicationDate: "", doi: "" })
    : { title: "", publicationDate: "", doi: "" };
  const citationText = researchSquareCitation.title && researchSquareCitation.publicationDate
    ? `Preprint title\n${researchSquareCitation.title}\nPreprint posted\n${researchSquareCitation.publicationDate}${researchSquareCitation.doi ? `\nPreprint DOI\n${researchSquareCitation.doi}` : ""}`
    : "";
  const selectedPlatformSection = platform === "taylor-francis" || platform === "mdpi"
    ? await evaluatePageOr(contents, `(() => {
        const clean = (value) => String(value || '').replace(/\\s+/g, ' ').trim();
        const expected = /incomplete submissions?|under processing|website online|rejected|withdrawn|archived|my articles|active submissions?|returned submissions?|completed/i;
        const candidates = Array.from(document.querySelectorAll('[aria-selected=true],[aria-current=page],[role=tab].active,.active,[class*=selected]'));
        return clean(candidates.map((node) => clean(node.innerText || node.textContent || node.getAttribute('aria-label')))
          .find((value) => value && value.length < 120 && expected.test(value)) || '');
      })()`, "")
    : "";
  const sectionText = selectedPlatformSection ? `Selected submission section\n${selectedPlatformSection}` : "";
  const pageText = [basic.pageText, ...supplementalText, sectionText, citationText].filter(Boolean).join("\n").slice(0, 115000);

  const researchSquareUserApi = platform === "research-square"
    ? await evaluatePageOr(contents, `(async () => {
        try {
          const response = await fetch('/api/auth/user', { credentials: 'include', cache: 'no-store' });
          if (!response.ok) return false;
          const payload = await response.json().catch(() => null);
          return Boolean(payload && typeof payload === 'object' && (
            payload.authenticated === true || payload.isAuthenticated === true || payload.id || payload.email ||
            payload.user?.id || payload.user?.email || payload.data?.id || payload.data?.email
          ));
        } catch { return false; }
      })()`, false)
    : null;

  return {
    ...basic,
    pageText,
    tables: tables.slice(0, 30),
    links: links.slice(0, 700),
    blocks: blocks.slice(0, 400),
    loginSignals: {
      passwordField: basic.loginSignals.passwordField || supplementalPasswordField,
      loginText: /(?:sign in|log in|login|continue with orcid|forgot password)/i.test(pageText.slice(0, 16000)),
      authenticatedText: /(?:author center|submitted manuscripts|manuscripts with decisions|my articles|my papers|publicly available papers|abstract id|peer review timeline|manuscript status|submission status|submissions being processed|author main menu|progress so far|show history|current status|under processing|website online)/i.test(pageText),
      researchSquareUserApi,
    },
  };
}

async function captureTaylorFrancisExpandedCards(contents: WebContents): Promise<CapturedPage["blocks"]> {
  const ids = await evaluatePageOr(contents, `(() => {
    const lines = (node) => String(node?.innerText || node?.textContent || '').split(/\\r?\\n/)
      .map((line) => line.replace(/\\s+/g, ' ').trim()).filter(Boolean);
    const values = [];
    for (const node of document.querySelectorAll('*')) {
      const value = lines(node);
      const marker = value.findIndex((line) => /^submission$/i.test(line));
      if (marker < 0 || !value[marker + 1] || !/^title$/i.test(value[marker + 2] || '')) continue;
      if (!value.some((line) => /^journal$/i.test(line)) || !value.some((line) => /^status$/i.test(line))) continue;
      values.push(value[marker + 1]);
    }
    return [...new Set(values)].slice(0, 80);
  })()`, [] as string[]);
  const captured: CapturedPage["blocks"] = [];
  for (const submissionId of ids) {
    const probeScript = (activate: boolean) => `(() => {
      const expected = ${JSON.stringify(submissionId)};
      const clean = (value, limit = 24000) => String(value || '').split(/\\r?\\n/)
        .map((line) => line.replace(/\\s+/g, ' ').trim()).filter(Boolean).join('\\n').slice(0, limit);
      const candidates = Array.from(document.querySelectorAll('*')).filter((node) => {
        const lines = clean(node.innerText || node.textContent).split('\\n');
        const marker = lines.findIndex((line, index) => /^submission$/i.test(line) && lines[index + 1] === expected);
        if (marker < 0 || lines[marker + 1] !== expected) return false;
        return lines.some((line) => /^title$/i.test(line)) && lines.some((line) => /^journal$/i.test(line)) && lines.some((line) => /^status$/i.test(line));
      }).sort((left, right) => {
        const cardCount = (node) => {
          const lines = clean(node.innerText || node.textContent).split('\\n');
          return lines.filter((line, index) => /^submission$/i.test(line) && /^[a-z0-9-]{4,}$/i.test(lines[index + 1] || '')).length;
        };
        return cardCount(left) - cardCount(right)
          || clean(left.innerText || left.textContent).length - clean(right.innerText || right.textContent).length;
      });
      const candidate = candidates[0];
      const card = candidate?.closest?.('.submission.card') || candidate;
      if (!card) return null;
      const dated = /\\b\\d{1,2}\\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\s+\\d{4}\\b/i.test(clean(card.innerText || card.textContent));
      const ancestors = [];
      for (let node = card; node && node !== document.body; node = node.parentElement) ancestors.push(node);
      const interactive = ancestors.find((node) => {
        const style = getComputedStyle(node);
        const role = node.getAttribute('role') || '';
        const tabIndex = Number(node.getAttribute('tabindex'));
        return style.cursor === 'pointer' || /^(?:button|tab|link)$/i.test(role)
          || node.hasAttribute('onclick') || (Number.isFinite(tabIndex) && tabIndex >= 0);
      }) || card;
      interactive.scrollIntoView({ block: 'center', inline: 'nearest' });
      const rect = interactive.getBoundingClientRect();
      if (${JSON.stringify(activate)} && !dated) {
        const host = card.closest?.('app-submission');
        const context = host?.__ngContext__ || card.__ngContext__;
        const component = globalThis.ng?.getComponent?.(host)
          || (Array.isArray(context) ? context.find((value) => value && typeof value.showToggleNotch === 'function') : null);
        if (component && typeof component.showToggleNotch === 'function') {
          component.showToggleNotch(component.index);
        } else {
        // HTMLElement.click() follows the framework's registered click path;
        // constructing a MouseEvent alone does not activate T&F's Angular
        // article accordion in a background WebContents.
          if (typeof interactive.click === 'function') interactive.click();
          else interactive.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, button: 0 }));
        }
      }
      // The card body contains nested controls and does not toggle from its
      // centre. T&F exposes the accordion hit target as the notch at the card's
      // upper-left edge.
      return { x: Math.round(rect.left + Math.min(32, rect.width / 4)), y: Math.round(rect.top + Math.min(32, rect.height / 4)), dated };
    })()`;
    let probe = await evaluatePageOr<{ x: number; y: number; dated: boolean } | null>(contents, probeScript(true), null);
    if (!probe) continue;
    if (!probe.dated) {
      await new Promise((resolve) => setTimeout(resolve, 450));
      probe = await evaluatePageOr<{ x: number; y: number; dated: boolean } | null>(contents, probeScript(false), null);
      if (probe && !probe.dated) {
        await dispatchTrustedPageClick(contents, probe.x, probe.y);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    const block = await evaluatePageOr<CapturedPage["blocks"][number] | null>(contents, `(() => {
      const expected = ${JSON.stringify(submissionId)};
      const clean = (value, limit = 24000) => String(value || '').split(/\\r?\\n/)
        .map((line) => line.replace(/\\s+/g, ' ').trim()).filter(Boolean).join('\\n').slice(0, limit);
      const candidates = Array.from(document.querySelectorAll('*')).filter((node) => {
        const lines = clean(node.innerText || node.textContent).split('\\n');
        return lines.some((line, index) => /^submission$/i.test(line) && lines[index + 1] === expected)
          && lines.some((line) => /^title$/i.test(line)) && lines.some((line) => /^journal$/i.test(line)) && lines.some((line) => /^status$/i.test(line));
      }).sort((left, right) => {
        const cardCount = (node) => {
          const lines = clean(node.innerText || node.textContent).split('\\n');
          return lines.filter((line, index) => /^submission$/i.test(line) && /^[a-z0-9-]{4,}$/i.test(lines[index + 1] || '')).length;
        };
        return cardCount(left) - cardCount(right)
          || clean(left.innerText || left.textContent).length - clean(right.innerText || right.textContent).length;
      });
      const candidate = candidates[0];
      const card = candidate?.closest?.('.submission.card') || candidate;
      if (!card) return null;
      return {
        text: clean(card.innerText || card.textContent),
        links: Array.from(card.querySelectorAll('a[href]')).slice(0, 25).map((anchor) => ({
          text: clean(anchor.innerText || anchor.textContent, 500), href: typeof anchor.href === 'string' ? anchor.href : ''
        })).filter((item) => item.href)
      };
    })()`, null);
    if (block?.text) captured.push(block);
  }
  return captured;
}

async function dispatchTrustedPageClick(contents: WebContents, x: number, y: number): Promise<void> {
  const pageDebugger = contents.debugger;
  const alreadyAttached = pageDebugger.isAttached();
  try {
    if (!alreadyAttached) pageDebugger.attach("1.3");
    await pageDebugger.sendCommand("Input.dispatchMouseEvent", {
      type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1,
    });
    await pageDebugger.sendCommand("Input.dispatchMouseEvent", {
      type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1,
    });
  } catch {
    contents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
    contents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
  } finally {
    if (!alreadyAttached && pageDebugger.isAttached()) pageDebugger.detach();
  }
}

async function capturePageBasics(
  contents: WebContents,
  platform: Exclude<BrowserAccount["platformKey"], "tracking-url">,
): Promise<CapturedPage> {
  try {
    return await contents.executeJavaScript(`(() => {
      const toolbar = document.getElementById('submission-manager-browser-toolbar');
      const toolbarText = String(toolbar?.innerText || toolbar?.textContent || '').trim();
      let pageText = String(document.body?.innerText || document.documentElement?.innerText || '');
      if (toolbarText && pageText.startsWith(toolbarText)) pageText = pageText.slice(toolbarText.length).trimStart();
      pageText = pageText.slice(0, 115000);
      const visiblePassword = Array.from(document.querySelectorAll('input[type=password]'))
        .some((node) => node.offsetParent !== null && !node.disabled);
      return {
        platform: ${JSON.stringify(platform)},
        pageUrl: location.href,
        pageTitle: document.title,
        pageText,
        tables: [], links: [], blocks: [], capturedAt: new Date().toISOString(),
        loginSignals: {
          passwordField: visiblePassword,
          loginText: /(?:sign in|log in|login|continue with orcid|forgot password)/i.test(pageText.slice(0, 12000)),
          authenticatedText: /(?:author center|submitted manuscripts|manuscripts with decisions|my articles|peer review timeline|manuscript status|submission status|submissions being processed|author main menu|progress so far|show history|current status|under processing|website online)/i.test(pageText),
          researchSquareUserApi: null
        }
      };
    })()`, true) as CapturedPage;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const url = contents.isDestroyed() ? "closed browser page" : contents.getURL();
    throw new Error(`The signed-in web page could not be read at ${url}: ${detail}`);
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out after ${timeoutMs}ms while ${label}.`)), timeoutMs);
    timer.unref?.();
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

async function evaluatePageOr<T>(contents: Pick<WebContents, "executeJavaScript">, script: string, fallback: T): Promise<T> {
  try {
    return await withTimeout(contents.executeJavaScript(script, true) as Promise<T>, DEFAULT_EVALUATE_TIMEOUT_MS, "evaluating page script");
  } catch {
    return fallback;
  }
}

async function captureAuthenticationPage(contents: WebContents, platform: BrowserAccount["platformKey"]): Promise<CapturedPage> {
  if (platform === "tracking-url") throw new Error("Direct tracking URLs do not have an authenticated dashboard parser.");
  const page = await withTimeout(contents.executeJavaScript(`(() => {
    const pageText = String(document.body?.innerText || document.body?.textContent || '').slice(0, 40000);
    const links = Array.from(document.querySelectorAll('a[href]')).slice(0, 200).map((node) => ({
      text: String(node.innerText || node.textContent || node.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 120),
      href: node.href || '',
    })).filter((item) => item.href && /^https?:/i.test(item.href));
    return {
      platform: ${JSON.stringify(platform)},
      pageUrl: location.href,
      pageTitle: document.title,
      pageText,
      tables: [], links, blocks: [], capturedAt: new Date().toISOString(),
      loginSignals: {
        passwordField: Array.from(document.querySelectorAll('input[type=password]'))
          .some((node) => node.offsetParent !== null && !node.disabled),
        loginText: /(?:sign in|log in|login|continue with orcid|forgot password)/i.test(pageText.slice(0, 12000)),
        authenticatedText: /(?:author center|submitted manuscripts|manuscripts with decisions|my articles|peer review timeline|manuscript status|submission status|submissions being processed|author main menu|progress so far|show history|current status|under processing|website online)/i.test(pageText),
        researchSquareUserApi: null
      }
    };
  })()`, true) as Promise<CapturedPage>, DEFAULT_EVALUATE_TIMEOUT_MS, "capturing authentication state");
  const supplementalText: string[] = [];
  let supplementalLinks: CapturedPage["links"] = [];
  let supplementalPasswordField = false;
  for (const frame of contents.mainFrame.framesInSubtree.slice(1, 17)) {
    if (frame.isDestroyed() || frame.detached) continue;
    const framePage = await evaluatePageOr(frame, `(() => ({
      pageText: String(document.body?.innerText || document.body?.textContent || '').slice(0, 40000),
      passwordField: Array.from(document.querySelectorAll('input[type=password]'))
        .some((node) => node.offsetParent !== null && !node.disabled),
      links: Array.from(document.querySelectorAll('a[href]')).slice(0, 120).map((node) => ({
        text: String(node.innerText || node.textContent || node.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 120),
        href: node.href || '',
      })).filter((item) => item.href && /^https?:/i.test(item.href))
    }))()`, { pageText: "", passwordField: false, links: [] as CapturedPage["links"] });
    if (framePage.pageText && !page.pageText.includes(framePage.pageText)) supplementalText.push(framePage.pageText);
    if (framePage.links.length) supplementalLinks = supplementalLinks.concat(framePage.links);
    supplementalPasswordField ||= framePage.passwordField;
  }
  const pageText = [page.pageText, ...supplementalText].filter(Boolean).join("\n").slice(0, 80000);
  const links = [...page.links, ...supplementalLinks].slice(0, 400);
  return {
    ...page,
    pageText,
    links,
    loginSignals: {
      ...page.loginSignals,
      passwordField: page.loginSignals.passwordField || supplementalPasswordField,
      loginText: /(?:sign in|log in|login|continue with orcid|forgot password)/i.test(pageText.slice(0, 16000)),
      authenticatedText: /(?:author center|submitted manuscripts|manuscripts with decisions|my articles|peer review timeline|manuscript status|submission status|submissions being processed|author main menu|progress so far|show history|current status|under processing|website online)/i.test(pageText),
    },
  };
}

function confirmedAuthenticatedLanding(page: CapturedPage): boolean {
  if (page.loginSignals.passwordField) return false;
  if (page.loginSignals.authenticatedText) return true;
  return page.platform === "scholarone" && /\blog out\b/i.test(page.pageText) && /\bauthor\b/i.test(page.pageText);
}

async function installNavigationToolbar(contents: WebContents, label: string): Promise<void> {
  if (contents.isDestroyed()) return;
  await contents.executeJavaScript(`(() => {
    document.getElementById('submission-manager-browser-toolbar')?.remove();
    const bar = document.createElement('div');
    bar.id = 'submission-manager-browser-toolbar';
    bar.setAttribute('style', 'position:fixed;z-index:2147483647;top:0;left:0;right:0;height:46px;display:flex;align-items:center;gap:8px;padding:7px 10px;background:#122849;color:white;font:600 13px -apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.28)');
    const button = (text, title, action) => { const item = document.createElement('button'); item.textContent = text; item.title = title; item.setAttribute('style','height:32px;min-width:38px;padding:0 10px;border:1px solid rgba(255,255,255,.25);border-radius:7px;background:rgba(255,255,255,.12);color:white;cursor:pointer;font:700 13px -apple-system,sans-serif'); item.onclick = action; return item; };
    bar.append(button('←','Back',()=>history.back()), button('→','Forward',()=>history.forward()), button('↻','Refresh',()=>location.reload()));
    const name = document.createElement('strong'); name.textContent = ${JSON.stringify(label)}; name.style.cssText='white-space:nowrap;margin-left:3px'; bar.append(name);
    const url = document.createElement('span'); url.textContent = location.href; url.title = location.href; url.style.cssText='min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.72;font-weight:500;flex:1'; bar.append(url);
    bar.append(button('Hide & return',${JSON.stringify(`Return to ${APP_NAME}`)},()=>window.close()));
    document.body.append(bar);
    const currentPadding = Number.parseFloat(getComputedStyle(document.body).paddingTop) || 0;
    if (!document.body.dataset.submissionManagerToolbar) { document.body.style.paddingTop = (currentPadding + 46) + 'px'; document.body.dataset.submissionManagerToolbar='1'; }
  })()`, true).catch(() => undefined);
}
