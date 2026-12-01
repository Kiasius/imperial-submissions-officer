import { detectPlatform, type PlatformDetection } from "./platform-detection";
import { normalizePublicStatus } from "./status-normalizer";
import type { NormalizedStatus } from "../../db/schema";
import type { TrackingConfidence } from "./types";

const MAX_REDIRECTS = 12;
const MAX_RESPONSE_BYTES = 512 * 1024;
const REQUEST_TIMEOUT_MS = 12_000;

export type PublicTrackingInspection = {
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number;
  contentType: string;
  pageTitle: string | null;
  description: string | null;
  canonicalUrl: string | null;
  platform: PlatformDetection;
  rawStatus: string | null;
  normalizedStatus: NormalizedStatus | null;
  statusConfidence: TrackingConfidence | null;
  statusRuleId: string | null;
  statusDate: string | null;
  statusDateSource: "META" | "DATA_ATTRIBUTE" | "STRUCTURED_DATA" | "LABELLED_FIELD" | null;
  loginRequired: boolean;
  bytesRead: number;
  redirectCount: number;
  observedAt: string;
};

export class TrackingInspectionError extends Error {
  constructor(
    message: string,
    readonly code: "UNSAFE_URL" | "AUTH_REQUIRED" | "RATE_LIMITED" | "HTTP_ERROR" | "UNSUPPORTED_CONTENT" | "RESPONSE_TOO_LARGE" | "TIMEOUT" | "NETWORK_ERROR",
    readonly retryable: boolean,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = "TrackingInspectionError";
  }
}

export function validatePublicTrackingUrl(value: string | URL): URL {
  let url: URL;
  try { url = value instanceof URL ? new URL(value) : new URL(value); }
  catch { throw new TrackingInspectionError("The tracking URL is invalid.", "UNSAFE_URL", false); }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TrackingInspectionError("Only HTTP and HTTPS tracking URLs are allowed.", "UNSAFE_URL", false);
  }
  if (url.username || url.password) {
    throw new TrackingInspectionError("Tracking URLs may not contain embedded credentials.", "UNSAFE_URL", false);
  }
  if (url.href.length > 2_048) throw new TrackingInspectionError("The tracking URL is too long.", "UNSAFE_URL", false);
  const expectedPort = url.protocol === "https:" ? "443" : "80";
  if (url.port && url.port !== expectedPort) {
    throw new TrackingInspectionError("Non-standard network ports are not allowed for public tracking.", "UNSAFE_URL", false);
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname.length > 253 || isBlockedHostname(hostname) || isPrivateIp(hostname)) {
    throw new TrackingInspectionError("The tracking URL must use a public internet host.", "UNSAFE_URL", false);
  }
  url.hash = "";
  return url;
}

export async function inspectPublicTrackingUrl(value: string | URL, fetcher: typeof fetch = fetch): Promise<PublicTrackingInspection> {
  const requestedUrl = validatePublicTrackingUrl(value);
  const requestedPlatform = detectPlatform(requestedUrl);
  let currentUrl = requestedUrl;
  let redirects = 0;
  const visited = new Set<string>();
  const cookies = new DomainCookieJar();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    while (true) {
      const visitKey = `${currentUrl.toString()}|${cookies.header(currentUrl)}`;
      if (visited.has(visitKey)) throw new TrackingInspectionError("The tracking page entered a redirect loop.", "HTTP_ERROR", true);
      visited.add(visitKey);
      let response: Response;
      try {
        response = await fetcher(currentUrl, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            accept: "text/html,application/xhtml+xml;q=0.9",
            "accept-language": "en-GB,en;q=0.9",
            "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36",
            ...(cookies.header(currentUrl) ? { cookie: cookies.header(currentUrl) } : {}),
          },
        });
      } catch (error) {
        if (controller.signal.aborted) throw new TrackingInspectionError("The tracking page timed out.", "TIMEOUT", true);
        throw new TrackingInspectionError(error instanceof Error ? error.message : "The tracking page could not be reached.", "NETWORK_ERROR", true);
      }

      cookies.collect(currentUrl, response.headers);

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) throw new TrackingInspectionError("The tracking page returned an incomplete redirect.", "HTTP_ERROR", true, response.status);
        if (redirects >= MAX_REDIRECTS) throw new TrackingInspectionError("The tracking page redirected too many times.", "HTTP_ERROR", true, response.status);
        currentUrl = validatePublicTrackingUrl(new URL(location, currentUrl));
        redirects += 1;
        continue;
      }

      if (response.status === 401 || response.status === 403) {
        throw new TrackingInspectionError("The platform requires an authenticated session.", "AUTH_REQUIRED", false, response.status);
      }
      if (response.status === 429) {
        throw new TrackingInspectionError("The platform asked the tracker to slow down.", "RATE_LIMITED", true, response.status);
      }
      if (!response.ok) {
        throw new TrackingInspectionError(`The tracking page returned HTTP ${response.status}.`, "HTTP_ERROR", response.status >= 500, response.status);
      }

      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
        throw new TrackingInspectionError("The tracking URL did not return an HTML page.", "UNSUPPORTED_CONTENT", false, response.status);
      }
      const html = await readLimitedText(response, MAX_RESPONSE_BYTES);
      const finalUrl = validatePublicTrackingUrl(currentUrl);
      const detectedFinalPlatform = detectPlatform(finalUrl, html.slice(0, 200_000));
      const platform = requestedPlatform.key === "snapp" || requestedPlatform.key === "scholarone"
        ? requestedPlatform
        : detectedFinalPlatform;
      const pageTitle = extractTagText(html, "title");
      const description = extractMeta(html, ["description", "og:description"]);
      const canonical = extractCanonical(html, finalUrl);
      const rawStatus = extractPublicStatus(html);
      const statusDate = extractPublicStatusDate(html);
      const normalization = rawStatus ? normalizePublicStatus(rawStatus) : null;
      const loginRequired = looksLikeLoginPage(finalUrl, html, pageTitle);
      return {
        requestedUrl: requestedUrl.toString(),
        finalUrl: finalUrl.toString(),
        httpStatus: response.status,
        contentType,
        pageTitle,
        description,
        canonicalUrl: canonical,
        platform,
        rawStatus,
        normalizedStatus: normalization?.normalizedStatus ?? null,
        statusConfidence: normalization?.confidence ?? null,
        statusRuleId: normalization?.ruleId ?? null,
        statusDate: statusDate?.date ?? null,
        statusDateSource: statusDate?.source ?? null,
        loginRequired,
        bytesRead: new TextEncoder().encode(html).byteLength,
        redirectCount: redirects,
        observedAt: new Date().toISOString(),
      };
    }
  } finally {
    clearTimeout(timeout);
  }
}

type StoredCookie = { name: string; value: string; domain: string };

class DomainCookieJar {
  private readonly values = new Map<string, StoredCookie>();

  collect(responseUrl: URL, headers: Headers): void {
    const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    const rawValues = getSetCookie ? getSetCookie.call(headers) : splitSetCookie(headers.get("set-cookie"));
    for (const rawValue of rawValues) {
      const segments = rawValue.split(";").map((part) => part.trim());
      const separator = segments[0]?.indexOf("=") ?? -1;
      if (separator <= 0) continue;
      const name = segments[0].slice(0, separator).trim();
      const value = segments[0].slice(separator + 1).trim();
      const domainAttribute = segments.find((segment) => /^domain=/i.test(segment))?.slice(7).replace(/^\./, "").toLowerCase();
      const domain = domainAttribute || responseUrl.hostname.toLowerCase();
      if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) || !hostnameMatchesDomain(responseUrl.hostname, domain)) continue;
      const key = `${domain}\n${name}`;
      if (!value || segments.some((segment) => /^max-age=0$/i.test(segment))) this.values.delete(key);
      else this.values.set(key, { name, value, domain });
    }
  }

  header(url: URL): string {
    return [...this.values.values()]
      .filter((cookie) => hostnameMatchesDomain(url.hostname, cookie.domain))
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; ");
  }
}

function hostnameMatchesDomain(hostname: string, domain: string): boolean {
  const normalizedHostname = hostname.toLowerCase();
  const normalizedDomain = domain.toLowerCase();
  return normalizedHostname === normalizedDomain || normalizedHostname.endsWith(`.${normalizedDomain}`);
}

function splitSetCookie(value: string | null): string[] {
  return value ? value.split(/,(?=\s*[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/) : [];
}

function isBlockedHostname(hostname: string): boolean {
  return hostname === "localhost"
    || hostname.endsWith(".localhost")
    || hostname.endsWith(".local")
    || hostname.endsWith(".internal")
    || hostname.endsWith(".home.arpa")
    || hostname === "metadata.google.internal"
    || hostname === "instance-data.ec2.internal";
}

function isPrivateIp(hostname: string): boolean {
  const ipv4 = parseIpv4(hostname);
  if (ipv4) {
    const [a, b] = ipv4;
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 0)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19));
  }
  const ipv6 = hostname.toLowerCase();
  if (!ipv6.includes(":")) return false;
  return ipv6 === "::" || ipv6 === "::1" || ipv6.startsWith("fc") || ipv6.startsWith("fd")
    || /^fe[89ab]/.test(ipv6) || ipv6.startsWith("ff")
    || (ipv6.startsWith("::ffff:") && isPrivateIp(ipv6.slice(7)));
}

function parseIpv4(hostname: string): number[] | null {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return null;
  const parts = hostname.split(".").map(Number);
  return parts.every((part) => part >= 0 && part <= 255) ? parts : null;
}

async function readLimitedText(response: Response, maximumBytes: number): Promise<string> {
  const announced = Number(response.headers.get("content-length") ?? 0);
  if (announced > maximumBytes) throw new TrackingInspectionError("The tracking page is too large to inspect safely.", "RESPONSE_TOO_LARGE", false, response.status);
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maximumBytes) {
      await reader.cancel();
      throw new TrackingInspectionError("The tracking page is too large to inspect safely.", "RESPONSE_TOO_LARGE", false, response.status);
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

function extractTagText(html: string, tagName: string): string | null {
  const match = html.match(new RegExp(`<${tagName}[^>]*>([\\s\\S]{0,1000}?)<\\/${tagName}>`, "i"));
  return match ? cleanText(match[1], 300) : null;
}

function extractMeta(html: string, names: string[]): string | null {
  for (const tag of html.match(/<meta\b[^>]{0,2000}>/gi) ?? []) {
    const name = attribute(tag, "name") ?? attribute(tag, "property");
    if (name && names.some((candidate) => candidate.toLowerCase() === name.toLowerCase())) {
      const content = attribute(tag, "content");
      if (content) return cleanText(content, 500);
    }
  }
  return null;
}

function extractPublicStatus(html: string): string | null {
  const meta = extractMeta(html, ["citation_status", "dc.status", "submission_status", "manuscript_status"]);
  if (meta) return meta;
  const dataStatus = html.match(/\bdata-(?:manuscript-|submission-)?status\s*=\s*["']([^"']{1,200})["']/i)?.[1];
  if (dataStatus) return cleanText(dataStatus, 200);
  const structuredStatus = html.match(/["'](?:currentStatus|manuscriptStatus|submissionStatus|workflowStatus)["']\s*:\s*["']([^"']{1,200})["']/i)?.[1];
  if (structuredStatus) return cleanText(structuredStatus, 200);
  return extractLabelledValue(html, /^(?:current\s+)?(?:manuscript\s+|submission\s+)?status$/i, 200);
}

type StatusDateSource = NonNullable<PublicTrackingInspection["statusDateSource"]>;

function extractPublicStatusDate(html: string): { date: string; source: StatusDateSource } | null {
  const meta = extractMeta(html, [
    "citation_status_date",
    "dc.status_date",
    "submission_status_date",
    "manuscript_status_date",
    "status_date",
    "status_changed_date",
    "date_status_updated",
  ]);
  const metaDate = normalizePublisherDate(meta);
  if (metaDate) return { date: metaDate, source: "META" };

  const dataValue = html.match(/\bdata-(?:current-|manuscript-|submission-)?status-(?:date|changed|updated)(?:-at)?\s*=\s*["']([^"']{1,100})["']/i)?.[1];
  const dataDate = normalizePublisherDate(dataValue);
  if (dataDate) return { date: dataDate, source: "DATA_ATTRIBUTE" };

  const structuredValue = html.match(/["'](?:currentStatusDate|statusDate|statusChangedAt|statusChangedDate|lastStatusUpdate(?:dAt)?)["']\s*:\s*["']([^"']{1,100})["']/i)?.[1];
  const structuredDate = normalizePublisherDate(structuredValue);
  if (structuredDate) return { date: structuredDate, source: "STRUCTURED_DATA" };

  const labelledValue = extractLabelledValue(
    html,
    /^(?:current\s+)?status\s+(?:date|changed|updated)(?:\s+(?:at|on))?$|^date\s+status\s+(?:changed|updated)$/i,
    100,
  );
  const labelledDate = normalizePublisherDate(labelledValue);
  return labelledDate ? { date: labelledDate, source: "LABELLED_FIELD" } : null;
}

function extractLabelledValue(html: string, labelPattern: RegExp, maximumLength: number): string | null {
  const containers = html.match(/<(?:tr|li|section|article|div)\b[^>]*>[\s\S]{0,1500}?<\/(?:tr|li|section|article|div)>/gi) ?? [];
  for (const container of containers) {
    const cells = Array.from(container.matchAll(/<(?:th|td|dt|dd|label|span|div)\b[^>]*>([\s\S]{0,500}?)<\/(?:th|td|dt|dd|label|span|div)>/gi))
      .map((match) => cleanText(match[1], maximumLength));
    const labelIndex = cells.findIndex((value) => labelPattern.test(value.replace(/\s*[:：]\s*$/, "")));
    const candidate = labelIndex >= 0 ? cells.slice(labelIndex + 1).find((value) => value && !labelPattern.test(value)) : undefined;
    if (candidate) return candidate;
  }
  return null;
}

function normalizePublisherDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = cleanText(value, 100).replace(/^(?:on|as\s+of)\s+/i, "").trim();
  const iso = cleaned.match(/\b(20\d{2}|19\d{2})-(0[1-9]|1[0-2])-([012]\d|3[01])\b/);
  if (iso) return validCalendarDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const months: Record<string, number> = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
    may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
    september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  };
  const dayFirst = cleaned.match(/\b([0-3]?\d)(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\s*,?\s*(20\d{2}|19\d{2})\b/i);
  if (dayFirst) return validCalendarDate(Number(dayFirst[3]), months[dayFirst[2].toLowerCase()], Number(dayFirst[1]));
  const monthFirst = cleaned.match(/\b([A-Za-z]{3,9})\s+([0-3]?\d)(?:st|nd|rd|th)?\s*,?\s*(20\d{2}|19\d{2})\b/i);
  if (monthFirst) return validCalendarDate(Number(monthFirst[3]), months[monthFirst[1].toLowerCase()], Number(monthFirst[2]));
  return null;
}

function validCalendarDate(year: number, month: number | undefined, day: number): string | null {
  if (!month || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function extractCanonical(html: string, baseUrl: URL): string | null {
  for (const tag of html.match(/<link\b[^>]{0,2000}>/gi) ?? []) {
    if ((attribute(tag, "rel") ?? "").toLowerCase() !== "canonical") continue;
    const href = attribute(tag, "href");
    if (!href) return null;
    try { return validatePublicTrackingUrl(new URL(href, baseUrl)).toString(); }
    catch { return null; }
  }
  return null;
}

function looksLikeLoginPage(url: URL, html: string, title: string | null): boolean {
  const path = `${url.pathname}${url.search}`;
  return /\b(login|logon|sign-?in|authenticate)\b/i.test(path)
    || /\b(log\s*in|sign\s+in|authentication\s+required)\b/i.test(title ?? "")
    || (/<input\b[^>]*type=["']password["']/i.test(html) && /<form\b/i.test(html));
}

function attribute(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:["']([^"']*)["']|([^\\s>]+))`, "i"));
  return match ? decodeEntities(match[1] ?? match[2] ?? "") : null;
}

function cleanText(value: string, maximumLength: number): string {
  return decodeEntities(value.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, maximumLength);
}

function decodeEntities(value: string): string {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)));
}
