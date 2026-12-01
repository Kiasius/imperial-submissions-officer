import { GenericTrackingUrlAdapter } from "./generic-adapter";
import { parseBrowserScan } from "./browser-scan";
import { detectPlatform } from "./platform-detection";
import type { ScholarOneSubmissionCandidate } from "./scholarone-adapter";
import type { AdapterContext, AdapterDetection, AuthenticationResult } from "./types";
import { TrackingUnavailableError } from "./types";

const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
const MAX_REDIRECTS = 20;
const MAX_RESPONSE_BYTES = 1_048_576;
const REQUEST_TIMEOUT_MS = 20_000;

type FetchLike = typeof fetch;
type SnappPage = { html: string; url: string; status: number; title: string | null };
type StoredCookie = { name: string; value: string; domain: string; path: string };

export type SnappAccountSession = {
  platform: "snapp";
  email: string;
  emailHint: string;
  password: string;
  cookies: StoredCookie[];
  verifiedAt: string;
  expiresAt: string;
};

export type SnappAccountInspection = {
  session: SnappAccountSession;
  finalUrl: string;
  pageTitle: string | null;
  candidate: ScholarOneSubmissionCandidate | null;
  authenticated: boolean;
};

export class SnappAdapter extends GenericTrackingUrlAdapter {
  readonly key = "snapp-account";
  readonly displayName = "Springer Nature SNAPP account";

  async canHandle(url: URL): Promise<AdapterDetection> {
    const detection = detectPlatform(url);
    return detection.key === "snapp"
      ? { canHandle: true, confidence: "HIGH", platformKey: "snapp", reason: detection.reason }
      : { canHandle: false, confidence: "HIGH", reason: "Not a recognized Springer Nature SNAPP URL." };
  }

  async authenticate(context: AdapterContext): Promise<AuthenticationResult> {
    return {
      authenticated: Boolean(context.credentialReference),
      requiresUserAction: context.credentialReference ? undefined : "SIGN_IN",
      message: context.credentialReference
        ? "An encrypted reusable Springer Nature account connection is available."
        : "Connect the Springer Nature account used by this SNAPP submission.",
    };
  }
}

export async function connectSnappAccount(
  directSubmissionUrl: string,
  email: string,
  password: string,
  fetchImpl: FetchLike = fetch,
): Promise<SnappAccountInspection> {
  const directUrl = validateSnappSubmissionUrl(directSubmissionUrl);
  if (!/^\S+@\S+\.\S+$/.test(email.trim())) throw new Error("Enter the email address used by the Springer Nature account.");
  if (!password) throw new Error("Springer Nature password is required.");
  const jar = new SnappCookieJar();
  return authenticateAndInspect(directUrl, email.trim(), password, jar, fetchImpl);
}

export async function inspectSnappSubmissionWithAccount(
  session: SnappAccountSession,
  directSubmissionUrl: string,
  fetchImpl: FetchLike = fetch,
): Promise<SnappAccountInspection> {
  const directUrl = validateSnappSubmissionUrl(directSubmissionUrl);
  const jar = new SnappCookieJar(session.cookies);
  const page = await requestSnapp(directUrl, { method: "GET" }, jar, fetchImpl);
  if (isAuthenticationPage(page)) {
    return authenticateAndInspect(directUrl, session.email, session.password, jar, fetchImpl);
  }
  assertAuthenticatedSubmissionPage(page, directUrl);
  return buildInspection(session.email, session.password, jar, page, directUrl, fetchImpl);
}

async function authenticateAndInspect(
  directUrl: URL,
  email: string,
  password: string,
  jar: SnappCookieJar,
  fetchImpl: FetchLike,
): Promise<SnappAccountInspection> {
  let page = await requestSnapp(directUrl, { method: "GET" }, jar, fetchImpl);
  if (!isAuthenticationPage(page)) {
    assertAuthenticatedSubmissionPage(page, directUrl);
    return buildInspection(email, password, jar, page, directUrl, fetchImpl);
  }

  assertNoInteractiveBarrier(page);
  const emailForm = extractLoginStageForm(page.html, new URL(page.url), "EMAIL");
  if (!emailForm) {
    throw new TrackingUnavailableError(
      "Springer Nature did not expose the expected email step. Open the account connection again if the login flow has changed.",
      "AUTH_REQUIRED",
      false,
    );
  }
  page = await submitLoginStage(page, emailForm, email, jar, fetchImpl);
  assertNoInteractiveBarrier(page);

  const passwordForm = extractLoginStageForm(page.html, new URL(page.url), "PASSWORD");
  if (!passwordForm) {
    if (extractLoginStageForm(page.html, new URL(page.url), "EMAIL") || /not\s+(?:recognized|found)|invalid\s+email/i.test(page.html)) {
      throw new TrackingUnavailableError("Springer Nature did not recognize this account email.", "AUTH_REQUIRED", false);
    }
    throw new TrackingUnavailableError(
      "Springer Nature did not expose the password step after the email step. The account may require another sign-in method.",
      "AUTH_REQUIRED",
      false,
    );
  }
  page = await submitLoginStage(page, passwordForm, password, jar, fetchImpl);
  assertNoInteractiveBarrier(page);
  if (isAuthenticationPage(page)) {
    if (/incorrect|invalid|try\s+again|password\s+(?:is\s+)?wrong/i.test(visibleText(page.html))) {
      throw new TrackingUnavailableError("Springer Nature rejected the account password.", "AUTH_REQUIRED", false);
    }
    throw new TrackingUnavailableError("Springer Nature did not complete the account sign-in.", "AUTH_REQUIRED", false);
  }
  assertAuthenticatedSubmissionPage(page, directUrl);
  return buildInspection(email, password, jar, page, directUrl, fetchImpl);
}

async function buildInspection(
  email: string,
  password: string,
  jar: SnappCookieJar,
  page: SnappPage,
  directUrl: URL,
  fetchImpl: FetchLike,
): Promise<SnappAccountInspection> {
  let combinedHtml = page.html;
  const historyUrl = findHistoryUrl(page.html, new URL(page.url));
  if (historyUrl && historyUrl.toString() !== page.url) {
    try {
      const historyPage = await requestSnapp(historyUrl, { method: "GET", headers: { referer: page.url } }, jar, fetchImpl);
      if (!isAuthenticationPage(historyPage)) combinedHtml += `\n${historyPage.html}`;
    } catch {
      // The main authenticated page is still useful when history is loaded only by client-side JavaScript.
    }
  }
  const candidate = parseAuthenticatedSnappPage(combinedHtml, directUrl.toString(), page.title);
  const now = new Date();
  return {
    session: {
      platform: "snapp",
      email,
      emailHint: maskEmail(email),
      password,
      cookies: jar.export(),
      verifiedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 12 * 60 * 60_000).toISOString(),
    },
    finalUrl: page.url,
    pageTitle: page.title,
    candidate,
    authenticated: true,
  };
}

function parseAuthenticatedSnappPage(html: string, directUrl: string, pageTitle: string | null): ScholarOneSubmissionCandidate | null {
  try {
    const parsed = parseBrowserScan({
      platform: "snapp",
      pageUrl: directUrl,
      expectedUrl: directUrl,
      pageTitle: pageTitle ?? undefined,
      pageText: visibleText(html).slice(0, 120_000),
      tables: [],
      links: [],
      blocks: [],
      capturedAt: new Date().toISOString(),
    });
    return parsed.platform === "snapp" ? parsed.submissions[0] ?? null : null;
  } catch {
    return null;
  }
}

type LoginForm = {
  action: URL;
  method: "GET" | "POST";
  hiddenFields: Array<[string, string]>;
  fieldName: string;
  submitField: { name: string; value: string } | null;
};

function extractLoginStageForm(html: string, pageUrl: URL, stage: "EMAIL" | "PASSWORD"): LoginForm | null {
  for (const match of html.matchAll(/<form\b([^>]*)>([\s\S]{0,120000}?)<\/form>/gi)) {
    const formAttributes = attributes(match[1]);
    const inputs = [...match[2].matchAll(/<input\b([^>]*)>/gi)].map((input) => attributes(input[1]));
    const wanted = inputs.find((input) => {
      const type = (input.type ?? "text").toLowerCase();
      const identity = `${input.name ?? ""} ${input.id ?? ""}`.toLowerCase();
      return stage === "EMAIL"
        ? (type === "email" || ((type === "text" || !input.type) && /email|user(?:name)?/.test(identity)))
        : type === "password" || /password/.test(identity);
    });
    if (!wanted?.name) continue;
    const hiddenFields = inputs
      .filter((input) => input.type?.toLowerCase() === "hidden" && input.name)
      .map((input) => [input.name!, decodeHtml(input.value ?? "")] as [string, string]);
    const submit = [...match[2].matchAll(/<(?:button|input)\b([^>]*)>/gi)]
      .map((button) => attributes(button[1]))
      .find((button) => button.name && ["submit", "button", ""].includes((button.type ?? "").toLowerCase()));
    return {
      action: validateSnappJourneyUrl(new URL(decodeHtml(formAttributes.action ?? pageUrl.toString()), pageUrl)),
      method: formAttributes.method?.toUpperCase() === "GET" ? "GET" : "POST",
      hiddenFields,
      fieldName: wanted.name,
      submitField: submit?.name ? { name: submit.name, value: decodeHtml(submit.value ?? "") } : null,
    };
  }
  return null;
}

async function submitLoginStage(
  page: SnappPage,
  form: LoginForm,
  value: string,
  jar: SnappCookieJar,
  fetchImpl: FetchLike,
): Promise<SnappPage> {
  const fields = new URLSearchParams(form.hiddenFields);
  fields.set(form.fieldName, value);
  if (form.submitField) fields.set(form.submitField.name, form.submitField.value);
  if (form.method === "GET") {
    const url = new URL(form.action);
    for (const [name, fieldValue] of fields) url.searchParams.set(name, fieldValue);
    return requestSnapp(url, { method: "GET", headers: { referer: page.url } }, jar, fetchImpl);
  }
  return requestSnapp(form.action, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: new URL(page.url).origin,
      referer: page.url,
    },
    body: fields.toString(),
  }, jar, fetchImpl);
}

async function requestSnapp(url: URL, init: RequestInit, jar: SnappCookieJar, fetchImpl: FetchLike): Promise<SnappPage> {
  let currentUrl = validateSnappJourneyUrl(url);
  let method = (init.method ?? "GET").toUpperCase();
  let body = init.body;
  const visited = new Set<string>();
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const cookieHeader = jar.header(currentUrl);
    const visitKey = `${method}|${currentUrl.toString()}|${cookieHeader}`;
    if (visited.has(visitKey)) throw new TrackingUnavailableError("Springer Nature authentication entered a genuine redirect loop.", "TEMPORARY_FAILURE", true);
    visited.add(visitKey);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        ...init,
        method,
        body: method === "GET" || method === "HEAD" ? undefined : body,
        redirect: "manual",
        signal: controller.signal,
        headers: {
          accept: "text/html,application/xhtml+xml;q=0.9",
          "accept-language": "en-GB,en;q=0.9",
          "user-agent": USER_AGENT,
          ...(init.headers ?? {}),
          ...(cookieHeader ? { cookie: cookieHeader } : {}),
        },
      });
    } catch (error) {
      if (controller.signal.aborted) throw new TrackingUnavailableError("Springer Nature authentication timed out.", "TEMPORARY_FAILURE", true);
      throw new TrackingUnavailableError(error instanceof Error ? error.message : "Springer Nature could not be reached.", "TEMPORARY_FAILURE", true);
    } finally {
      clearTimeout(timeout);
    }
    jar.collect(currentUrl, response.headers);
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new TrackingUnavailableError("Springer Nature returned an incomplete authentication redirect.", "TEMPORARY_FAILURE", true);
      if (redirects === MAX_REDIRECTS) throw new TrackingUnavailableError("Springer Nature authentication exceeded the allowed redirect journey.", "TEMPORARY_FAILURE", true);
      currentUrl = validateSnappJourneyUrl(new URL(location, currentUrl));
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
        method = "GET";
        body = undefined;
      }
      continue;
    }
    if (!response.ok) throw new TrackingUnavailableError(`Springer Nature returned HTTP ${response.status}.`, response.status >= 500 ? "TEMPORARY_FAILURE" : "AUTH_REQUIRED", response.status >= 500);
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
      throw new TrackingUnavailableError("Springer Nature did not return an HTML authentication page.", "TEMPORARY_FAILURE", true);
    }
    const html = await readLimitedText(response);
    return { html, url: currentUrl.toString(), status: response.status, title: tagText(html, "title") };
  }
  throw new TrackingUnavailableError("Springer Nature authentication could not complete.", "TEMPORARY_FAILURE", true);
}

function validateSnappSubmissionUrl(value: string | URL): URL {
  const url = validateSnappJourneyUrl(value instanceof URL ? value : new URL(value));
  if (!/\/submission-details\/[a-z0-9-]{16,}/i.test(url.pathname) || detectPlatform(url).key !== "snapp") {
    throw new Error("Use the direct Springer Nature SNAPP submission-details URL.");
  }
  url.hash = "";
  return url;
}

function validateSnappJourneyUrl(url: URL): URL {
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Springer Nature authentication requires standard HTTPS URLs without embedded credentials.");
  }
  const hostname = url.hostname.toLowerCase();
  if (!(hostname === "springernature.com" || hostname.endsWith(".springernature.com") || hostname === "nature.com" || hostname.endsWith(".nature.com"))) {
    throw new Error("The authentication redirect left the approved Springer Nature domains.");
  }
  url.hash = "";
  return url;
}

function isAuthenticationPage(page: SnappPage): boolean {
  const url = new URL(page.url);
  return /(?:^|\.)idp(?:-|\.)|authenticator/i.test(url.hostname)
    || Boolean(extractLoginStageForm(page.html, url, "EMAIL"))
    || Boolean(extractLoginStageForm(page.html, url, "PASSWORD"));
}

function assertAuthenticatedSubmissionPage(page: SnappPage, expected: URL): void {
  const actual = new URL(page.url);
  const expectedId = expected.pathname.match(/\/submission-details\/([a-z0-9-]{16,})/i)?.[1];
  const actualId = actual.pathname.match(/\/submission-details\/([a-z0-9-]{16,})/i)?.[1];
  if (!expectedId || !actualId || expectedId.toLowerCase() !== actualId.toLowerCase() || isAuthenticationPage(page)) {
    throw new TrackingUnavailableError("Springer Nature sign-in did not return to the requested SNAPP manuscript.", "AUTH_REQUIRED", false);
  }
}

function assertNoInteractiveBarrier(page: SnappPage): void {
  const text = visibleText(page.html).slice(0, 20_000);
  if (/captcha|verify\s+(?:that\s+)?you\s+are\s+human|security\s+challenge/i.test(text)) {
    throw new TrackingUnavailableError("Springer Nature requires browser verification before this account can be connected.", "BLOCKED", false);
  }
  if (/multi[- ]factor|two[- ]factor|verification\s+code|one[- ]time\s+(?:code|password)|authenticator\s+app/i.test(text)) {
    throw new TrackingUnavailableError("Springer Nature requires an MFA step that must be completed in the browser.", "BLOCKED", false);
  }
}

function findHistoryUrl(html: string, pageUrl: URL): URL | null {
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]{0,1000}?)<\/a>/gi)) {
    if (!/(?:show\s+history|progress\s+so\s+far|submission\s+status\s+history)/i.test(visibleText(match[2]))) continue;
    const href = attributes(match[1]).href;
    if (!href) continue;
    try { return validateSnappJourneyUrl(new URL(decodeHtml(href), pageUrl)); } catch { /* Ignore unsafe or non-navigation controls. */ }
  }
  return null;
}

class SnappCookieJar {
  private readonly cookies = new Map<string, StoredCookie>();

  constructor(initial: StoredCookie[] = []) {
    for (const cookie of initial) this.cookies.set(`${cookie.domain}\n${cookie.path}\n${cookie.name}`, cookie);
  }

  collect(responseUrl: URL, headers: Headers): void {
    const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    const values = getSetCookie ? getSetCookie.call(headers) : splitSetCookie(headers.get("set-cookie"));
    for (const raw of values) {
      const segments = raw.split(";").map((part) => part.trim());
      const separator = segments[0]?.indexOf("=") ?? -1;
      if (separator <= 0) continue;
      const name = segments[0].slice(0, separator).trim();
      const value = segments[0].slice(separator + 1).trim();
      const domain = (segments.find((segment) => /^domain=/i.test(segment))?.slice(7) ?? responseUrl.hostname).replace(/^\./, "").toLowerCase();
      const path = segments.find((segment) => /^path=/i.test(segment))?.slice(5) || "/";
      if (!hostnameMatches(responseUrl.hostname, domain)) continue;
      const key = `${domain}\n${path}\n${name}`;
      if (!value || segments.some((segment) => /^max-age=0$/i.test(segment))) this.cookies.delete(key);
      else this.cookies.set(key, { name, value, domain, path });
    }
  }

  header(url: URL): string {
    return [...this.cookies.values()]
      .filter((cookie) => hostnameMatches(url.hostname, cookie.domain) && url.pathname.startsWith(cookie.path))
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; ");
  }

  export(): StoredCookie[] { return [...this.cookies.values()]; }
}

function hostnameMatches(hostname: string, domain: string): boolean {
  const host = hostname.toLowerCase();
  const normalized = domain.toLowerCase();
  return host === normalized || host.endsWith(`.${normalized}`);
}

function splitSetCookie(value: string | null): string[] {
  return value ? value.split(/,(?=\s*[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/) : [];
}

function attributes(value: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of value.matchAll(/([:\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    result[match[1].toLowerCase()] = decodeHtml(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return result;
}

function decodeHtml(value: string): string {
  return value.replace(/&(?:#(x?[0-9a-f]+)|([a-z]+));/gi, (match, numeric: string | undefined, named: string | undefined) => {
    if (numeric) {
      const code = Number.parseInt(numeric.toLowerCase().startsWith("x") ? numeric.slice(1) : numeric, numeric.toLowerCase().startsWith("x") ? 16 : 10);
      try { return Number.isFinite(code) ? String.fromCodePoint(code) : match; } catch { return match; }
    }
    return ({ amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " } as Record<string, string>)[named?.toLowerCase() ?? ""] ?? match;
  });
}

function visibleText(html: string): string {
  return decodeHtml(html
    .replace(/<(?:script|style|noscript)\b[\s\S]*?<\/(?:script|style|noscript)>/gi, " ")
    .replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/\r/g, "").replace(/[\t ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function tagText(html: string, tag: string): string | null {
  const match = html.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]{0,2000}?)<\\/${tag}>`, "i"));
  return match ? visibleText(match[1]).slice(0, 500) || null : null;
}

async function readLimitedText(response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_RESPONSE_BYTES) throw new TrackingUnavailableError("Springer Nature returned an unexpectedly large page.", "TEMPORARY_FAILURE", true);
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) throw new TrackingUnavailableError("Springer Nature returned an unexpectedly large page.", "TEMPORARY_FAILURE", true);
  return text;
}

function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  return `${local.slice(0, 1)}${local.length > 1 ? "•••" : ""}@${domain}`;
}
