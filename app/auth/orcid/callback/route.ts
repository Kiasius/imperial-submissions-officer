import { env } from "cloudflare:workers";
import { ensureRuntimeSchema, resolveOwner } from "../../../../lib/server/store";
import { cookieValue, encryptToken, orcidConfiguration, readOAuthCookie } from "../../../../lib/server/orcid";

type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; name?: string; orcid?: string; error?: string; error_description?: string };

export async function GET(request: Request) {
  const home = new URL("/", request.url);
  try {
    const url = new URL(request.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const configuration = orcidConfiguration(request);
    const flow = await readOAuthCookie(cookieValue(request, "ast_orcid_oauth"), configuration.sessionSecret);
    if (!code || !state || !flow || state !== flow.state) throw new Error("ORCID sign-in state was invalid or expired.");

    const tokenResponse = await fetch(new URL("/oauth/token", configuration.origin), {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: configuration.clientId,
        client_secret: configuration.clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: configuration.redirectUri,
      }),
    });
    const token = (await tokenResponse.json()) as TokenResponse;
    if (!tokenResponse.ok || !token.access_token || !token.orcid) throw new Error(token.error_description ?? token.error ?? "ORCID token exchange failed.");

    await ensureRuntimeSchema();
    const owner = await resolveOwner(request);
    const database = (env as unknown as { DB: D1Database }).DB;
    const accessCiphertext = await encryptToken(token.access_token, configuration.tokenKey);
    const refreshCiphertext = token.refresh_token ? await encryptToken(token.refresh_token, configuration.tokenKey) : null;
    await database.batch([
      database.prepare(`INSERT INTO orcid_profiles (id, user_id, orcid, display_name, scope, access_token_ciphertext, refresh_token_ciphertext, token_expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET orcid = excluded.orcid, display_name = excluded.display_name, scope = excluded.scope,
        access_token_ciphertext = excluded.access_token_ciphertext, refresh_token_ciphertext = excluded.refresh_token_ciphertext,
        token_expires_at = excluded.token_expires_at, updated_at = unixepoch()`)
        .bind(`orcid_${crypto.randomUUID()}`, owner.id, token.orcid, token.name ?? null, token.scope ?? "/authenticate", accessCiphertext, refreshCiphertext, token.expires_in ? Math.floor(Date.now() / 1000) + token.expires_in : null),
      database.prepare(`INSERT INTO audit_events (id, owner_user_id, category, action, entity_type, entity_id, outcome, metadata_json)
        VALUES (?, ?, 'AUTHENTICATION', 'ORCID_CONNECT', 'ORCIDProfile', ?, 'SUCCESS', ?)`)
        .bind(`audit_${crypto.randomUUID()}`, owner.id, token.orcid, JSON.stringify({ provider: "orcid", scope: token.scope ?? "/authenticate" })),
    ]);
    home.searchParams.set("orcid", "connected");
  } catch (error) {
    try {
      await ensureRuntimeSchema();
      const owner = await resolveOwner(request);
      const database = (env as unknown as { DB: D1Database }).DB;
      await database.prepare(`INSERT INTO audit_events (id, owner_user_id, category, action, entity_type, outcome, metadata_json)
        VALUES (?, ?, 'AUTHENTICATION', 'ORCID_CONNECT', 'ORCIDProfile', 'FAILURE', ?)`)
        .bind(`audit_${crypto.randomUUID()}`, owner.id, JSON.stringify({ provider: "orcid" })).run();
    } catch { /* Preserve the original OAuth failure without logging secrets. */ }
    home.searchParams.set("orcid", "error");
    home.searchParams.set("reason", error instanceof Error ? error.message.slice(0, 160) : "Unknown error");
  }
  const response = Response.redirect(home, 302);
  response.headers.append("set-cookie", "ast_orcid_oauth=; Path=/auth/orcid; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
  response.headers.set("cache-control", "no-store");
  return response;
}
