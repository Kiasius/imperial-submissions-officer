/**
 * Verify that a renderer URL belongs to this application's trusted
 * `submission-manager://app` protocol.
 *
 * WHATWG URL treats custom non-special schemes as opaque origins, so
 * `new URL("submission-manager://app/index.html").origin` evaluates to the
 * string `"null"`. Check the parsed protocol, host (which includes any port),
 * and absence of embedded credentials instead.
 */
export function isTrustedRendererUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return parsed.protocol === "submission-manager:"
    && parsed.host === "app"
    && !parsed.username
    && !parsed.password;
}
