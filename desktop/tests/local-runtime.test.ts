import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { buildSubmissionStatistics, buildXinruiStatistics, countableJournalAttempts, desktopAccountForSubmission, desktopPlatformCategory, desktopTrackingCapability, distinctSubmissionHistory, preferredMergeTarget, paperTableCell } from "../../app/tracker-app";
import { parseJournalRanking } from "../../lib/journal-ranking";
import type { DashboardData, DashboardSubmission } from "../../lib/server/store";
import { buildSync } from "esbuild";
import { createRequire } from "node:module";
import { runtimeSchemaStatements } from "../../lib/server/runtime-schema";
import { AccountRepository, normalizeAccountInput, platformSessionScope } from "../main/account-repository";
import { authenticationState, HUMAN_VERIFICATION_PATTERN } from "../main/connectors/authentication-state";
import { editorialManagerKnownFolderLinks } from "../main/connectors/editorial-manager-folders";
import { ensureDesktopSchema } from "../main/desktop-schema";
import { desktopEditionIdentity } from "../main/edition";
import { LocalD1Database } from "../main/local-database";
import { maintainPartitionStorage, pruneSyncLogs } from "../main/storage-maintenance";
import { repairVerifiedJournalMetadata, type LocalJournalCatalogue } from "../main/verified-journal-metadata";
import type { CapturedPage } from "../main/browser-session-manager";
import type { DesktopAccount } from "../shared/types";

function fixture() {
  const directory = mkdtempSync(path.join(os.tmpdir(), "submission-manager-desktop-"));
  const databasePath = path.join(directory, "tracker.sqlite");
  const database = new LocalD1Database(databasePath);
  return { directory, databasePath, database };
}

function demoCatalogue(): LocalJournalCatalogue {
  return {
    siteAliases: {
      "manuscriptcentral.com/demo_s1": "Journal of Demonstration Studies",
      "manuscriptcentral.com/demo_s2": "Review of Example Research",
    },
    journals: [
      {
        names: ["Journal of Demonstration Studies", "JDS"],
        issn: "0000-0001",
        eissn: "0000-0002",
        indexes: ["SSCI", "AHCI"],
        ranking: {
          provider: "Journal Citation Reports",
          source: "Local user-maintained metadata",
          releaseYear: 2026,
          dataYear: 2025,
          jif: 1.0,
          quartile: "Q3",
          category: "Example Information Science",
          categoryRank: "105/172",
          categories: [
            { name: "Example Information Science", edition: "SSCI", jifQuartile: "Q3", rank: "105/172" },
            { name: "Example Humanities", edition: "AHCI", jifQuartile: null, rank: null },
          ],
          xinrui: {
            provider: "新锐期刊分区表",
            source: "Local user-maintained metadata",
            year: 2026,
            tier: 1,
            category: "示例大类一",
            categoryEn: "Example Discipline A",
            top: true,
            subcategories: [{ name: "示例小类一", nameEn: "EXAMPLE SUBFIELD A", tier: 1 }],
            retrievedAt: "2026-01-15",
          },
          retrievedAt: "2026-01-15",
        },
      },
      {
        names: ["Review of Example Research", "RER"],
        issn: "0000-0003",
        eissn: "0000-0004",
        indexes: ["SSCI", "SCIE"],
        ranking: {
          provider: "Journal Citation Reports",
          source: "Local user-maintained metadata",
          releaseYear: 2026,
          dataYear: 2025,
          jif: 3.8,
          quartile: "Q1",
          category: "Example Methods",
          categoryRank: "36/172",
          categories: [
            { name: "Example Methods", edition: "SSCI", jifQuartile: "Q1", rank: "36/172" },
            { name: "Example Applied Science", edition: "SCIE", jifQuartile: "Q2", rank: "85/185" },
          ],
          xinrui: {
            provider: "新锐期刊分区表",
            source: "Local user-maintained metadata",
            year: 2026,
            tier: 2,
            category: "示例大类二",
            categoryEn: "Example Discipline B",
            top: true,
            subcategories: [{ name: "示例小类二", nameEn: "EXAMPLE SUBFIELD B", tier: 2 }],
            retrievedAt: "2026-01-15",
          },
          retrievedAt: "2026-01-15",
        },
      },
      {
        names: ["Example Interdisciplinary Quarterly", "EIQ"],
        issn: "0000-0005",
        eissn: "0000-0006",
        indexes: ["SSCI"],
        ranking: {
          provider: "Journal Citation Reports",
          source: "Local user-maintained metadata",
          releaseYear: 2026,
          dataYear: 2025,
          jif: 2.1,
          quartile: "Q2",
          category: "Example Social Science",
          categoryRank: "68/222",
          categories: [
            { name: "Example Social Science", edition: "SSCI", jifQuartile: "Q2", rank: "68/222" },
            { name: "Example Applied Studies", edition: "SSCI", jifQuartile: "Q3", rank: "74/141" },
          ],
          xinrui: {
            provider: "新锐期刊分区表",
            source: "Local user-maintained metadata",
            year: 2026,
            tier: 3,
            category: "示例大类三",
            categoryEn: "Example Discipline C",
            top: false,
            subcategories: [{ name: "示例小类三", nameEn: "EXAMPLE SUBFIELD C", tier: 3 }],
            retrievedAt: "2026-01-20",
          },
          retrievedAt: "2026-01-20",
        },
      },
      {
        names: ["Unindexed Example Journal", "UEJ"],
        issn: "0000-0007",
        eissn: "0000-0008",
        indexes: [],
        ranking: {
          provider: "Journal Citation Reports",
          source: "Local user-maintained metadata",
          releaseYear: 2026,
          dataYear: 2025,
          jif: null,
          quartile: null,
          verificationNote: "No JCR or 2026 Xinrui entry recorded; Scopus Q1 is tracked separately.",
          retrievedAt: "2026-01-15",
        },
      },
    ],
  };
}

test("current-journal cells consistently show journal name above platform, regardless of saved abbreviations", () => {
  for (const [journalName, journalShortName, platformName] of [
    ["Example Cultural Quarterly", "SUBMISSION-PORTAL", "Taylor & Francis Submission Portal"],
    ["Journal of Demonstration Studies", "SUBMISSION-PORTAL", "Taylor & Francis Submission Portal"],
    ["Example Interdisciplinary Communications", "EIC", "Springer Nature SNAPP"],
    ["Review of Example Research", null, "Editorial Manager"],
    ["Demo Open Quarterly", "DOQ", "ScholarOne Manuscripts"],
    ["Manual Journal", "MJ", null],
  ]) {
    const row = { current: { journalName, journalShortName, platformName } } as Parameters<typeof paperTableCell>[1];
    const html = renderToStaticMarkup(paperTableCell("journal", row));
    const text = html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    assert.equal(text, `${journalName} ${platformName ?? "Manual tracking"}`);
    assert.ok(!html.includes(">SUBMISSION-PORTAL<"));
    assert.ok(!html.includes(">Journal<"));
  }
  const empty = renderToStaticMarkup(paperTableCell("journal", { current: null } as Parameters<typeof paperTableCell>[1]));
  assert.equal(empty, "<b>No submission</b><small>Paper record only</small>");
});

test("the JCR table column shows the current journal's best recorded quartile", () => {
  const row = { current: { journalName: "Example Journal" }, journalRanking: null } as Parameters<typeof paperTableCell>[1];
  assert.equal(renderToStaticMarkup(paperTableCell("jcr", row)), "<b>—</b><small>No JCR quartile recorded</small>");
  row.journalRanking = { label: "Q2", quartiles: ["Q2", "Q3"], indexes: ["SSCI", "AHCI"], year: 2026, score: null, source: null };
  assert.equal(renderToStaticMarkup(paperTableCell("jcr", row)), '<b class="jcr-badge q2">Q2</b><small>SSCI / AHCI</small>');
});

test("the packaged executable name selects the isolated guided-sample edition", () => {
  assert.deepEqual(
    desktopEditionIdentity(true, "/Applications/Submission Manager Test Edition.app/Contents/MacOS/Submission Manager Test Edition"),
    { edition: "test", productName: "Submission Manager Test Edition", includesGuidedSample: true },
  );
  assert.deepEqual(
    desktopEditionIdentity(true, "/Applications/Submission Manager.app/Contents/MacOS/Submission Manager"),
    { edition: "standard", productName: "Submission Manager", includesGuidedSample: false },
  );
  assert.equal(desktopEditionIdentity(false, "/path/to/Electron").edition, "standard");
});

async function prepare(database: LocalD1Database) {
  for (const statement of runtimeSchemaStatements) await database.prepare(statement).run();
  await database.prepare("ALTER TABLE manuscripts ADD COLUMN current_submission_id TEXT").run();
  await database.prepare("ALTER TABLE manuscripts ADD COLUMN current_submission_manually_selected INTEGER NOT NULL DEFAULT 0").run();
  await database.prepare("INSERT INTO users (id, host_user_id, email, display_name) VALUES (?, ?, ?, ?)")
    .bind("owner", "local-owner", "researcher@local.test", "Researcher").run();
  ensureDesktopSchema(database);
}

test("new undated status uses first detection, stays fixed on polls, and accepts a journal date", async () => {
  const item = fixture();
  try {
    const bundledStore = path.join(item.directory, "store.cjs");
    buildSync({ entryPoints: [path.resolve("lib/server/store.ts")], outfile: bundledStore, bundle: true,
      platform: "node", format: "cjs", alias: { "cloudflare:workers": path.resolve("desktop/cloudflare-workers-shim.ts") } });
    const { upsertStatusObservation } = createRequire(import.meta.url)(bundledStore) as typeof import("../../lib/server/store");
    const observationDatabase = item.database as unknown as D1Database;
    await prepare(item.database);
    item.database.raw.exec("ALTER TABLE status_events ADD COLUMN manually_edited INTEGER NOT NULL DEFAULT 0");
    item.database.raw.exec("ALTER TABLE status_events ADD COLUMN import_fingerprint TEXT");
    item.database.raw.exec(`INSERT INTO journals (id,owner_user_id,name) VALUES ('j','owner','Journal');
      INSERT INTO manuscripts (id,owner_user_id,internal_reference,title) VALUES ('m','owner','M','Paper');
      INSERT INTO submissions (id,owner_user_id,manuscript_id,journal_id) VALUES ('s','owner','m','j');`);
    const input = { submissionId: "s", rawStatus: "In Review", normalizedStatus: "UNDER_REVIEW", source: "BROWSER_SCAN",
      confidence: "HIGH", statusAt: 1791504000, detectedAt: 1793311200, fallbackOccurredAt: 1791504000,
      detectedAutomatically: true, dateEvidence: "SUBMISSION" as const };
    const first = await upsertStatusObservation(observationDatabase, input);
    await upsertStatusObservation(observationDatabase, { ...input, detectedAt: input.detectedAt + 86400 });
    assert.deepEqual(item.database.raw.prepare("SELECT status_at,status_date_source FROM status_events WHERE id=?").get(first.id),
      { status_at: input.detectedAt, status_date_source: "INFERRED" });
    const improved = await upsertStatusObservation(observationDatabase, { ...input, dateEvidence: "JOURNAL", statusAt: input.detectedAt - 86400 });
    assert.equal(improved.id, first.id);
    assert.equal(improved.created, false);
    assert.equal((item.database.raw.prepare("SELECT status_at FROM status_events WHERE id=?").get(first.id) as {status_at:number}).status_at, input.detectedAt - 86400);
    item.database.raw.prepare("UPDATE status_events SET manually_edited=1,status_date_source='MANUAL' WHERE id=?").run(first.id);
    await upsertStatusObservation(observationDatabase, { ...input, detectedAt: input.detectedAt + 172800 });
    assert.equal((item.database.raw.prepare("SELECT status_at FROM status_events WHERE id=?").get(first.id) as {status_at:number}).status_at, input.detectedAt - 86400);
    assert.equal((item.database.raw.prepare("SELECT COUNT(*) n FROM status_events").get() as {n:number}).n, 1);
    item.database.close();
  } finally { rmSync(item.directory, {recursive:true,force:true}); }
});

test("D1 compatibility wrapper persists the existing relational schema", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    const accountRepository = new AccountRepository(item.database, "owner");
    const account = accountRepository.createAccount({
      platformKey: "research-square",
      label: "Research Square",
      loginUrl: "https://www.researchsquare.com/",
      dashboardUrl: "https://www.researchsquare.com/",
      intervalMinutes: 360,
    });
    assert.equal(account.authState, "LOGIN_REQUIRED");
    assert.match(account.profilePartition, /^persist:submission-manager-research-square-www-researchsquare-com-account-/);
    item.database.close();

    const reopened = new LocalD1Database(item.databasePath);
    const persisted = new AccountRepository(reopened, "owner").getAccount(account.id);
    assert.equal(persisted.label, "Research Square");
    assert.equal(persisted.intervalMinutes, 360);
    reopened.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("each ScholarOne journal receives a dedicated persistent cookie partition", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    const repository = new AccountRepository(item.database, "owner");
    const first = repository.createAccount({
      platformKey: "scholarone", label: "Demo Journal A",
      loginUrl: "https://mc.manuscriptcentral.com/demo_a",
      dashboardUrl: "https://mc.manuscriptcentral.com/demo_a",
    });
    const second = repository.createAccount({
      platformKey: "scholarone", label: "Demo Journal B",
      loginUrl: "https://mc.manuscriptcentral.com/demo_b",
      dashboardUrl: "https://mc.manuscriptcentral.com/demo_b",
    });
    assert.notEqual(first.profilePartition, second.profilePartition);
    assert.match(first.profilePartition, /scholarone-mc-manuscriptcentral-com-demo-a/);
    assert.match(second.profilePartition, /scholarone-mc-manuscriptcentral-com-demo-b/);
    assert.equal(platformSessionScope("scholarone", first.loginUrl), "scholarone:mc.manuscriptcentral.com:demo_a");
    assert.throws(() => repository.createAccount({
      platformKey: "scholarone", label: "Demo A duplicate",
      loginUrl: "https://mc.manuscriptcentral.com/demo_a/author",
      dashboardUrl: "https://mc.manuscriptcentral.com/demo_a",
    }), /already has its own saved browser session/i);
    assert.throws(() => repository.createAccount({
      platformKey: "scholarone", label: "Generic ScholarOne",
      loginUrl: "https://mc.manuscriptcentral.com/",
      dashboardUrl: "https://mc.manuscriptcentral.com/",
    }), /specific ScholarOne journal URL/i);
    assert.throws(() => repository.updateAccount(first.id, {
      label: "Demo Journal A", loginUrl: "https://mc.manuscriptcentral.com/demo_b", dashboardUrl: "https://mc.manuscriptcentral.com/demo_b",
    }), /different journal site/i);
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("an arbitrary ScholarOne journal code uses the same connector model", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    const repository = new AccountRepository(item.database, "owner");
    const account = repository.createAccount({
      platformKey: "scholarone", label: "New ScholarOne Journal",
      loginUrl: "https://mc07.manuscriptcentral.com/new_journal/author-center",
      dashboardUrl: "https://mc07.manuscriptcentral.com/new_journal/submitted-manuscripts",
    });
    assert.equal(account.loginUrl, "https://mc07.manuscriptcentral.com/new_journal");
    assert.equal(account.dashboardUrl, "https://mc07.manuscriptcentral.com/new_journal");
    assert.match(account.profilePartition, /scholarone-mc07-manuscriptcentral-com-new-journal/);
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("Taylor & Francis accounts keep independent sessions and submission ownership", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    const repository = new AccountRepository(item.database, "owner");
    const first = repository.createAccount({
      platformKey: "taylor-francis", label: "Taylor & Francis account 1",
      loginUrl: "https://submission.tandfonline.com/", dashboardUrl: "https://submission.tandfonline.com/dashboard",
    });
    const second = repository.createAccount({
      platformKey: "taylor-francis", label: "Taylor & Francis account 2",
      loginUrl: "https://rp.tandfonline.com/", dashboardUrl: "https://rp.tandfonline.com/",
    });
    assert.equal(first.loginUrl, "https://rp.tandfonline.com/");
    assert.equal(second.dashboardUrl, "https://rp.tandfonline.com/dashboard/");
    assert.notEqual(first.profilePartition, second.profilePartition);

    await item.database.prepare("INSERT INTO submission_platforms (id, key, name) VALUES (?, ?, ?)")
      .bind("tf", "taylor-francis", "Taylor & Francis Submission Portal").run();
    for (const [journalId, paperId, submissionId] of [
      ["journal-one", "paper-one", "submission-one"],
      ["journal-two", "paper-two", "submission-two"],
    ]) {
      await item.database.prepare("INSERT INTO journals (id, owner_user_id, name, submission_platform_id, submission_url) VALUES (?, ?, ?, ?, ?)")
        .bind(journalId, "owner", journalId, "tf", "https://rp.tandfonline.com/").run();
      await item.database.prepare("INSERT INTO manuscripts (id, owner_user_id, internal_reference, title) VALUES (?, ?, ?, ?)")
        .bind(paperId, "owner", paperId, paperId).run();
      await item.database.prepare(`INSERT INTO submissions
        (id, owner_user_id, manuscript_id, journal_id, submission_platform_id, tracking_url,
          current_raw_status, current_normalized_status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(submissionId, "owner", paperId, journalId, "tf", "https://rp.tandfonline.com/", "Submitted", "SUBMITTED").run();
    }
    repository.linkSubmissionsToAccount(first.id, ["submission-one"]);
    repository.linkSubmissionsToAccount(second.id, ["submission-two"]);
    assert.deepEqual(repository.getAccount(first.id).linkedSubmissionIds, ["submission-one"]);
    assert.deepEqual(repository.getAccount(second.id).linkedSubmissionIds, ["submission-two"]);
    assert.equal(repository.previewDisconnect(first.id).submissions, 1);
    assert.equal(repository.previewDisconnect(second.id).submissions, 1);

    const visibleAccounts = repository.listAccounts();
    assert.equal(desktopAccountForSubmission(visibleAccounts, { id: "submission-one", platformKey: "taylor-francis", trackingUrl: "https://rp.tandfonline.com/" } as DashboardSubmission)?.id, first.id);
    assert.equal(desktopAccountForSubmission(visibleAccounts, { id: "submission-two", platformKey: "taylor-francis", trackingUrl: "https://rp.tandfonline.com/" } as DashboardSubmission)?.id, second.id);
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("a legacy single Taylor & Francis account receives explicit ownership links before multi-account use", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    const repository = new AccountRepository(item.database, "owner");
    const account = repository.createAccount({
      platformKey: "taylor-francis", label: "Original T&F account",
      loginUrl: "https://rp.tandfonline.com/", dashboardUrl: "https://rp.tandfonline.com/",
    });
    await item.database.prepare("INSERT INTO submission_platforms (id, key, name) VALUES (?, ?, ?)")
      .bind("tf", "taylor-francis", "Taylor & Francis Submission Portal").run();
    await item.database.prepare("INSERT INTO journals (id, owner_user_id, name, submission_platform_id) VALUES (?, ?, ?, ?)")
      .bind("journal", "owner", "Legacy Journal", "tf").run();
    await item.database.prepare("INSERT INTO manuscripts (id, owner_user_id, internal_reference, title) VALUES (?, ?, ?, ?)")
      .bind("paper", "owner", "TF-OLD", "Legacy paper").run();
    await item.database.prepare(`INSERT INTO submissions
      (id, owner_user_id, manuscript_id, journal_id, submission_platform_id, current_raw_status, current_normalized_status)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind("legacy-submission", "owner", "paper", "journal", "tf", "Submitted", "SUBMITTED").run();

    const reopenedRepository = new AccountRepository(item.database, "owner");
    assert.deepEqual(reopenedRepository.getAccount(account.id).linkedSubmissionIds, ["legacy-submission"]);
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("platform login assistance excludes federated choices, never auto-accepts tracking cookies, and uses DOM-only Taylor & Francis capture", () => {
  const source = readFileSync(path.join(process.cwd(), "desktop/main/browser-session-manager.ts"), "utf8");
  assert.match(source, /platform === 'editorial-manager'/);
  assert.match(source, /authorEntry/);
  assert.match(source, /platform === 'taylor-francis'/);
  assert.match(source, /federatedOrRecovery/);
  assert.match(source, /#logInButton/);
  assert.match(source, /orcid\|institution\|single sign/);
  assert.match(source, /String\.raw`\(\(\) =>/);
  assert.doesNotMatch(source, /onetrust-accept-btn-handler/);
  assert.doesNotMatch(source, /api\.taylorandfrancis\.com/);
});

test("scheduler retries abandoned claims and preserves recent running jobs", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    const repository = new AccountRepository(item.database, "owner");
    const account = repository.createAccount({ platformKey: "research-square", label: "Research Square",
      loginUrl: "https://www.researchsquare.com/", intervalMinutes: 360 });
    item.database.raw.prepare(`UPDATE sync_jobs SET next_run_at = unixepoch() - 100,
      running_since = unixepoch() - 4 * 86400 WHERE platform_account_id = ?`).run(account.id);
    assert.equal(repository.claimDueAccount(), account.id);
    assert.equal(repository.claimDueAccount(), null);
    assert.equal(repository.getAccount(account.id).enabled, true);
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("authentication state, schedules, and structured sync logs remain independent", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    const repository = new AccountRepository(item.database, "owner");
    const account = repository.createAccount({
      platformKey: "scholarone",
      label: "Demo ScholarOne",
      loginUrl: "https://mc04.manuscriptcentral.com/demo_s1",
      dashboardUrl: "https://mc04.manuscriptcentral.com/demo_s1",
      intervalMinutes: 720,
    });
    repository.setAuthState(account.id, "CONNECTED");
    assert.equal(repository.getAccount(account.id).authState, "CONNECTED");

    repository.updateSchedule(account.id, 360, false);
    assert.equal(repository.getAccount(account.id).enabled, false);
    repository.updateSchedule(account.id, 360, true);

    const logId = repository.startLog(account.id, "scholarone");
    const log = repository.finishLog(logId, {
      outcome: "SUCCESS", authState: "CONNECTED", stage: "COMPLETE",
      manuscriptsFound: 4, matched: 3, unmatched: 1, statusEventsFound: 7, statusEventsAdded: 2,
    });
    assert.deepEqual(
      [log.manuscriptsFound, log.matched, log.unmatched, log.statusEventsFound, log.statusEventsAdded],
      [4, 3, 1, 7, 2],
    );
    assert.equal(repository.listLogs(account.id).length, 1);

    repository.setAuthState(account.id, "SESSION_EXPIRED", "SESSION_EXPIRED", "Sign in again.");
    const expired = repository.getAccount(account.id);
    assert.equal(expired.authState, "SESSION_EXPIRED");
    assert.equal(expired.lastErrorCode, "SESSION_EXPIRED");
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("a visible publisher login form overrides misleading dashboard words in help content", () => {
  const editorialLogin: CapturedPage = {
    platform: "editorial-manager",
    pageUrl: "https://www.editorialmanager.com/demoem/default2.aspx",
    pageTitle: "Editorial Manager",
    pageText: "Author Main Menu help resources\nPlease Enter the Following\nUsername:\nPassword:\nRegister Now",
    tables: [], links: [], blocks: [], capturedAt: new Date(0).toISOString(),
    loginSignals: { passwordField: true, loginText: true, authenticatedText: true, researchSquareUserApi: null },
  };
  assert.equal(authenticationState(editorialLogin), "LOGIN_REQUIRED");

  const authorDashboard: CapturedPage = {
    ...editorialLogin,
    pageText: "Author Main Menu\nSubmissions Being Processed (1)\nRevisions Being Processed (0)",
    loginSignals: { ...editorialLogin.loginSignals, passwordField: false, loginText: false },
  };
  assert.equal(authenticationState(authorDashboard), "CONNECTED");

  const humanVerification: CapturedPage = {
    ...authorDashboard,
    platform: "scholarone",
    pageTitle: "Security verification",
    pageText: "Verify that you are human\nComplete the CAPTCHA to continue",
    loginSignals: { ...authorDashboard.loginSignals, passwordField: false, authenticatedText: false },
  };
  assert.equal(authenticationState(humanVerification), "LOGIN_REQUIRED");

  const scholarOneHome: CapturedPage = {
    ...authorDashboard,
    platform: "scholarone",
    pageUrl: "https://mc04.manuscriptcentral.com/demo_s1",
    pageTitle: "ScholarOne Manuscripts",
    pageText: "Alex Mercer\nSwitch to a different account\nLog Out\nHome\nAuthor\nReview\nAim & Scope",
    loginSignals: { ...authorDashboard.loginSignals, passwordField: false, authenticatedText: false },
  };
  assert.equal(authenticationState(scholarOneHome), "CONNECTED");
});

test("SNAPP manuscript evidence survives incidental login wording while visible authentication wins", () => {
  const page: CapturedPage = {
    platform: "snapp", pageUrl: "https://submission.springernature.com/submission-details/33333333-3333-4333-8333-333333333303",
    pageTitle: "Submission Details", pageText: "CURRENT STATUS\nProgress so far\nShow history\nContinue reading\nSign in help",
    tables: [], links: [], blocks: [], capturedAt: new Date(0).toISOString(),
    loginSignals: { passwordField: false, loginText: true, authenticatedText: true, researchSquareUserApi: null },
  };
  assert.equal(authenticationState(page), "CONNECTED");
  assert.equal(authenticationState({ ...page, loginSignals: { ...page.loginSignals, passwordField: true } }), "LOGIN_REQUIRED");
  assert.equal(authenticationState({ ...page, pageText: "Verify that you are human CAPTCHA" }), "LOGIN_REQUIRED");
  assert.equal(authenticationState({ ...page, pageUrl: "https://idp.springernature.com/login", pageText: "Enter your email\nContinue" }), "LOGIN_REQUIRED");
});

test("desktop Editorial Manager sync probes active and decision folders but skips explicit zero counts", () => {
  assert.deepEqual(editorialManagerKnownFolderLinks(
    "https://www.editorialmanager.com/demoem/default2.aspx",
    "Submissions Being Processed (0)\nSubmissions with a Decision (2)",
  ), [{
    text: "Submissions with a Decision",
    href: "https://www.editorialmanager.com/demoem/auth_decSubmissions.asp?currentPage=1",
  }]);
  assert.deepEqual(editorialManagerKnownFolderLinks(
    "https://www.editorialmanager.com/demoem2/default2.aspx",
  ).map(({ text }) => text), ["Submissions Being Processed", "Submissions with a Decision"]);
});

test("disconnect deletes the account's submissions and history without creating Draft papers", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    const repository = new AccountRepository(item.database, "owner");
    const account = repository.createAccount({
      platformKey: "editorial-manager",
      label: "Journal of Demonstration Studies",
      loginUrl: "https://www.editorialmanager.com/demoem/default2.aspx",
      dashboardUrl: "https://www.editorialmanager.com/demoem/default2.aspx",
    });
    await item.database.prepare("INSERT INTO submission_platforms (id, key, name) VALUES (?, ?, ?)")
      .bind("em", "editorial-manager", "Editorial Manager").run();
    await item.database.prepare("INSERT INTO submission_platforms (id, key, name) VALUES (?, ?, ?)")
      .bind("manual", "manual", "Manual").run();
    await item.database.prepare("INSERT INTO journals (id, owner_user_id, name, submission_platform_id, submission_url) VALUES (?, ?, ?, ?, ?)")
      .bind("demoem", "owner", "Journal of Demonstration Studies", "em", "https://www.editorialmanager.com/demoem/default2.aspx").run();
    await item.database.prepare("INSERT INTO journals (id, owner_user_id, name, submission_platform_id, submission_url) VALUES (?, ?, ?, ?, ?)")
      .bind("other", "owner", "Another Journal", "manual", "https://example.test/submit").run();
    await item.database.prepare("INSERT INTO manuscripts (id, owner_user_id, internal_reference, title, current_status, current_submission_id) VALUES (?, ?, ?, ?, ?, ?)")
      .bind("paper-only-em", "owner", "P1", "Only Demo EM", "UNDER_REVIEW", "em-1").run();
    await item.database.prepare("INSERT INTO manuscripts (id, owner_user_id, internal_reference, title, current_status, current_submission_id) VALUES (?, ?, ?, ?, ?, ?)")
      .bind("paper-cross-journal", "owner", "P2", "Cross journal paper", "SUBMITTED", "em-2").run();
    await item.database.prepare(`INSERT INTO submissions
      (id, owner_user_id, manuscript_id, journal_id, submission_platform_id, tracking_url, current_raw_status, current_normalized_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind("em-1", "owner", "paper-only-em", "demoem", "em", "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp", "Under Review", "UNDER_REVIEW").run();
    await item.database.prepare(`INSERT INTO submissions
      (id, owner_user_id, manuscript_id, journal_id, submission_platform_id, tracking_url, current_raw_status, current_normalized_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind("em-2", "owner", "paper-cross-journal", "demoem", "em", "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp", "Submitted", "SUBMITTED").run();
    await item.database.prepare(`INSERT INTO submissions
      (id, owner_user_id, manuscript_id, journal_id, submission_platform_id, tracking_url, submitted_at, current_raw_status, current_normalized_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind("other-1", "owner", "paper-cross-journal", "other", "manual", "https://example.test/track", 200, "With Editor", "WITH_EDITOR").run();
    for (const [eventId, submissionId] of [["event-1", "em-1"], ["event-2", "em-2"]]) {
      await item.database.prepare("INSERT INTO status_events (id, submission_id, raw_status, normalized_status, source, confidence) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(eventId, submissionId, "Submitted", "SUBMITTED", "JOURNAL_PLATFORM", "EXACT").run();
    }
    await item.database.prepare("INSERT INTO deadlines (id, submission_id, due_at) VALUES (?, ?, ?)").bind("deadline", "em-1", 1000).run();
    await item.database.prepare("INSERT INTO editorial_messages (id, submission_id, type, original_content) VALUES (?, ?, ?, ?)")
      .bind("message", "em-1", "DECISION", "Decision text").run();
    await item.database.prepare(`INSERT INTO manual_field_overrides
      (id, owner_user_id, entity_type, entity_id, field_name, manual_value) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind("override", "owner", "STATUS_EVENT", "event-1", "statusAt", "100").run();

    assert.deepEqual(repository.previewDisconnect(account.id), {
      accountId: account.id, accountLabel: "Journal of Demonstration Studies",
      submissions: 2, papers: 2, statusEvents: 2, deadlines: 1, correspondence: 1, journals: 1,
    });
    repository.deleteAccountAndTrackedData(account.id);
    assert.equal(repository.listAccounts().length, 0);
    assert.equal((await item.database.prepare("SELECT COUNT(*) AS total FROM submissions WHERE journal_id = 'demoem'").first<{ total: number }>())?.total, 0);
    assert.equal((await item.database.prepare("SELECT COUNT(*) AS total FROM manuscripts WHERE id = 'paper-only-em'").first<{ total: number }>())?.total, 0);
    const remaining = await item.database.prepare("SELECT current_status, current_submission_id FROM manuscripts WHERE id = 'paper-cross-journal'")
      .first<{ current_status: string; current_submission_id: string }>();
    assert.deepEqual(remaining, { current_status: "WITH_EDITOR", current_submission_id: "other-1" });
    assert.equal((await item.database.prepare("SELECT COUNT(*) AS total FROM manual_field_overrides WHERE id = 'override'").first<{ total: number }>())?.total, 0);
    assert.equal((await item.database.prepare("SELECT COUNT(*) AS total FROM journals WHERE id = 'demoem'").first<{ total: number }>())?.total, 1);
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("submission actions select the account for the exact ScholarOne or Editorial Manager site", () => {
  const account = (id: string, platformKey: DesktopAccount["platformKey"], loginUrl: string): DesktopAccount => ({
    id, platformKey, label: id, loginUrl, dashboardUrl: loginUrl, authState: "CONNECTED",
    usernameHint: null, hasStoredCredentials: false, targetUrls: [],
    lastAuthenticatedAt: null, lastSuccessfulSyncAt: null, lastAttemptAt: null, lastErrorCode: null,
    lastErrorMessage: null, intervalMinutes: 720, nextRunAt: null, enabled: true, latestLog: null,
  });
  const accounts = [
    account("demo-a", "scholarone", "https://mc04.manuscriptcentral.com/demo_a"),
    account("demo-b", "scholarone", "https://mc.manuscriptcentral.com/demo_b"),
    account("demo-em", "editorial-manager", "https://www.editorialmanager.com/demoem/default2.aspx"),
  ];
  const submission = (platformKey: string, trackingUrl: string) => ({ platformKey, trackingUrl }) as DashboardSubmission;
  assert.equal(desktopAccountForSubmission(accounts, submission("scholarone", "https://mc.manuscriptcentral.com/demo_b/authorDashboard"))?.id, "demo-b");
  assert.equal(desktopAccountForSubmission(accounts, submission("editorial-manager", "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp"))?.id, "demo-em");
  assert.equal(desktopAccountForSubmission(accounts, submission("scholarone", "https://mc.manuscriptcentral.com/demo_c")), undefined);
  assert.deepEqual(desktopTrackingCapability(accounts[1], submission("scholarone", "https://mc.manuscriptcentral.com/demo_b/authorDashboard")), {
    configured: true, available: true, reason: null,
  });
  const signedOut = { ...accounts[1], authState: "LOGIN_REQUIRED" as const };
  assert.equal(desktopTrackingCapability(signedOut, submission("scholarone", "https://mc.manuscriptcentral.com/demo_b/authorDashboard")).available, false);
  assert.equal(desktopTrackingCapability(undefined, submission("scholarone", "https://mc.manuscriptcentral.com/demo_b/authorDashboard")).configured, false);
});

test("paper merge defaults to the record containing the newest journal submission", () => {
  const submissions = [
    { manuscriptId: "paper-a", submittedAt: Date.UTC(2026, 5, 18) / 1000, statusDate: Date.UTC(2026, 6, 1) / 1000, statusSince: 0 },
    { manuscriptId: "paper-b", submittedAt: Date.UTC(2026, 6, 28) / 1000, statusDate: Date.UTC(2026, 6, 28) / 1000, statusSince: 0 },
  ];
  assert.equal(preferredMergeTarget(["paper-a", "paper-b"], submissions), "paper-b");
  assert.equal(preferredMergeTarget(["paper-b", "paper-a"], submissions), "paper-b");
});

test("a reusable SNAPP account discovers every locally saved direct manuscript URL", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    await item.database.prepare("INSERT INTO submission_platforms (id, key, name) VALUES (?, ?, ?)")
      .bind("snapp-platform", "snapp", "Springer Nature SNAPP").run();
    await item.database.prepare("INSERT INTO journals (id, owner_user_id, name, submission_platform_id) VALUES (?, ?, ?, ?)")
      .bind("journal", "owner", "Example Comms", "snapp-platform").run();
    for (const [index, uuid] of ["11111111-1111-4111-8111-111111111101", "22222222-2222-4222-8222-222222222202"].entries()) {
      const manuscriptId = `paper-${index}`;
      const submissionId = `submission-${index}`;
      await item.database.prepare("INSERT INTO manuscripts (id, owner_user_id, internal_reference, title) VALUES (?, ?, ?, ?)")
        .bind(manuscriptId, "owner", `P-${index}`, `Paper ${index}`).run();
      await item.database.prepare(`INSERT INTO submissions
        (id, owner_user_id, manuscript_id, journal_id, submission_platform_id, tracking_url)
        VALUES (?, ?, ?, ?, ?, ?)`).bind(submissionId, "owner", manuscriptId, "journal", "snapp-platform",
          `https://submission.springernature.com/submission-details/${uuid}`).run();
    }
    const repository = new AccountRepository(item.database, "owner");
    const urls = repository.listSubmissionTrackingUrls();
    assert.equal(urls.length, 2);
    assert.ok(urls.every((url) => url.startsWith("https://submission.springernature.com/submission-details/")));
    const recovered = repository.listAccounts().find((account) => account.platformKey === "snapp");
    assert.ok(recovered);
    assert.equal(recovered.dashboardUrl, "https://submission.springernature.com/");
    assert.equal(recovered.targetUrls.length, 2);
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("known platform account URLs are canonicalized without changing account identity", () => {
  const researchSquare = normalizeAccountInput({
    platformKey: "research-square", label: "Research Square",
    loginUrl: "https://www.researchsquare.com/", dashboardUrl: "https://www.researchsquare.com/",
  });
  assert.equal(researchSquare.dashboardUrl, "https://www.researchsquare.com/home");
  assert.match(researchSquare.loginUrl, /redirect=%2Fhome/);

  const scholarOne = normalizeAccountInput({
    platformKey: "scholarone", label: "Demo A",
    loginUrl: "https://mc04.manuscriptcentral.com/demo_a#contactJournal",
    dashboardUrl: "https://mc04.manuscriptcentral.com/demo_a#contactJournal",
  });
  assert.equal(scholarOne.dashboardUrl, "https://mc04.manuscriptcentral.com/demo_a");
  const scholarOneDeepLink = normalizeAccountInput({
    platformKey: "scholarone", label: "Demo B",
    loginUrl: "https://mc.manuscriptcentral.com/demo_b/authorDashboard?folder=decisions#contactJournal",
    dashboardUrl: null,
  });
  assert.equal(scholarOneDeepLink.loginUrl, "https://mc.manuscriptcentral.com/demo_b");
  assert.equal(scholarOneDeepLink.dashboardUrl, "https://mc.manuscriptcentral.com/demo_b");

  const snapp = normalizeAccountInput({
    platformKey: "snapp", label: "SNAPP",
    loginUrl: "https://submission.springernature.com/",
    dashboardUrl: "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101?_gl=private",
  });
  assert.equal(snapp.dashboardUrl, "https://submission.springernature.com/");
  assert.deepEqual(snapp.targetUrls, ["https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101?_gl=private"]);

  const editorial = normalizeAccountInput({
    platformKey: "editorial-manager", label: "Demo Editorial Journal",
    loginUrl: "https://www.editorialmanager.com/demoem/Default.aspx?pg=login.asp&username=",
    dashboardUrl: null,
  });
  assert.equal(editorial.dashboardUrl, "https://www.editorialmanager.com/demoem/default2.aspx");

  const taylorFrancis = normalizeAccountInput({
    platformKey: "taylor-francis", label: "Second T&F account",
    loginUrl: "https://submission.tandfonline.com/login",
    dashboardUrl: "https://submission.tandfonline.com/dashboard",
  });
  assert.equal(taylorFrancis.loginUrl, "https://rp.tandfonline.com/");
  assert.equal(taylorFrancis.dashboardUrl, "https://rp.tandfonline.com/dashboard/");
});

test("preprint providers are grouped without erasing provider-specific identity", () => {
  assert.equal(desktopPlatformCategory("research-square"), "PREPRINT");
  assert.equal(desktopPlatformCategory("scholarone"), "JOURNAL");
  assert.equal(desktopPlatformCategory("tracking-url"), "UTILITY");
});

test("platform-owned URLs correct a mistaken connector and preserve saved account state", async () => {
  const normalized = normalizeAccountInput({ platformKey: "editorial-manager", label: "Demo S1",
    loginUrl: "https://mc.manuscriptcentral.com/demo_s1",
    dashboardUrl: "https://mc.manuscriptcentral.com/demo_s1/default2.aspx" });
  assert.equal(normalized.platformKey, "scholarone");
  assert.equal(normalized.dashboardUrl, "https://mc.manuscriptcentral.com/demo_s1");
  const item = fixture();
  try {
    await prepare(item.database);
    const repository = new AccountRepository(item.database, "owner");
    const account = repository.createAccount(normalized);
    repository.setCredentials(account.id, "saved-user", Buffer.from("encrypted-secret"));
    item.database.raw.prepare(`UPDATE platform_accounts SET platform_key = 'editorial-manager',
      dashboard_url = 'https://mc.manuscriptcentral.com/demo_s1/default2.aspx' WHERE id = ?`).run(account.id);
    item.database.raw.prepare(`UPDATE sync_jobs SET connector_key = 'editorial-manager' WHERE platform_account_id = ?`).run(account.id);
    const repaired = new AccountRepository(item.database, "owner").getAccount(account.id);
    assert.equal(repaired.platformKey, "scholarone");
    assert.equal(repaired.dashboardUrl, normalized.dashboardUrl);
    assert.equal(repaired.profilePartition, account.profilePartition);
    assert.deepEqual(repository.getCredentialCiphertext(account.id), Buffer.from("encrypted-secret"));
    assert.equal((item.database.raw.prepare("SELECT connector_key FROM sync_jobs WHERE platform_account_id = ?")
      .get(account.id) as { connector_key: string }).connector_key, "scholarone");
  } finally { item.database.close(); rmSync(item.directory, { recursive: true, force: true }); }
});

test("stored journal rankings drive the compact submission history statistics", () => {
  assert.deepEqual(parseJournalRanking('{"quartile":"Q1","source":"JCR","year":2025}', '["SSCI"]'),
    { label: "Q1", source: "JCR", score: 3_900_000, quartiles: ["Q1"], indexes: ["SSCI"], year: 2025 });
  assert.deepEqual(parseJournalRanking('{"rank":12,"source":"manual"}'),
    { label: "#12", source: "manual", score: 1_999_988, quartiles: [], indexes: [], year: null });
  assert.equal(parseJournalRanking("{}"), null);
  const data = {
    submissions: [
      { id: "submission-a1", journalId: "journal-a" }, { id: "submission-a2", journalId: "journal-a" }, { id: "submission-b", journalId: "journal-b" },
      { id: "submission-c", journalId: "journal-c" }, { id: "submission-d", journalId: "journal-d" },
    ],
    paperStates: [
      { manuscriptId: "paper-a", currentSubmissionId: "submission-a1", active: true },
      { manuscriptId: "paper-b", currentSubmissionId: "submission-b", active: true },
      { manuscriptId: "paper-c", currentSubmissionId: "submission-c", active: false, archived: false, normalizedStatus: "REJECTED" },
      { manuscriptId: "paper-d", currentSubmissionId: "submission-d", active: true },
    ],
    journals: [
      { id: "journal-a", name: "Journal A", ranking: { label: "Q2", source: "JCR", score: 3_800_000, quartiles: ["Q2"], indexes: ["SSCI"], year: 2025 } },
      { id: "journal-b", name: "Journal B", ranking: { label: "Q1", source: "JCR", score: 3_900_000, quartiles: ["Q1", "Q2"], indexes: ["SSCI"], year: 2025 } },
      { id: "journal-c", name: "Journal C", ranking: { label: "Q3", source: "JCR", score: 3_700_000, quartiles: ["Q3"], indexes: ["SCIE"], year: 2025 } },
      { id: "journal-d", name: "Journal D", ranking: { label: "Q4", source: "JCR", score: 3_600_000, quartiles: ["Q4"], indexes: ["ESCI"], year: 2025 } },
    ],
  } as unknown as DashboardData;
  assert.deepEqual(buildSubmissionStatistics(data), {
    totalAttempts: 5, uniqueJournals: 4,
    stages: { submitted: 0, underReview: 0, completed: 0, accepted: 0, production: 0, published: 0 },
    mostFrequent: { label: "SSCI · JCR Q2", attempts: 2 },
    quartiles: [
      { label: "Q1", papers: 1, activePapers: 1, acceptedPapers: 0, journals: 1 },
      { label: "Q2", papers: 1, activePapers: 1, acceptedPapers: 0, journals: 1 },
      { label: "Q3", papers: 0, activePapers: 0, acceptedPapers: 0, journals: 0 },
      { label: "Q4", papers: 1, activePapers: 1, acceptedPapers: 0, journals: 1 },
    ],
  });
  const acceptedData = { ...data, paperStates: data.paperStates.map((paper) => paper.manuscriptId === "paper-c"
    ? { ...paper, normalizedStatus: "ACCEPTED" as const } : paper) };
  assert.deepEqual(buildSubmissionStatistics(acceptedData).quartiles[2], { label: "Q3", papers: 1, activePapers: 0, acceptedPapers: 1, journals: 1 });
  const archivedAcceptedData = { ...acceptedData, paperStates: acceptedData.paperStates.map((paper) => paper.manuscriptId === "paper-c"
    ? { ...paper, archived: true } : paper) };
  assert.deepEqual(buildSubmissionStatistics(archivedAcceptedData).quartiles[2], { label: "Q3", papers: 0, activePapers: 0, acceptedPapers: 0, journals: 0 });
});

test("portfolio stage counts retain revisions in review and count published papers once", () => {
  const data = {
    submissions: [], journals: [],
    paperStates: [
      { manuscriptId: "a", currentSubmissionId: "a", normalizedStatus: "MAJOR_REVISION" },
      { manuscriptId: "b", currentSubmissionId: "b", normalizedStatus: "MINOR_REVISION" },
      { manuscriptId: "c", currentSubmissionId: "c", normalizedStatus: "EDITOR_ASSIGNED" },
      { manuscriptId: "d", currentSubmissionId: "d", normalizedStatus: "WITH_EDITOR" },
      { manuscriptId: "e", currentSubmissionId: "e", normalizedStatus: "ACCEPTED" },
      { manuscriptId: "f", currentSubmissionId: "f", normalizedStatus: "PRODUCTION" },
      { manuscriptId: "g", currentSubmissionId: "g", normalizedStatus: "PUBLISHED" },
      { manuscriptId: "h", currentSubmissionId: "h", normalizedStatus: "PUBLISHED", archived: true },
    ],
    history: [
      { submissionId: "c", normalizedStatus: "UNDER_REVIEW" },
      { submissionId: "old-d-at-another-journal", normalizedStatus: "UNDER_REVIEW" },
    ],
  } as unknown as DashboardData;
  assert.deepEqual(buildSubmissionStatistics(data).stages, {
    submitted: 1, underReview: 3, completed: 3, accepted: 1, production: 1, published: 1,
  });
});

test("legacy date-only manuscript IDs do not inflate attempt counts or remove stored histories", () => {
  const rows = [
    { id: "real", manuscriptId: "paper", journalId: "journal", externalSubmissionId: "exj.2026-0108", submittedAt: 1 },
    { id: "legacy", manuscriptId: "paper", journalId: "journal", externalSubmissionId: "Oct-2026", submittedAt: 1 },
    { id: "other-journal", manuscriptId: "paper", journalId: "other", externalSubmissionId: "Oct-2026", submittedAt: 1 },
    { id: "other-date", manuscriptId: "paper", journalId: "journal", externalSubmissionId: "Oct-2026", submittedAt: 2 },
  ] as DashboardSubmission[];
  assert.deepEqual(countableJournalAttempts(rows).map((row) => row.id), ["real", "other-journal", "other-date"]);
  const draft = { ...rows[0], id: "draft", journalId: "third", normalizedStatus: "DRAFT" as const };
  const archived = { ...draft, id: "archived", archived: true };
  assert.deepEqual(distinctSubmissionHistory([...rows, draft, archived]).map((row) => row.id),
    ["real", "other-journal", "other-date", "draft", "archived"]);
  assert.equal(distinctSubmissionHistory([...rows, { ...rows[0], id: "another-formal-id" }]).length, 5);
  assert.equal(rows.length, 4);
});

test("no proprietary journal catalogue is bundled by default, while user-provided local JSON refreshes metadata safely", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    await item.database.prepare(`INSERT INTO journals
      (id, owner_user_id, name, indexing_json, ranking_json) VALUES (?, ?, ?, ?, ?)`)
      .bind("jds", "owner", "Journal of Demonstration Studies", "[\"AHCI\"]",
        JSON.stringify({ provider: "Journal Citation Reports", releaseYear: 2026, dataYear: 2025, jif: 1.0, quartile: "N/A" })).run();
    // Without a user-supplied local catalogue file, zero rows are mutated.
    assert.equal(repairVerifiedJournalMetadata(item.database, "owner", item.directory), 0);

    // Once the user places a local journal-catalogue.json in their private data directory, metadata refreshes idempotently.
    writeFileSync(path.join(item.directory, "journal-catalogue.json"), JSON.stringify(demoCatalogue()), "utf8");
    assert.equal(repairVerifiedJournalMetadata(item.database, "owner", item.directory), 1);
    const repaired = await item.database.prepare("SELECT issn, eissn, indexing_json, ranking_json FROM journals WHERE id = 'jds'")
      .first<{ issn: string; eissn: string; indexing_json: string; ranking_json: string }>();
    assert.ok(repaired);
    assert.deepEqual(JSON.parse(repaired.indexing_json), ["SSCI", "AHCI"]);
    assert.equal(parseJournalRanking(repaired.ranking_json, repaired.indexing_json)?.label, "Q3");
    assert.equal(JSON.parse(repaired.ranking_json).categoryRank, "105/172");
    assert.equal(repairVerifiedJournalMetadata(item.database, "owner", item.directory), 0);
  } finally { item.database.close(); rmSync(item.directory, { recursive: true, force: true }); }
});

test("generic journal rows are resolved per submission using user-configured site aliases without mixing identities", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    item.database.raw.prepare("INSERT INTO journals (id, owner_user_id, name) VALUES ('generic', 'owner', 'ScholarOne Manuscripts')").run();
    item.database.raw.prepare("INSERT INTO manuscripts (id, owner_user_id, internal_reference, title) VALUES ('paper', 'owner', 'P1', 'Paper')").run();
    for (const site of ["demo_s1", "demo_s2"]) item.database.raw.prepare(`INSERT INTO submissions
      (id, owner_user_id, manuscript_id, journal_id, external_submission_id, tracking_url)
      VALUES (?, 'owner', 'paper', 'generic', ?, ?)`).run(site, site, `https://mc.manuscriptcentral.com/${site}#contactJournal`);
    const catalogue = demoCatalogue();
    repairVerifiedJournalMetadata(item.database, "owner", catalogue);
    const rows = item.database.raw.prepare(`SELECT s.id, j.name FROM submissions s JOIN journals j ON j.id = s.journal_id ORDER BY s.id`)
      .all() as Array<{id: string; name: string}>;
    assert.deepEqual(rows, [
      { id: "demo_s1", name: "Journal of Demonstration Studies" },
      { id: "demo_s2", name: "Review of Example Research" },
    ]);
    const count = item.database.raw.prepare("SELECT count(*) AS n FROM journals").get() as {n: number};
    repairVerifiedJournalMetadata(item.database, "owner", catalogue);
    assert.equal((item.database.raw.prepare("SELECT count(*) AS n FROM journals").get() as {n: number}).n, count.n);
  } finally { item.database.close(); rmSync(item.directory, { recursive: true, force: true }); }
});

test("desktop SNAPP accounts retain multiple manuscript targets and hide credential ciphertext", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    const repository = new AccountRepository(item.database, "owner");
    const account = repository.createAccount({
      platformKey: "snapp", label: "Springer Nature", loginUrl: "https://submission.springernature.com/",
      dashboardUrl: "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101",
      targetUrls: [
        "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101",
        "https://submission.springernature.com/submission-details/22222222-2222-4222-8222-222222222202",
      ],
    });
    repository.setCredentials(account.id, "re•••@example.test", Buffer.from("encrypted-only"));
    const visible = repository.getAccount(account.id);
    assert.equal(visible.hasStoredCredentials, true);
    assert.equal(visible.usernameHint, "re•••@example.test");
    assert.equal(visible.targetUrls.length, 2);
    assert.equal(visible.dashboardUrl, "https://submission.springernature.com/");
    assert.equal("credentialCiphertext" in visible, false);
    assert.equal(repository.getCredentialCiphertext(account.id)?.toString(), "encrypted-only");
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("journal recheck retains every JCR category, repairs multi-index best quartiles, and respects ISSN matching & manual overrides", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    const catalogue = demoCatalogue();
    for (const [id, name] of [
      ["jds", "Journal of Demonstration Studies"],
      ["rer", "Review of Example Research"],
      ["eiq", "Example Interdisciplinary Quarterly"],
      ["uej", "Unindexed Example Journal"],
    ]) {
      item.database.raw.prepare("INSERT INTO journals (id,owner_user_id,name) VALUES (?,'owner',?)").run(id, name);
    }
    item.database.raw.prepare("INSERT INTO journals (id,owner_user_id,name,eissn) VALUES ('alias','owner','Alternate display name','0000-0002')").run();
    item.database.raw.prepare("INSERT INTO journals (id,owner_user_id,name,ranking_json) VALUES ('newer','owner','JDS',?)")
      .run(JSON.stringify({ provider: "JCR", dataYear: 2025, retrievedAt: "2026-02-01", quartile: "Q2" }));
    item.database.raw.prepare("INSERT INTO journals (id,owner_user_id,name,ranking_json) VALUES ('manual','owner','RER',?)")
      .run(JSON.stringify({ provider: "manual", dataYear: 2025, quartile: "Q4" }));

    assert.equal(repairVerifiedJournalMetadata(item.database, "owner", catalogue), 5);
    const read = (id: string) => {
      const row = item.database.raw.prepare("SELECT indexing_json,ranking_json,issn FROM journals WHERE id=?").get(id) as {indexing_json:string;ranking_json:string;issn:string};
      return { indexes: JSON.parse(row.indexing_json), ranking: JSON.parse(row.ranking_json), parsed: parseJournalRanking(row.ranking_json, row.indexing_json), issn: row.issn };
    };
    assert.deepEqual(read("jds").indexes, ["SSCI", "AHCI"]);
    assert.equal(read("jds").ranking.categories[1].jifQuartile, null);
    assert.deepEqual(read("rer").parsed?.quartiles, ["Q1", "Q2"]);
    assert.equal(read("rer").ranking.categories[1].edition, "SCIE");
    assert.deepEqual(read("eiq").parsed?.quartiles, ["Q2", "Q3"]);
    assert.equal(read("uej").issn, "0000-0007");
    assert.equal(read("uej").parsed, null);
    assert.equal(read("alias").ranking.categoryRank, "105/172");
    assert.equal(read("newer").ranking.quartile, "Q2");
    assert.equal(read("manual").ranking.provider, "manual");

    assert.equal(repairVerifiedJournalMetadata(item.database, "owner", catalogue), 0);
    // A corrupted index list must be repaired even if ranking_json is unchanged.
    item.database.raw.prepare("UPDATE journals SET indexing_json='[\"AHCI\"]' WHERE id='jds'").run();
    assert.equal(repairVerifiedJournalMetadata(item.database, "owner", catalogue), 1);
  } finally { item.database.close(); rmSync(item.directory, { recursive: true, force: true }); }
});

test("ScholarOne session-timeout pages trigger LOGIN_REQUIRED and reCAPTCHA footers do not abort silent login", () => {
  const timeoutPage: CapturedPage = {
    platform: "scholarone",
    pageUrl: "https://mc.manuscriptcentral.com/demo_s1",
    pageTitle: "ScholarOne Manuscripts",
    pageText: "Your session has timed out due to inactivity. Please log in again to continue.",
    tables: [], links: [], blocks: [], capturedAt: new Date(0).toISOString(),
    loginSignals: { passwordField: false, loginText: true, authenticatedText: false, researchSquareUserApi: null },
  };
  assert.equal(authenticationState(timeoutPage), "LOGIN_REQUIRED");
  assert.equal(HUMAN_VERIFICATION_PATTERN.test("This site is protected by reCAPTCHA and the Google Privacy Policy applies."), false);
  assert.equal(HUMAN_VERIFICATION_PATTERN.test("Please complete the CAPTCHA to continue"), true);
  assert.equal(HUMAN_VERIFICATION_PATTERN.test("Verify that you are human"), true);
});

test("ScholarOne background sync reuses the single authenticated entry capture and keeps sessions off bare login roots", () => {
  const connectorSource = readFileSync(path.join(process.cwd(), "desktop/main/connectors/authenticated-browser-connector.ts"), "utf8");
  const sessionSource = readFileSync(path.join(process.cwd(), "desktop/main/browser-session-manager.ts"), "utf8");
  assert.match(connectorSource, /Reuse the single authenticated landing capture/);
  assert.match(sessionSource, /sameScholarOneSite/);
  assert.match(sessionSource, /HUMAN_VERIFICATION_PATTERN\.test/);
  assert.match(sessionSource, /dispatchTrustedPageClick\(window\.webContents, x, y\)/);
});

test("updating a saved password preserves the existing username, supports clearing credentials, and prevents interactive autofill fights", () => {
  const managerSource = readFileSync(path.join(process.cwd(), "desktop/main/connector-manager.ts"), "utf8");
  const sessionSource = readFileSync(path.join(process.cwd(), "desktop/main/browser-session-manager.ts"), "utf8");
  const uiSource = readFileSync(path.join(process.cwd(), "app/tracker-app.tsx"), "utf8");
  assert.match(managerSource, /existing\?\.username/);
  assert.match(managerSource, /if \(clearCredentials\)/);
  assert.match(sessionSource, /credentialFilledPages/);
  assert.match(sessionSource, /passwordInputs\.length > 1/);
  assert.match(uiSource, /if \(ok\) setEditingId\(null\)/);
  assert.match(uiSource, /name="clearCredentials"/);
});

test("SNAPP account-wide sync skips rejected, withdrawn, published, and archived manuscripts while keeping active and new URLs", async () => {
  const item = fixture();
  try {
    await prepare(item.database);
    await item.database.prepare("INSERT INTO submission_platforms (id, key, name) VALUES (?, ?, ?)")
      .bind("snapp-platform", "snapp", "Springer Nature SNAPP").run();
    await item.database.prepare("INSERT INTO journals (id, owner_user_id, name, submission_platform_id) VALUES (?, ?, ?, ?)")
      .bind("journal", "owner", "Example Interdisciplinary Communications", "snapp-platform").run();

    const activeUuid = "11111111-1111-4111-8111-111111111111";
    const rejectedUuid = "22222222-2222-4222-8222-222222222222";
    const withdrawnUuid = "33333333-3333-4333-8333-333333333333";
    const publishedUuid = "44444444-4444-4444-8444-444444444444";
    const archivedUuid = "55555555-5555-4555-8555-555555555555";
    const brandNewUuid = "66666666-6666-4666-8666-666666666666";

    const fixtures = [
      [activeUuid, "UNDER_REVIEW", 0],
      [rejectedUuid, "REJECTED", 0],
      [withdrawnUuid, "WITHDRAWN", 0],
      [publishedUuid, "PUBLISHED", 0],
      [archivedUuid, "UNDER_REVIEW", 1],
    ] as const;
    for (const [index, [uuid, status, archived]] of fixtures.entries()) {
      await item.database.prepare("INSERT INTO manuscripts (id, owner_user_id, internal_reference, title) VALUES (?, ?, ?, ?)")
        .bind(`paper-${index}`, "owner", `REF-${index}`, `Paper ${index}`).run();
      await item.database.prepare(`INSERT INTO submissions
        (id, owner_user_id, manuscript_id, journal_id, submission_platform_id, tracking_url, current_normalized_status, archived)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(`sub-${index}`, "owner", `paper-${index}`, "journal", "snapp-platform",
          `https://submission.springernature.com/submission-details/${uuid}`, status, archived).run();
    }

    const repository = new AccountRepository(item.database, "owner");
    const account = repository.listAccounts().find((entry) => entry.platformKey === "snapp");
    assert.ok(account);
    repository.replaceAccountTargets(account.id, "snapp", [
      ...fixtures.map(([uuid]) => `https://submission.springernature.com/submission-details/${uuid}`),
      `https://submission.springernature.com/submission-details/${brandNewUuid}`,
    ]);

    const { activeUrls, skippedTerminalCount } = repository.listActiveSnappTargetUrls(account.id);
    assert.equal(skippedTerminalCount, 4);
    assert.deepEqual(activeUrls, [
      `https://submission.springernature.com/submission-details/${activeUuid}`,
      `https://submission.springernature.com/submission-details/${brandNewUuid}`,
    ]);
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("storage maintenance removes orphan partitions and trims oversized caches without touching active Cookies or Local Storage", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "submission-manager-maint-"));
  try {
    const partRoot = path.join(dir, "Partitions");
    const activeDir = path.join(partRoot, "submission-manager-account-active");
    const orphanDir = path.join(partRoot, "submission-manager-account-orphan");
    const foreignDir = path.join(partRoot, "unrelated-partition");

    mkdirSync(path.join(activeDir, "Code Cache"), { recursive: true });
    mkdirSync(path.join(activeDir, "Cache"), { recursive: true });
    mkdirSync(path.join(activeDir, "Local Storage"), { recursive: true });
    mkdirSync(path.join(orphanDir, "Code Cache"), { recursive: true });
    mkdirSync(foreignDir, { recursive: true });

    writeFileSync(path.join(activeDir, "Code Cache", "v8.bin"), Buffer.alloc(16_000, 1));
    writeFileSync(path.join(activeDir, "Cache", "asset.bin"), Buffer.alloc(4_000, 2));
    writeFileSync(path.join(activeDir, "Cookies"), "AUTH_COOKIE_KEEP");
    writeFileSync(path.join(activeDir, "Local Storage", "session.ldb"), "TOKEN_KEEP");
    writeFileSync(path.join(orphanDir, "Code Cache", "old.bin"), Buffer.alloc(8_000, 3));
    writeFileSync(path.join(foreignDir, "keep.txt"), "FOREIGN_KEEP");

    const summary = await maintainPartitionStorage(dir, ["persist:submission-manager-account-active"], { maxCacheBytes: 4_096 });
    assert.equal(summary.removedOrphanPartitions, 1);
    assert.equal(summary.trimmedCachePartitions, 1);
    assert.ok(summary.reclaimedBytes >= 28_000);

    assert.equal(existsSync(orphanDir), false);
    assert.equal(readFileSync(path.join(foreignDir, "keep.txt"), "utf8"), "FOREIGN_KEEP");

    assert.equal(existsSync(path.join(activeDir, "Code Cache")), false);
    assert.equal(existsSync(path.join(activeDir, "Cache")), false);
    assert.equal(readFileSync(path.join(activeDir, "Cookies"), "utf8"), "AUTH_COOKIE_KEEP");
    assert.equal(readFileSync(path.join(activeDir, "Local Storage", "session.ldb"), "utf8"), "TOKEN_KEEP");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("pruneSyncLogs retains recent logs per account and desktop schema indexes owner log queries", async () => {
  const item = fixture();
  try {
    for (const statement of runtimeSchemaStatements) await item.database.prepare(statement).run();
    ensureDesktopSchema(item.database);
    const indexes = item.database.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'sync_logs'")
      .all() as Array<{ name: string }>;
    assert.ok(indexes.some((idx) => idx.name === "idx_sync_logs_owner_time"));

    await item.database.prepare("INSERT INTO users (id, host_user_id, email, display_name) VALUES (?, ?, ?, ?)")
      .bind("owner", "local", "r@example.edu", "Researcher").run();
    const repo = new AccountRepository(item.database, "owner");
    const acc = repo.createAccount({
      platformKey: "scholarone", label: "Demo Open Quarterly", loginUrl: "https://mc.manuscriptcentral.com/demo_open",
    });

    const insertLog = item.database.raw.prepare(`INSERT INTO sync_logs
      (id, owner_user_id, platform_account_id, connector_key, started_at, finished_at, outcome)
      VALUES (?, 'owner', ?, 'scholarone', ?, ?, 'SUCCESS')`);
    for (let i = 0; i < 65; i += 1) {
      insertLog.run(`log-acc-${i}`, acc.id, 1_700_000_000 + i * 60, 1_700_000_010 + i * 60);
    }
    for (let i = 0; i < 30; i += 1) {
      insertLog.run(`log-orphan-${i}`, null, 1_700_000_000 + i * 60, 1_700_000_010 + i * 60);
    }

    const result = pruneSyncLogs(item.database, "owner", { keepPerAccount: 40, keepOrphanLogs: 10, vacuumThreshold: 1000 });
    assert.equal(result.prunedRows, 45);
    assert.equal(result.remainingRows, 50);
    const logs = repo.listLogs(acc.id);
    assert.equal(logs.length, 40);
    assert.equal(logs[0]?.id, "log-acc-64");
    item.database.close();
  } finally { rmSync(item.directory, { recursive: true, force: true }); }
});

test("2026 Xinrui partition metadata parses cleanly, never pollutes JCR quartiles, renders in workbench cells, and applies local catalogue tiers", async () => {
  const xinruiOnly = parseJournalRanking(JSON.stringify({
    provider: "Journal Citation Reports", jif: null, quartile: null,
    xinrui: { year: 2026, tier: 2, category: "示例大类二", categoryEn: "Example Discipline B", top: true, subcategories: [{ name: "示例小类二", tier: 2 }] },
  }));
  assert.ok(xinruiOnly);
  assert.deepEqual(xinruiOnly.quartiles, []);
  assert.equal(xinruiOnly.label, "新锐2区 Top");
  assert.equal(xinruiOnly.xinrui?.tier, 2);
  assert.equal(xinruiOnly.xinrui?.top, true);
  assert.equal(xinruiOnly.xinrui?.category, "示例大类二");

  const emptyRow = { current: { journalName: "Unindexed Example Journal" }, journalRanking: null } as Parameters<typeof paperTableCell>[1];
  assert.equal(renderToStaticMarkup(paperTableCell("xinrui", emptyRow)), "<b>—</b><small>2026 新锐未收录</small>");
  const topRow = { current: { journalName: "Journal of Demonstration Studies" }, journalRanking: xinruiOnly } as Parameters<typeof paperTableCell>[1];
  const topHtml = renderToStaticMarkup(paperTableCell("xinrui", topRow));
  assert.match(topHtml, /xinrui-badge t2">2区<\/b>/);
  assert.match(topHtml, /xinrui-top-pill">Top<\/em>/);
  assert.match(topHtml, /<small[^>]*>示例大类二<\/small>/);

  const item = fixture();
  try {
    await prepare(item.database);
    const samples: Array<[string, string, number | null, string | null, boolean | null]> = [
      ["jds", "Journal of Demonstration Studies", 1, "示例大类一", true],
      ["rer", "Review of Example Research", 2, "示例大类二", true],
      ["eiq", "Example Interdisciplinary Quarterly", 3, "示例大类三", false],
      ["uej", "Unindexed Example Journal", null, null, null],
    ];
    for (const [id, name] of samples) {
      item.database.raw.prepare("INSERT INTO journals (id, owner_user_id, name) VALUES (?, 'owner', ?)").run(id, name);
    }
    assert.equal(repairVerifiedJournalMetadata(item.database, "owner", demoCatalogue()), samples.length);
    for (const [id, , expectedTier, expectedCategory, expectedTop] of samples) {
      const row = item.database.raw.prepare("SELECT indexing_json, ranking_json FROM journals WHERE id = ?")
        .get(id) as { indexing_json: string; ranking_json: string };
      const parsed = parseJournalRanking(row.ranking_json, row.indexing_json);
      if (expectedTier === null) {
        assert.equal(parsed, null);
      } else {
        assert.equal(parsed?.xinrui?.year, 2026);
        assert.equal(parsed?.xinrui?.tier, expectedTier);
        assert.equal(parsed?.xinrui?.category, expectedCategory);
        assert.equal(parsed?.xinrui?.top, expectedTop);
        assert.ok((parsed?.xinrui?.subcategories?.length ?? 0) >= 1);
      }
    }
    const stats = buildXinruiStatistics({
      submissions: [
        { id: "s1", journalId: "j1" },
        { id: "s2", journalId: "j2" },
        { id: "s3", journalId: "j3" },
      ],
      paperStates: [
        { manuscriptId: "p1", currentSubmissionId: "s1", active: true, archived: false, normalizedStatus: "UNDER_REVIEW" },
        { manuscriptId: "p2", currentSubmissionId: "s2", active: false, archived: false, normalizedStatus: "PUBLISHED" },
        { manuscriptId: "p3", currentSubmissionId: "s3", active: false, archived: false, normalizedStatus: "REJECTED" },
      ],
      journals: [
        { id: "j1", ranking: { xinrui: { year: 2026, tier: 1, category: "示例大类一", top: true } } },
        { id: "j2", ranking: { xinrui: { year: 2026, tier: 3, category: "示例大类三", top: false } } },
        { id: "j3", ranking: { xinrui: { year: 2026, tier: 2, category: "示例大类二", top: true } } },
      ],
    } as unknown as DashboardData);
    assert.deepEqual(stats.tiers.find((t) => t.tier === 1), { tier: 1, papers: 1, activePapers: 1, acceptedPapers: 0 });
    assert.deepEqual(stats.tiers.find((t) => t.tier === 2), { tier: 2, papers: 0, activePapers: 0, acceptedPapers: 0 });
    assert.deepEqual(stats.tiers.find((t) => t.tier === 3), { tier: 3, papers: 1, activePapers: 0, acceptedPapers: 1 });
    assert.deepEqual(stats.top, { papers: 1, activePapers: 1, acceptedPapers: 0 });
  } finally { item.database.close(); rmSync(item.directory, { recursive: true, force: true }); }
});

test("JCR metadata cells render aligned IF pills and multi-category ranks cleanly", () => {
  const withJif = {
    current: { journalName: "Journal of Demonstration Studies" },
    journalRanking: { label: "Q1", quartiles: ["Q1"], indexes: ["SSCI"], year: 2026, score: null, source: null, jif: 4.3, category: "Example Social Science", categoryRank: "61/760" },
  } as Parameters<typeof paperTableCell>[1];
  const jcrHtml = renderToStaticMarkup(paperTableCell("jcr", withJif));
  assert.match(jcrHtml, /jcr-badge q1">Q1<\/b>/);
  assert.match(jcrHtml, /jif-pill">IF 4\.3<\/em>/);
  assert.match(jcrHtml, /<small[^>]*>SSCI<\/small>/);
});

test("Editorial Manager mainpage.html welcome shell triggers LOGIN_REQUIRED, waits for iframe#content, and supports input[type=button] Author Login", () => {
  const demoMainPage: CapturedPage = {
    platform: "editorial-manager",
    pageUrl: "https://www.editorialmanager.com/demoem/default2.aspx",
    pageTitle: "Editorial Manager®",
    pageText: "Home\nSubmit a Manuscript\nAbout\nHelp\nWelcome to Editorial Manager®, the online submission and review system for Journal of Demonstration Studies.\nLOGIN\nRegister",
    tables: [],
    links: [
      { text: "Home", href: "https://www.editorialmanager.com/demoem/mainpage.html" },
      { text: "LOGIN", href: "https://www.editorialmanager.com/demoem/login.asp" },
      { text: "Register", href: "https://www.editorialmanager.com/demoem/preRegistration.asp" },
    ],
    blocks: [],
    capturedAt: new Date(0).toISOString(),
    loginSignals: { passwordField: false, loginText: true, authenticatedText: false, researchSquareUserApi: null },
  };
  assert.equal(authenticationState(demoMainPage), "LOGIN_REQUIRED");

  const demoLoginLinkOnly: CapturedPage = {
    ...demoMainPage,
    pageText: "Home\nSubmit a Manuscript\nLOGIN",
    links: [{ text: "LOGIN", href: "https://www.editorialmanager.com/demoem/login.asp" }],
  };
  assert.equal(authenticationState(demoLoginLinkOnly), "LOGIN_REQUIRED");

  const demoSessionExpired: CapturedPage = {
    ...demoMainPage,
    pageText: "Your session has expired. Please log in again.",
    links: [],
  };
  assert.equal(authenticationState(demoSessionExpired), "LOGIN_REQUIRED");

  const demoOuterShellOnly: CapturedPage = {
    ...demoMainPage,
    pageText: "Home\nSubmit a Manuscript\nAbout\nHelp",
    links: [{ text: "Home", href: "https://www.editorialmanager.com/demoem/mainpage.html" }],
    loginSignals: { passwordField: false, loginText: false, authenticatedText: false, researchSquareUserApi: null },
  };
  assert.equal(authenticationState(demoOuterShellOnly), "AUTHENTICATION_FAILED");

  const rsUnauthenticated: CapturedPage = {
    platform: "research-square",
    pageUrl: "https://www.researchsquare.com/home",
    pageTitle: "Research Square",
    pageText: "Log in to view your dashboard",
    tables: [], links: [], blocks: [], capturedAt: new Date(0).toISOString(),
    loginSignals: { passwordField: false, loginText: true, authenticatedText: false, researchSquareUserApi: false },
  };
  assert.equal(authenticationState(rsUnauthenticated), "LOGIN_REQUIRED");

  const sessionSource = readFileSync(path.join(process.cwd(), "desktop/main/browser-session-manager.ts"), "utf8");
  const connectorSource = readFileSync(path.join(process.cwd(), "desktop/main/connectors/authenticated-browser-connector.ts"), "utf8");
  const managerSource = readFileSync(path.join(process.cwd(), "desktop/main/connector-manager.ts"), "utf8");
  assert.match(sessionSource, /pendingContentFrame/);
  assert.match(sessionSource, /if \(platform === "editorial-manager"\)/);
  assert.match(sessionSource, /if \(platform === "research-square"\)/);
  assert.match(sessionSource, /input\[type=button\]/);
  assert.match(sessionSource, /#traditionalLoginCollapsible/);
  assert.match(connectorSource, /forceReload: true/);
  assert.match(connectorSource, /authDiagnostics\(/);
  assert.match(managerSource, /errorMessage: errorText, metadata: result\.metadata/);
});
