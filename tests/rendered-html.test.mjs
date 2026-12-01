import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render(path = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(`http://localhost${path}`, { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the product shell with security headers", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);

  const html = await response.text();
  assert.match(html, /<title>Imperial Submissions Officer<\/title>/i);
  assert.match(html, /Preparing your submission workspace/);
  assert.doesNotMatch(html, /react-loading-skeleton|Your site is taking shape/i);
});

test("declares durable storage and complete product documentation", async () => {
  const [architecture, adapters, security, schema] = await Promise.all([
    readFile(new URL("../ARCHITECTURE.md", import.meta.url), "utf8"),
    readFile(new URL("../TRACKING_ADAPTERS.md", import.meta.url), "utf8"),
    readFile(new URL("../SECURITY.md", import.meta.url), "utf8"),
    readFile(new URL("../db/schema.ts", import.meta.url), "utf8"),
  ]);
  assert.match(architecture, /append-only/i);
  assert.match(adapters, /MANUAL ONLY/);
  assert.match(security, /does not bypass CAPTCHA/);
  for (const entity of ["users", "orcidProfiles", "manuscripts", "journals", "submissions", "statusEvents", "deadlines", "trackingRuns"]) {
    assert.match(schema, new RegExp(`export const ${entity}`));
  }
});

test("a fresh standard installation starts without bundled personal records", async () => {
  const [route, store] = await Promise.all([
    readFile(new URL("../app/api/dashboard/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/server/store.ts", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(route, /seedStarterData/);
  assert.doesNotMatch(store, /STARTER-001|Signal Filtering in Scholarly Communication|Comparative Dynamics of Peer-Review Workflows/);
});

test("a fresh desktop installation seeds only the fictional first-run demo once", async () => {
  const [main, store] = await Promise.all([
    readFile(new URL("../desktop/main/main.ts", import.meta.url), "utf8"),
    readFile(new URL("../lib/server/store.ts", import.meta.url), "utf8"),
  ]);
  assert.match(main, /await seedTestEditionSample\(owner/);
  assert.match(store, /A Fictional Study of Research Workflows/);
  assert.match(store, /FICTIONAL SAMPLE/);
  assert.match(store, /test_edition_sample_v1_/);
  assert.match(store, /existing_workspace_data/);
});

test("dashboard exposes the journal status date between status and elapsed days", async () => {
  const source = await readFile(new URL("../app/tracker-app.tsx", import.meta.url), "utf8");
  assert.match(source, /\{ key: "status", label: "Status" \}[\s\S]*\{ key: "statusDate", label: "Status date" \}[\s\S]*\{ key: "days", label: "Days in status" \}/);
  assert.match(source, /current\?\.statusDate/);
  assert.match(source, /statusDateSourceLabel/);
});

test("dashboard supports persistent sidebar and table layout controls plus one-click sync", async () => {
  const [source, styles] = await Promise.all([
    readFile(new URL("../app/tracker-app.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
  ]);
  assert.match(source, /submission-tracker-sidebar-collapsed/);
  assert.match(source, /sidebar-restore-button/);
  assert.match(source, /submission-tracker-column-order/);
  assert.match(source, /submission-tracker-column-widths/);
  assert.match(source, /draggable/);
  assert.match(source, /column-resizer/);
  assert.match(source, /"Sync now"/);
  assert.match(styles, /\.sidebar\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0 auto 0 0;/);
  assert.match(styles, /\.app-shell\s*>\s*main\s*\{\s*grid-column:\s*3;/);
});

test("status history is complete and tracking controls follow capability", async () => {
  const source = await readFile(new URL("../app/tracker-app.tsx", import.meta.url), "utf8");
  assert.match(source, /Submission status history/);
  assert.match(source, /data\.history\.map\(/);
  assert.doesNotMatch(source, /data\.history\.slice\(/);
  assert.match(source, /automaticTrackingAvailable/);
  assert.match(source, /Configure tracking/);
  assert.match(source, /Open only/);
  assert.match(source, /Open & update/);
  assert.match(source, /Research Square/);
  assert.match(source, /SSRN My Papers/);
  assert.match(source, /Taylor & Francis/);
  assert.match(source, /MDPI SuSy/);
  assert.match(source, /accountKey:c\.accountKey/);
  assert.match(source, /Save direct link without account/);
  assert.doesNotMatch(source, /<Readiness label="ORCID identity"/);
});

test("paper quartiles use active papers and detail timelines scroll newest first", async () => {
  const [source, styles] = await Promise.all([
    readFile(new URL("../app/tracker-app.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
  ]);
  assert.match(source, /quartile\.papers/);
  assert.match(source, /paperState\.active/);
  assert.match(source, /Submission status timeline · newest first/);
  assert.match(source, /right\.statusAt[\s\S]*left\.statusAt/);
  assert.match(source, /mini-timeline-list/);
  assert.match(styles, /\.mini-timeline-list\s*\{[^}]*max-height:[^}]*overflow-y:\s*auto/);
});

test("desktop layout supports portrait and 16:9 windows while publisher sessions persist", async () => {
  const [styles, main, sessions, accounts] = await Promise.all([
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
    readFile(new URL("../desktop/main/main.ts", import.meta.url), "utf8"),
    readFile(new URL("../desktop/main/browser-session-manager.ts", import.meta.url), "utf8"),
    readFile(new URL("../desktop/main/account-repository.ts", import.meta.url), "utf8"),
  ]);
  assert.match(styles, /@media \(max-width: 1440px\)[\s\S]*\.workspace-grid\s*\{\s*grid-template-columns:\s*1fr/);
  assert.match(styles, /@media \(max-width: 1180px\)[\s\S]*\.sidebar[^}]*display:\s*none/);
  assert.match(styles, /\.submission-table\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(styles, /\.app-shell\s*\{[^}]*background:\s*linear-gradient\(to right, var\(--navy\)/);
  assert.match(styles, /\.app-shell\.sidebar-collapsed\s*\{[^}]*background:\s*var\(--canvas\)/);
  assert.match(main, /minWidth:\s*640/);
  assert.match(main, /workAreaSize/);
  assert.match(sessions, /cookies\.on\("changed"/);
  assert.match(sessions, /flushStorageData\(\)/);
  assert.match(accounts, /Each journal needs its own saved cookie session/);
});
