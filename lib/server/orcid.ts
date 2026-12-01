import { env } from "cloudflare:workers";

type OAuthCookie = { state: string; nonce: string; issuedAt: number };

function setting(key: string): string | undefined {
  return (env as unknown as Record<string, string | undefined>)[key] ?? process.env[key];
}

export function orcidConfiguration(request: Request) {
  const clientId = setting("ORCID_CLIENT_ID");
  const clientSecret = setting("ORCID_CLIENT_SECRET");
  const sessionSecret = setting("SESSION_SECRET");
  const tokenKey = setting("ORCID_TOKEN_KEY");
  const sandbox = setting("ORCID_ENVIRONMENT") === "sandbox";
  const redirectUri = setting("ORCID_REDIRECT_URI") ?? new URL("/auth/orcid/callback", request.url).toString();
  if (!clientId || !clientSecret || !sessionSecret || !tokenKey) {
    throw new Error("ORCID is not configured. Add the registered client and encryption secrets first.");
  }
  return {
    clientId, clientSecret, sessionSecret, tokenKey, redirectUri,
    origin: sandbox ? "https://sandbox.orcid.org" : "https://orcid.org",
  };
}

export async function createOAuthCookie(secret: string): Promise<{ value: string; state: string; nonce: string }> {
  const payload: OAuthCookie = { state: crypto.randomUUID(), nonce: crypto.randomUUID(), issuedAt: Date.now() };
  const encoded = base64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await sign(encoded, secret);
  return { value: `${encoded}.${signature}`, state: payload.state, nonce: payload.nonce };
}

export async function readOAuthCookie(value: string | undefined, secret: string): Promise<OAuthCookie | null> {
  if (!value) return null;
  const [payload, signature] = value.split(".");
  if (!payload || !signature || !(await constantTimeEqual(signature, await sign(payload, secret)))) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload))) as OAuthCookie;
    if (Date.now() - parsed.issuedAt > 10 * 60_000) return null;
    return parsed;
  } catch { return null; }
}

export async function encryptToken(value: string, base64Key: string): Promise<string> {
  const keyBytes = Uint8Array.from(atob(base64Key), (char) => char.charCodeAt(0));
  if (keyBytes.length !== 32) throw new Error("ORCID_TOKEN_KEY must be a base64-encoded 32-byte key.");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  return `v1.${base64Url(iv)}.${base64Url(new Uint8Array(encrypted))}`;
}

export function cookieValue(request: Request, name: string): string | undefined {
  const cookie = request.headers.get("cookie") ?? "";
  return cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

async function sign(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return base64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value))));
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let index = 0; index < aBytes.length; index++) diff |= aBytes[index] ^ bBytes[index];
  return diff === 0;
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}
function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(normalized), (char) => char.charCodeAt(0));
}
