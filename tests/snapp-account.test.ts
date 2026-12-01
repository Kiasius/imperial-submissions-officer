import assert from "node:assert/strict";
import test from "node:test";
import { connectSnappAccount } from "../lib/tracking/snapp-adapter";

const DIRECT = "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101";
const GATEWAY = "https://idp-personal-authenticator.springernature.com/gateway?state=test";

function html(body: string, status = 200, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });
}

test("SNAPP account authentication follows email then password and returns journal-dated history", async () => {
  const requests: Array<{ url: string; method: string; body: string }> = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = String(init?.method ?? "GET");
    const body = String(init?.body ?? "");
    requests.push({ url, method, body });
    if (requests.length === 1) return html("", 302, { location: GATEWAY, "set-cookie": "idp_session=one; Domain=.springernature.com; Path=/; Secure; HttpOnly" });
    if (requests.length === 2) return html(`<title>Springer Nature account</title><form method="post" action="/gateway?state=test">
      <input type="hidden" name="csrf-token" value="email-token"><input id="login-email" name="email" type="email">
      <button id="email-submit" type="submit">Continue</button></form>`);
    if (requests.length === 3) return html(`<title>Enter password</title><form method="post" action="/gateway?state=test">
      <input type="hidden" name="csrf-token" value="password-token"><input name="password" type="password">
      <button type="submit">Log in</button></form>`);
    if (requests.length === 4) return html("", 303, { location: DIRECT, "set-cookie": "idp_authenticated=yes; Domain=.springernature.com; Path=/; Secure; HttpOnly" });
    if (requests.length === 5) return html(`<title>Example Interdisciplinary Communications - Springer Nature</title><main>
      <p>Journal</p><p>Example Interdisciplinary Communications</p>
      <p>Submission status history</p>
      <p>Submission received</p><p>23 July 2026</p>
      <p>Submission is under technical check</p><p>23 July 2026</p>
      <p>Editor assigned</p><p>04 August 2026</p>
      <p>First reviewer(s) invited</p><p>10 August 2026</p>
      </main>`);
    throw new Error(`Unexpected request ${requests.length}: ${method} ${url}`);
  };

  const result = await connectSnappAccount(DIRECT, "researcher@example.com", "correct horse battery staple", fetcher);
  assert.equal(result.authenticated, true);
  assert.equal(result.candidate?.rawStatus, "First reviewer(s) invited");
  assert.equal(result.candidate?.statusChangedAt, "2026-08-10");
  assert.equal(result.candidate?.initialSubmittedAt, "2026-07-23");
  assert.equal(result.candidate?.statusHistory.length, 4);
  assert.equal(requests[2].method, "POST");
  assert.match(requests[2].body, /email=researcher%40example\.com/);
  assert.doesNotMatch(requests[2].body, /password=/);
  assert.equal(requests[3].method, "POST");
  assert.match(requests[3].body, /password=correct\+horse\+battery\+staple/);
  assert.doesNotMatch(requests[3].body, /email=/);
  assert.equal(result.session.emailHint, "r•••@example.com");
});

test("SNAPP only reports a loop when the same URL and cookie state repeat", async () => {
  const fetcher: typeof fetch = async () => html("", 302, { location: DIRECT });
  await assert.rejects(
    () => connectSnappAccount(DIRECT, "researcher@example.com", "password", fetcher),
    /genuine redirect loop/i,
  );
});
