import { platformSessionScope } from "./account-repository";
import type { DesktopPlatformKey } from "../shared/types";

export type CredentialAccountScope = {
  platformKey: DesktopPlatformKey;
  loginUrl: string;
  dashboardUrl?: string | null;
};

const PLATFORM_CREDENTIAL_HOSTS: Record<Exclude<DesktopPlatformKey, "scholarone" | "editorial-manager" | "tracking-url">, readonly string[]> = {
  snapp: [
    "submission.springernature.com",
    "submission.nature.com",
    "editorial.springernature.com",
    "idp.springernature.com",
    "idp-personal-authenticator.springernature.com",
  ],
  "taylor-francis": [
    "rp.tandfonline.com",
    "submission.tandfonline.com",
    "accounts.tandfonline.com",
    "www.tandfonline.com",
    "tandfonline.com",
  ],
  mdpi: [
    "susy.mdpi.com",
    "login.mdpi.com",
    "www.mdpi.com",
  ],
  "research-square": [
    "www.researchsquare.com",
    "researchsquare.com",
    "accounts.researchsquare.com",
  ],
  ssrn: [
    "hq.ssrn.com",
    "papers.ssrn.com",
    "www.ssrn.com",
    "ssrn.com",
    "id.elsevier.com",
  ],
};

function parseHttpsUrl(value: string): URL | null {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Verify that `hostname` belongs to the official publisher domain(s) for the
 * selected platform account.
 */
export function isAllowedPlatformHost(platform: DesktopPlatformKey, hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  if (platform === "snapp") {
    return ["submission.springernature.com", "submission.nature.com", "editorial.springernature.com"].includes(normalized);
  }
  if (platform === "scholarone") {
    return normalized === "manuscriptcentral.com" || normalized.endsWith(".manuscriptcentral.com");
  }
  if (platform === "editorial-manager") {
    return normalized === "editorialmanager.com" || normalized.endsWith(".editorialmanager.com");
  }
  if (platform === "research-square") {
    return normalized === "researchsquare.com" || normalized.endsWith(".researchsquare.com");
  }
  if (platform === "ssrn") {
    return normalized === "ssrn.com" || normalized.endsWith(".ssrn.com");
  }
  if (platform === "taylor-francis") {
    return normalized === "tandfonline.com"
      || normalized.endsWith(".tandfonline.com")
      || normalized === "taylorandfrancis.com"
      || normalized.endsWith(".taylorandfrancis.com");
  }
  if (platform === "mdpi") {
    return normalized === "mdpi.com" || normalized.endsWith(".mdpi.com");
  }
  return false;
}

/**
 * Verify that `value` is a standard HTTPS URL without embedded credentials and
 * belongs to the official publisher domain(s) for `platform`.
 */
export function isAllowedPlatformUrl(platform: DesktopPlatformKey, value: string): boolean {
  const parsed = parseHttpsUrl(value);
  if (!parsed) return false;
  if (platform === "tracking-url") return true;
  return isAllowedPlatformHost(platform, parsed.hostname);
}

/**
 * Verify that `candidateUrl` belongs to the exact platform origin (and exact
 * journal path for ScholarOne / Editorial Manager) permitted to receive saved
 * credentials for `account`. Cross-origin iframes, redirects to untrusted
 * hosts, HTTP pages, misconfigured third-party account URLs, and sibling
 * journals are strictly rejected.
 */
export function isAllowedCredentialUrl(account: CredentialAccountScope, candidateUrl: string): boolean {
  if (account.platformKey === "tracking-url") return false;
  const parsed = parseHttpsUrl(candidateUrl);
  if (!parsed) return false;
  const hostname = parsed.hostname.toLowerCase();

  if (account.platformKey === "scholarone" || account.platformKey === "editorial-manager") {
    if (!isAllowedPlatformHost(account.platformKey, hostname)) return false;
    const configuredUrl = account.dashboardUrl ?? account.loginUrl;
    const scopeSource = isAllowedPlatformUrl(account.platformKey, configuredUrl)
      ? configuredUrl
      : isAllowedPlatformUrl(account.platformKey, account.loginUrl)
        ? account.loginUrl
        : null;
    if (!scopeSource) return false;
    const expectedScope = platformSessionScope(account.platformKey, scopeSource);
    if (!expectedScope) return false;
    return platformSessionScope(account.platformKey, parsed.toString()) === expectedScope;
  }

  if (account.platformKey === "taylor-francis") {
    if (hostname === "taylorandfrancis.com" || hostname.endsWith(".taylorandfrancis.com")) return true;
  }

  return PLATFORM_CREDENTIAL_HOSTS[account.platformKey].includes(hostname);
}

/**
 * Verify that a login form's resolved submission action URL is permitted to
 * receive saved credentials for `account`.
 */
export function isAllowedCredentialFormAction(
  account: CredentialAccountScope,
  frameUrl: string,
  rawAction: string | null | undefined,
): boolean {
  if (!isAllowedCredentialUrl(account, frameUrl)) return false;
  const trimmed = (rawAction ?? "").trim();
  if (!trimmed) return true; // Empty action submits to the already-validated frameUrl.
  if (/^(?:javascript|data|vbscript|blob):/i.test(trimmed)) return false;
  try {
    const resolved = new URL(trimmed, frameUrl);
    return isAllowedCredentialUrl(account, resolved.toString());
  } catch {
    return false;
  }
}
