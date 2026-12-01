import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildSync } from "esbuild";
import { createRequire } from "node:module";
import { runtimeSchemaStatements } from "../../lib/server/runtime-schema";
import { AccountRepository } from "../main/account-repository";
import { isAllowedCredentialFormAction, isAllowedCredentialUrl, isAllowedPlatformUrl } from "../main/credential-origin";
import { assertSupportedDesktopSchemaVersion, ensureDesktopSchema } from "../main/desktop-schema";
import { LocalD1Database } from "../main/local-database";
import { isTrustedRendererUrl } from "../main/renderer-origin";

function loadBundledStore(tempDir: string) {
  const outfile = path.join(tempDir, "store.cjs");
  buildSync({
    stdin: {
      contents: `export * from "./lib/server/store"; export { env } from "cloudflare:workers";`,
      resolveDir: process.cwd(),
      loader: "ts",
    },
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    alias: { "cloudflare:workers": path.resolve("desktop/cloudflare-workers-shim.ts") },
  });
  return createRequire(import.meta.url)(outfile) as typeof import("../../lib/server/store") & { env: Record<string, unknown> };
}

test("credential autofill strictly enforces platform origin, journal scope, and form action", () => {
  const scholarOne = {
    platformKey: "scholarone" as const,
    loginUrl: "https://mc.manuscriptcentral.com/demo_a",
    dashboardUrl: "https://mc.manuscriptcentral.com/demo_a",
  };
  assert.equal(isAllowedCredentialUrl(scholarOne, "https://mc.manuscriptcentral.com/demo_a/login"), true);
  assert.equal(isAllowedCredentialUrl(scholarOne, "https://mc.manuscriptcentral.com/demo_b/login"), false);
  assert.equal(isAllowedCredentialUrl(scholarOne, "http://mc.manuscriptcentral.com/demo_a/login"), false);
  assert.equal(isAllowedCredentialUrl(scholarOne, "https://evil.example/demo_a/login"), false);
  assert.equal(isAllowedCredentialUrl(scholarOne, "https://user:pass@mc.manuscriptcentral.com/demo_a"), false);
  assert.equal(isAllowedCredentialFormAction(scholarOne, "https://mc.manuscriptcentral.com/demo_a", "/demo_a/submit"), true);
  assert.equal(isAllowedCredentialFormAction(scholarOne, "https://mc.manuscriptcentral.com/demo_a", "https://evil.example/steal"), false);
  assert.equal(isAllowedCredentialFormAction(scholarOne, "https://mc.manuscriptcentral.com/demo_a", "https://mc.manuscriptcentral.com/demo_b/login"), false);
  assert.equal(isAllowedCredentialFormAction(scholarOne, "https://mc.manuscriptcentral.com/demo_a", "javascript:alert(1)"), false);

  const editorialManager = {
    platformKey: "editorial-manager" as const,
    loginUrl: "https://www.editorialmanager.com/demoem/default2.aspx",
    dashboardUrl: "https://www.editorialmanager.com/demoem/default2.aspx",
  };
  assert.equal(isAllowedCredentialUrl(editorialManager, "https://www.editorialmanager.com/demoem/login.asp"), true);
  assert.equal(isAllowedCredentialUrl(editorialManager, "https://www.editorialmanager.com/otherem/login.asp"), false);
  assert.equal(isAllowedCredentialFormAction(editorialManager, "https://www.editorialmanager.com/demoem/login.asp", "LoginAction.ashx"), true);
  assert.equal(isAllowedCredentialFormAction(editorialManager, "https://www.editorialmanager.com/demoem/login.asp", "https://phish.example/LoginAction.ashx"), false);

  const snapp = {
    platformKey: "snapp" as const,
    loginUrl: "https://submission.springernature.com/",
    dashboardUrl: "https://submission.springernature.com/",
  };
  assert.equal(isAllowedCredentialUrl(snapp, "https://idp.springernature.com/login"), true);
  assert.equal(isAllowedCredentialUrl(snapp, "https://idp-personal-authenticator.springernature.com/gateway"), true);
  assert.equal(isAllowedCredentialUrl(snapp, "https://accounts.evil.example/login"), false);

  // Misconfigured third-party HTTPS account URLs must never become trusted
  // credential-fill targets for ScholarOne or Editorial Manager.
  const misconfiguredScholarOne = {
    platformKey: "scholarone" as const,
    loginUrl: "https://evil.example/demo_a",
    dashboardUrl: "https://evil.example/demo_a",
  };
  assert.equal(isAllowedCredentialUrl(misconfiguredScholarOne, "https://evil.example/demo_a/login"), false);
  assert.equal(isAllowedCredentialFormAction(misconfiguredScholarOne, "https://evil.example/demo_a/login", "/demo_a/submit"), false);

  const misconfiguredEditorialManager = {
    platformKey: "editorial-manager" as const,
    loginUrl: "https://phish.example/demoem/default2.aspx",
    dashboardUrl: "https://phish.example/demoem/default2.aspx",
  };
  assert.equal(isAllowedCredentialUrl(misconfiguredEditorialManager, "https://phish.example/demoem/login.asp"), false);
  assert.equal(isAllowedCredentialFormAction(misconfiguredEditorialManager, "https://phish.example/demoem/login.asp", "LoginAction.ashx"), false);

  // Account URL validation must reject third-party HTTPS hosts for every named platform.
  assert.equal(isAllowedPlatformUrl("scholarone", "https://mc.manuscriptcentral.com/demo_a"), true);
  assert.equal(isAllowedPlatformUrl("scholarone", "https://evil.example/demo_a"), false);
  assert.equal(isAllowedPlatformUrl("editorial-manager", "https://www.editorialmanager.com/demoem/default2.aspx"), true);
  assert.equal(isAllowedPlatformUrl("editorial-manager", "https://phish.example/demoem/default2.aspx"), false);
  assert.equal(isAllowedPlatformUrl("snapp", "https://submission.springernature.com/"), true);
  assert.equal(isAllowedPlatformUrl("snapp", "https://evil.example/"), false);
  assert.equal(isAllowedPlatformUrl("taylor-francis", "https://rp.tandfonline.com/dashboard/"), true);
  assert.equal(isAllowedPlatformUrl("taylor-francis", "https://evil.example/dashboard/"), false);
  assert.equal(isAllowedPlatformUrl("mdpi", "https://susy.mdpi.com/"), true);
  assert.equal(isAllowedPlatformUrl("mdpi", "https://evil.example/"), false);
  assert.equal(isAllowedPlatformUrl("research-square", "https://www.researchsquare.com/home"), true);
  assert.equal(isAllowedPlatformUrl("research-square", "https://evil.example/home"), false);
  assert.equal(isAllowedPlatformUrl("ssrn", "https://hq.ssrn.com/submissions/MyPapers.cfm"), true);
  assert.equal(isAllowedPlatformUrl("ssrn", "https://evil.example/MyPapers.cfm"), false);
});

test("renderer IPC origin validation accepts custom submission-manager://app URLs and rejects spoofed hosts or credentials", () => {
  // Confirm WHATWG URL produces an opaque "null" origin for custom schemes,
  // ensuring the validator checks protocol, host, and absence of credentials.
  assert.equal(new URL("submission-manager://app/index.html").origin, "null");
  assert.equal(isTrustedRendererUrl("submission-manager://app/index.html"), true);
  assert.equal(isTrustedRendererUrl("submission-manager://app/user-guide.html"), true);
  assert.equal(isTrustedRendererUrl("submission-manager://app/"), true);
  assert.equal(isTrustedRendererUrl("submission-manager://evil/index.html"), false);
  assert.equal(isTrustedRendererUrl("submission-manager://app:8080/index.html"), false);
  assert.equal(isTrustedRendererUrl("submission-manager://user:pass@app/index.html"), false);
  assert.equal(isTrustedRendererUrl("submission-manager://app@evil/index.html"), false);
  assert.equal(isTrustedRendererUrl("https://app/index.html"), false);
  assert.equal(isTrustedRendererUrl("file:///index.html"), false);
  assert.equal(isTrustedRendererUrl("about:blank"), false);
  assert.equal(isTrustedRendererUrl(""), false);
});

test("Taylor & Francis deleted-upload cleanup never deletes manual submissions or history and only softly archives empty auto-imported traces", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "iso-migration-test-"));
  const database = new LocalD1Database(path.join(tempDir, "test.sqlite"));
  try {
    const store = loadBundledStore(tempDir);
    store.env.DB = database;

    for (const statement of runtimeSchemaStatements) await database.prepare(statement).run();
    database.raw.exec(`
      INSERT INTO users (id, host_user_id, email, display_name) VALUES ('owner', 'local', 'local@example.test', 'Researcher');
      INSERT INTO submission_platforms (id, key, name) VALUES ('tf', 'taylor-francis', 'Taylor & Francis');
      INSERT INTO journals (id, owner_user_id, name, submission_platform_id) VALUES ('j1', 'owner', 'Journal of Demonstration Studies', 'tf');

      -- 1) Manual submission with Deleted status + manual history + deadline + correspondence (MUST survive untouched!)
      INSERT INTO manuscripts (id, owner_user_id, internal_reference, title, current_status) VALUES ('m-manual', 'owner', 'M-1', 'Manual Paper', 'WITHDRAWN');
      INSERT INTO submissions (id, owner_user_id, manuscript_id, journal_id, submission_platform_id, current_raw_status, current_normalized_status, archived)
        VALUES ('s-manual', 'owner', 'm-manual', 'j1', 'tf', 'Deleted', 'WITHDRAWN', 0);
      INSERT INTO status_events (id, submission_id, raw_status, normalized_status, source, confidence, detected_automatically)
        VALUES ('e-manual', 's-manual', 'Deleted', 'WITHDRAWN', 'MANUAL', 'MANUAL', 0);
      INSERT INTO deadlines (id, submission_id, due_at) VALUES ('d-manual', 's-manual', 1800000000);
      INSERT INTO editorial_messages (id, submission_id, type, original_content) VALUES ('msg-manual', 's-manual', 'NOTE', 'Keep this correspondence');

      -- 2) Empty auto-imported abandoned trace (should be softly archived = 1, NOT hard-deleted!)
      INSERT INTO manuscripts (id, owner_user_id, internal_reference, title, current_status) VALUES ('m-auto', 'owner', 'A-1', 'Abandoned Upload', 'DRAFT');
      INSERT INTO submissions (id, owner_user_id, manuscript_id, journal_id, submission_platform_id, current_raw_status, current_normalized_status, archived)
        VALUES ('s-auto', 'owner', 'm-auto', 'j1', 'tf', 'Deleted', 'DRAFT', 0);
      INSERT INTO status_events (id, submission_id, raw_status, normalized_status, source, confidence, detected_automatically)
        VALUES ('e-auto', 's-auto', 'Deleted', 'DRAFT', 'BROWSER_SCAN', 'HIGH', 1);
    `);

    await store.ensureRuntimeSchema();

    // Manual submission, paper, status event, deadline, and correspondence are 100% preserved & unarchived
    const manualSub = database.raw.prepare("SELECT id, archived FROM submissions WHERE id = 's-manual'").get() as { id: string; archived: number } | undefined;
    assert.deepEqual(manualSub, { id: "s-manual", archived: 0 });
    assert.equal((database.raw.prepare("SELECT COUNT(*) AS n FROM manuscripts WHERE id = 'm-manual'").get() as { n: number }).n, 1);
    assert.equal((database.raw.prepare("SELECT COUNT(*) AS n FROM status_events WHERE submission_id = 's-manual'").get() as { n: number }).n, 1);
    assert.equal((database.raw.prepare("SELECT COUNT(*) AS n FROM deadlines WHERE submission_id = 's-manual'").get() as { n: number }).n, 1);
    assert.equal((database.raw.prepare("SELECT COUNT(*) AS n FROM editorial_messages WHERE submission_id = 's-manual'").get() as { n: number }).n, 1);

    // Auto-imported trace is softly archived (recoverable), NEVER hard-deleted
    const autoSub = database.raw.prepare("SELECT id, archived FROM submissions WHERE id = 's-auto'").get() as { id: string; archived: number } | undefined;
    assert.deepEqual(autoSub, { id: "s-auto", archived: 1 });
    assert.equal((database.raw.prepare("SELECT COUNT(*) AS n FROM manuscripts WHERE id = 'm-auto'").get() as { n: number }).n, 1);
    assert.equal((database.raw.prepare("SELECT COUNT(*) AS n FROM app_data_migrations WHERE id = 'taylor_francis_deleted_upload_trace_cleanup_v1'").get() as { n: number }).n, 1);
  } finally {
    database.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("concurrent upsertStatusObservation calls on the same submission serialize cleanly without creating duplicate rows", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "iso-concurrency-test-"));
  const database = new LocalD1Database(path.join(tempDir, "test.sqlite"));
  try {
    const store = loadBundledStore(tempDir);
    for (const statement of runtimeSchemaStatements) await database.prepare(statement).run();
    database.raw.exec("ALTER TABLE status_events ADD COLUMN manually_edited INTEGER NOT NULL DEFAULT 0");
    database.raw.exec("ALTER TABLE status_events ADD COLUMN import_fingerprint TEXT");
    database.raw.exec(`
      INSERT INTO users (id, host_user_id, email, display_name) VALUES ('owner', 'local', 'local@example.test', 'Researcher');
      INSERT INTO journals (id, owner_user_id, name) VALUES ('j1', 'owner', 'Journal');
      INSERT INTO manuscripts (id, owner_user_id, internal_reference, title) VALUES ('m1', 'owner', 'P1', 'Paper');
      INSERT INTO submissions (id, owner_user_id, manuscript_id, journal_id) VALUES ('s1', 'owner', 'm1', 'j1');
    `);

    const observation = {
      submissionId: "s1",
      rawStatus: "Under Review",
      normalizedStatus: "UNDER_REVIEW",
      source: "BROWSER_SCAN",
      confidence: "HIGH",
      statusAt: 1791504000,
      detectedAt: 1791590400,
      fallbackOccurredAt: 1791504000,
      detectedAutomatically: true,
      dateEvidence: "JOURNAL" as const,
    };

    const [first, second] = await Promise.all([
      store.upsertStatusObservation(database as unknown as D1Database, observation),
      store.upsertStatusObservation(database as unknown as D1Database, observation),
    ]);

    assert.equal(first.id, second.id);
    assert.equal(Number(first.created) + Number(second.created), 1);
    assert.equal((database.raw.prepare("SELECT COUNT(*) AS n FROM status_events WHERE submission_id = 's1'").get() as { n: number }).n, 1);
  } finally {
    database.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("strict calendar date parsing rejects impossible rollover dates while preserving valid leap days", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "iso-date-test-"));
  try {
    const store = loadBundledStore(tempDir);
    assert.equal(store.parseStrictCalendarDate("2026-02-30"), null);
    assert.equal(store.parseStrictCalendarDate("2026-02-29"), null);
    assert.equal(store.parseStrictCalendarDate("2026-04-31"), null);
    assert.equal(store.parseStrictCalendarDate("not-a-date"), null);
    assert.equal(store.parseStrictCalendarDate("2028-02-29", "noon"), Date.parse("2028-02-29T12:00:00.000Z") / 1000);
    assert.equal(store.parseStrictCalendarDate("2026-10-18", "end"), Date.parse("2026-10-18T23:59:59.000Z") / 1000);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("desktop schema version check rejects newer databases before any migration writes occur", () => {
  const database = new LocalD1Database(":memory:");
  try {
    database.raw.pragma("user_version = 99");
    assert.throws(() => assertSupportedDesktopSchemaVersion(database), /newer version.*schema 99/i);
    // Zero tables should have been created by the rejected startup check.
    const tables = database.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
    assert.equal(tables.length, 0);
  } finally {
    database.close();
  }
});

test("finishLog continuously caps per-account sync logs at 40 entries during long-running sessions", async () => {
  const database = new LocalD1Database(":memory:");
  try {
    for (const statement of runtimeSchemaStatements) await database.prepare(statement).run();
    ensureDesktopSchema(database);
    await database.prepare("INSERT INTO users (id, host_user_id, email, display_name) VALUES (?, ?, ?, ?)")
      .bind("owner", "local", "local@example.test", "Researcher").run();
    const repo = new AccountRepository(database, "owner");
    const acc = repo.createAccount({
      platformKey: "scholarone",
      label: "Demo Open Quarterly",
      loginUrl: "https://mc.manuscriptcentral.com/demo_open",
    });
    for (let i = 0; i < 48; i += 1) {
      const logId = repo.startLog(acc.id, "scholarone");
      repo.finishLog(logId, { outcome: "SUCCESS", authState: "CONNECTED", stage: "COMPLETE" });
    }
    const total = (database.raw.prepare("SELECT COUNT(*) AS n FROM sync_logs WHERE platform_account_id = ?").get(acc.id) as { n: number }).n;
    assert.equal(total, 40);
  } finally {
    database.close();
  }
});

test("ConnectorManager rejects third-party HTTPS login and dashboard URLs on connectAccount and updateAccount", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "iso-connector-guard-"));
  const outfile = path.join(tempDir, "connector-manager.cjs");
  const electronStub = path.join(tempDir, "electron-stub.js");
  try {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(electronStub, `module.exports = { BrowserWindow: class {}, session: { fromPartition() { return {}; } }, safeStorage: { isEncryptionAvailable: () => false } };`, "utf8");
    buildSync({
      stdin: {
        contents: `export { ConnectorManager } from "./desktop/main/connector-manager";`,
        resolveDir: process.cwd(),
        loader: "ts",
      },
      outfile,
      bundle: true,
      platform: "node",
      format: "cjs",
      alias: {
        electron: electronStub,
        "cloudflare:workers": path.resolve("desktop/cloudflare-workers-shim.ts"),
      },
    });
    const { ConnectorManager } = createRequire(import.meta.url)(outfile) as typeof import("../main/connector-manager");
    const database = new LocalD1Database(":memory:");
    try {
      for (const statement of runtimeSchemaStatements) await database.prepare(statement).run();
      ensureDesktopSchema(database);
      await database.prepare("INSERT INTO users (id, host_user_id, email, display_name) VALUES (?, ?, ?, ?)")
        .bind("owner", "local", "local@example.test", "Researcher").run();
      const repo = new AccountRepository(database, "owner");
      const fakeBrowser = {
        onInteractiveSettled: () => {},
        resetCredentialAssistance: () => {},
        openInteractive: async () => {},
      } as unknown as import("../main/browser-session-manager").BrowserSessionManager;
      const manager = new ConnectorManager(repo, fakeBrowser, { id: "owner", email: "local@example.test", displayName: "Researcher", hostUserId: "local" });

      await assert.rejects(
        () => manager.connectAccount({ platformKey: "scholarone", label: "Bad S1", loginUrl: "https://evil.example/demo_a" }),
        /does not belong to the selected platform/i,
      );
      await assert.rejects(
        () => manager.connectAccount({
          platformKey: "editorial-manager",
          label: "Bad EM",
          loginUrl: "https://www.editorialmanager.com/demoem/default2.aspx",
          dashboardUrl: "https://phish.example/demoem/default2.aspx",
        }),
        /does not belong to the selected platform/i,
      );

      const valid = repo.createAccount({
        platformKey: "scholarone",
        label: "Valid S1",
        loginUrl: "https://mc.manuscriptcentral.com/demo_a",
      });
      await assert.rejects(
        () => manager.updateAccount(valid.id, {
          label: "Valid S1",
          loginUrl: "https://evil.example/demo_a",
        }),
        /does not belong to the selected platform/i,
      );
      await assert.rejects(
        () => manager.updateAccount(valid.id, {
          label: "Valid S1",
          loginUrl: "https://mc.manuscriptcentral.com/demo_a",
          dashboardUrl: "https://evil.example/demo_a",
        }),
        /does not belong to the selected platform/i,
      );
    } finally {
      database.close();
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("first-run demo seeds once on an empty desktop database, never recreates after deletion, and skips non-empty workspaces", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "iso-first-run-demo-"));
  try {
    const store = loadBundledStore(tempDir);

    // 1. Fresh empty workspace receives the 3 fictional demo papers and never recreates them after deletion.
    const freshDb = new LocalD1Database(":memory:");
    try {
      store.env.DB = freshDb;
      await store.ensureRuntimeSchema();
      const owner = await store.resolveOwner(new Request("http://localhost/desktop/owner"));
      const firstRun = await store.seedTestEditionSample(owner, freshDb as unknown as D1Database);
      assert.equal(firstRun, true);

      const dashboard = await store.getDashboard(owner);
      assert.equal(dashboard.manuscripts.length, 3);
      assert.equal(dashboard.submissions.length, 5);
      assert.equal(dashboard.summary.papers, 3);
      assert.equal(dashboard.summary.active, 2);
      assert.equal(dashboard.summary.revision, 1);
      assert.equal(dashboard.summary.accepted, 1);
      assert.equal(dashboard.history.length, 19);
      assert.equal(dashboard.notifications.length, 1);
      assert.ok(dashboard.manuscripts.every((m) => m.reference.startsWith("SAMPLE-")));

      // Second launch is a no-op.
      assert.equal(await store.seedTestEditionSample(owner, freshDb as unknown as D1Database), false);

      // Even if the user deletes all demo records, next launch must not recreate them.
      freshDb.raw.exec("DELETE FROM submissions; DELETE FROM manuscripts; DELETE FROM journals;");
      assert.equal(await store.seedTestEditionSample(owner, freshDb as unknown as D1Database), false);
      const afterDelete = await store.getDashboard(owner);
      assert.equal(afterDelete.manuscripts.length, 0);
      assert.equal(afterDelete.submissions.length, 0);
    } finally {
      freshDb.close();
    }

    // 2. Existing workspace with real user records must never receive demo data on upgrade.
    const existingDb = new LocalD1Database(":memory:");
    try {
      store.env.DB = existingDb;
      await store.ensureRuntimeSchema();
      const owner = await store.resolveOwner(new Request("http://localhost/desktop/owner"));
      existingDb.raw.prepare(
        "INSERT INTO manuscripts (id, owner_user_id, internal_reference, title, current_status) VALUES ('real_m1', ?, 'REAL-001', 'User Real Paper', 'SUBMITTED')",
      ).run(owner.id);

      const seeded = await store.seedTestEditionSample(owner, existingDb as unknown as D1Database);
      assert.equal(seeded, false);
      const papers = existingDb.raw.prepare("SELECT internal_reference FROM manuscripts WHERE owner_user_id = ?").all(owner.id) as Array<{ internal_reference: string }>;
      assert.deepEqual(papers.map((p) => p.internal_reference), ["REAL-001"]);
    } finally {
      existingDb.close();
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
