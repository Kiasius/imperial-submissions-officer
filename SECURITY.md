# Security Policy

## Supported Versions

Security fixes are maintained on the latest release on `main`:

| Version | Supported |
| ------- | --------- |
| `0.1.x` | Yes |

## Architecture and Local Security Boundary

Imperial Submissions Officer is a local-first macOS desktop application. There is no hosted backend, no telemetry, no analytics beacon, and no third-party cloud sync.

### Process Isolation and Permissions

- **Renderer isolation**: The main UI renderer runs with `nodeIntegration: false`, `contextIsolation: true`, and `sandbox: true`. All main-process actions pass through a strict, allowlisted IPC preload bridge (`desktop/main/preload.ts`) that verifies the sender origin against the custom `submission-manager://` protocol. The default Electron session denies all browser permission requests and rejects renderer navigations outside `submission-manager://app/`.
- **Publisher windows**: Remote publisher portals open in separate sandboxed Electron `BrowserWindow` instances with `nodeIntegration: false`, `contextIsolation: true`, `webSecurity: true`, all browser permission requests denied (`setPermissionRequestHandler(() => callback(false))`), and navigation restricted strictly to `https:`.
- **Per-account cookie partitions**: Each connected platform account (and each individual ScholarOne or Editorial Manager journal site) receives its own isolated persistent Chromium partition (`persist:...`) so sessions cannot leak across accounts or sibling journals.

### Local Data and Credential Storage

- **Database**: Manuscript records, status events, deadlines, and sync logs live in a single local SQLite database inside macOS `~/Library/Application Support/Submission Manager/` with `0600` file permissions and `0700` directory permissions.
- **Credentials**: Users may sign in interactively without saving a password. When a user explicitly saves credentials for silent background re-authentication, secrets are encrypted at rest via macOS Keychain / Electron `safeStorage` (or AES-256-GCM backed by a local `0600` key when Keychain is unavailable). Plaintext passwords are never returned over IPC, rendered in the UI, written to logs, or included in JSON/CSV exports.
- **Idle renderer reclamation**: Background synchronization windows are destroyed after 3 minutes of inactivity after flushing cookies and storage, minimizing resident memory and open web sessions.

### Network Communication Scope

The application contacts the network in three ways. It sends no telemetry, crash reports, usage metrics, or journal-ranking lookups.

**1. Account and manuscript URLs.** A platform account's login, dashboard, and manuscript target URLs must belong to that platform's domain (`desktop/main/connector-manager.ts`):

- ScholarOne Manuscripts: `manuscriptcentral.com` and its subdomains
- Editorial Manager / Elsevier: `editorialmanager.com` and its subdomains
- Springer Nature SNAPP: `submission.springernature.com`, `submission.nature.com`, `editorial.springernature.com`
- Taylor & Francis Submission Portal: `tandfonline.com`, `taylorandfrancis.com`, and their subdomains
- MDPI SuSy: `mdpi.com` and its subdomains
- Research Square: `researchsquare.com` and its subdomains
- SSRN: `ssrn.com` and its subdomains

**2. Pages inside publisher windows.** A publisher window behaves like a normal browser tab in its own isolated profile. The publisher page loads the scripts, styles, images, and frames it references, including third-party hosts such as CDNs, CAPTCHA providers, cookie-consent services, and analytics. Sign-in redirects to identity providers (for example ORCID or institutional SSO) are followed. The application limits top-level navigation and pop-ups to `https:` URLs and does not filter requests by host.

Saved credentials are filled only on the following hosts (`desktop/main/credential-origin.ts`); ScholarOne and Editorial Manager credentials are filled only on the exact journal site the account was created for:

- `submission.springernature.com`, `submission.nature.com`, `editorial.springernature.com`, `idp.springernature.com`, `idp-personal-authenticator.springernature.com` (Springer Nature SNAPP)
- `rp.tandfonline.com`, `submission.tandfonline.com`, `accounts.tandfonline.com`, `tandfonline.com`, `www.tandfonline.com`, `taylorandfrancis.com` and its subdomains (Taylor & Francis)
- `susy.mdpi.com`, `login.mdpi.com`, `www.mdpi.com` (MDPI SuSy)
- `www.researchsquare.com`, `researchsquare.com`, `accounts.researchsquare.com` (Research Square)
- `hq.ssrn.com`, `papers.ssrn.com`, `www.ssrn.com`, `ssrn.com`, `id.elsevier.com` (SSRN)

**3. Public tracking URLs.** When the user runs a tracking check on a submission that has a public tracking URL and no linked platform account, the main process fetches that URL directly. Only HTTP(S) on standard ports is accepted; URLs with embedded credentials or local, private, or link-local addresses are rejected, and every redirect is revalidated (see `TRACKING_ADAPTERS.md`, *Generic public inspection*).

Optional journal ranking and review-time reference catalogues are loaded offline from user-provided JSON files inside `~/Library/Application Support/Submission Manager/`. No proprietary third-party ranking databases are bundled.

### Publisher Access Policy

- All connectors operate through the user's own authenticated session inside a managed Chromium browser window using visible page DOM extraction.
- The application does not bypass CAPTCHA, Cloudflare Turnstile, MFA/2FA, paywalls, or rate limits, and never auto-accepts optional tracking cookies on behalf of the user. When a publisher requires human verification, cookie consent, or re-authentication, background sync pauses cleanly and surfaces `LOGIN_REQUIRED` so the user can complete sign-in manually.
- Synchronization failures degrade gracefully to manual status tracking and never delete historical records.

### Code Signing Note

Community builds distributed on GitHub Releases are ad-hoc signed (`codesign --sign -`) rather than Apple Developer ID notarized. See `README.md` for SHA-256 verification and macOS Gatekeeper first-launch instructions.

## Reporting a Vulnerability

Please do **not** open a public GitHub issue for security vulnerabilities.

Report vulnerabilities privately via GitHub Security Advisories:
https://github.com/Kiasius/imperial-submissions-officer/security/advisories/new

Include:

- A clear description of the vulnerability and affected component/file path
- Minimal reproduction steps or proof of concept
- Potential impact (e.g., credential exposure, IPC escalation, cross-partition leak, XSS)

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.
