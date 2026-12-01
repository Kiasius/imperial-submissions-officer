export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    throw new Response("Cross-origin request rejected", { status: 403 });
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") {
    throw new Response("Cross-site request rejected", { status: 403 });
  }
}

export function requiredString(value: unknown, label: string, maxLength = 500): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} is required.`);
  const normalized = value.trim();
  if (normalized.length > maxLength) throw new Error(`${label} is too long.`);
  return normalized;
}

export function requiredSecret(value: unknown, label: string, maxLength = 500): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${label} is required.`);
  if (value.length > maxLength) throw new Error(`${label} is too long.`);
  return value;
}

export function optionalString(value: unknown, maxLength = 4_000): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new Error("Invalid text value.");
  const normalized = value.trim();
  if (normalized.length > maxLength) throw new Error("Text value is too long.");
  return normalized || undefined;
}

export function safeHttpUrl(value: unknown): string | undefined {
  const text = optionalString(value, 2_048);
  if (!text) return undefined;
  let url: URL;
  try { url = new URL(text); } catch { throw new Error("Enter a valid tracking URL."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Tracking URLs must use HTTPS or HTTP.");
  url.username = "";
  url.password = "";
  return url.toString();
}

export function jsonError(error: unknown): Response {
  if (error instanceof Response) return error;
  const message = error instanceof Error ? error.message : "Unexpected request error.";
  const clientError = /required|invalid|too long|not found|missing|visible|browser scan|valid|must use|rejected|select|different publication|different scholarone|different snapp|expired|reconnect|submission history|linked submissions/i.test(message);
  return Response.json({ error: message }, { status: clientError ? 400 : 500 });
}
