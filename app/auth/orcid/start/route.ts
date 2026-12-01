import { createOAuthCookie, orcidConfiguration } from "../../../../lib/server/orcid";

export async function GET(request: Request) {
  try {
    const configuration = orcidConfiguration(request);
    const flow = await createOAuthCookie(configuration.sessionSecret);
    const authorization = new URL("/oauth/authorize", configuration.origin);
    authorization.searchParams.set("client_id", configuration.clientId);
    authorization.searchParams.set("response_type", "code");
    authorization.searchParams.set("scope", "/authenticate");
    authorization.searchParams.set("redirect_uri", configuration.redirectUri);
    authorization.searchParams.set("state", flow.state);
    const response = Response.redirect(authorization, 302);
    response.headers.append("set-cookie", `ast_orcid_oauth=${flow.value}; Path=/auth/orcid; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
    response.headers.set("cache-control", "no-store");
    return response;
  } catch (error) {
    const home = new URL("/", request.url);
    home.searchParams.set("orcid", "setup-required");
    home.searchParams.set("reason", error instanceof Error ? error.message.slice(0, 160) : "ORCID setup is incomplete.");
    return Response.redirect(home, 302);
  }
}
