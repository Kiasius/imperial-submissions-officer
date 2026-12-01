import { env } from "cloudflare:workers";
import { ACTIVE_STATUSES, STATUS_LABELS } from "../statuses";
import { parseJournalRanking, parseJournalVerificationNote, type JournalRanking } from "../journal-ranking";
import { journalReviewTimes, type JournalReviewTime } from "../journal-review-times";
import { saveSubmissionFollowUp, type FollowUpInput } from "./follow-ups";
import type { NormalizedStatus } from "../../db/schema";
import { runtimeSchemaStatements } from "./runtime-schema";
import { detectPlatform } from "../tracking/platform-detection";
import {
  inspectPublicTrackingUrl,
  TrackingInspectionError,
  validatePublicTrackingUrl,
  type PublicTrackingInspection,
} from "../tracking/public-inspection";
import {
  connectEditorialManagerAccount,
  discoverEditorialManagerAccountSubmissions,
  inspectEditorialManagerSubmission,
  shouldAutoApplyEditorialManagerStatus,
  type EditorialManagerInspection,
  type EditorialManagerSession,
} from "../tracking/editorial-manager-adapter";
import {
  connectScholarOneAccount,
  discoverScholarOneAccountSubmissions,
  parseScholarOneDate,
  type ScholarOneSubmissionCandidate,
  type ScholarOneSession,
} from "../tracking/scholarone-adapter";
import { parseBrowserScan, parseBrowserScanPayload } from "../tracking/browser-scan";
import {
  connectSnappAccount,
  inspectSnappSubmissionWithAccount,
  type SnappAccountInspection,
  type SnappAccountSession,
} from "../tracking/snapp-adapter";
import { decryptSecret, encryptSecret } from "./secret-crypto";
import { TrackingUnavailableError } from "../tracking/types";
import {
  canonicalPlatformManuscriptId,
  orderedManuscriptPair,
  paperTitleSimilarity,
  normalizePaperTitle,
  platformSubmissionIdentity,
  samePlatformSubmissionId,
  scholarOneRevisionNumber,
} from "../submission-identity";
import { sameJournalWorkflowEvent } from "../status-event-identity";
import type { ParsedResearchSquareScan, ResearchSquareRecord } from "../tracking/research-square";
import type { ParsedSsrnScan } from "../tracking/ssrn";
import { normalizePublicStatus } from "../tracking/status-normalizer";
import { remapImportedUserReference } from "./import-identity";

export type Owner = { id: string; hostUserId: string; email: string; displayName: string };

export type TrackingCheckResult = {
  ok: boolean;
  outcome: string;
  message: string;
  runId: string;
  platformName: string | null;
  detectedRawStatus: string | null;
  detectedNormalizedStatus: string | null;
  changeDetected: boolean;
};

export type DashboardSubmission = {
  id: string;
  manuscriptId: string;
  manuscriptTitle: string;
  manuscriptReference: string;
  journalId: string;
  journalName: string;
  journalShortName: string | null;
  platformKey: string | null;
  platformName: string | null;
  siteKey: string | null;
  externalSubmissionId: string | null;
  trackingUrl: string | null;
  submittedAt: number | null;
  rawStatus: string;
  normalizedStatus: NormalizedStatus;
  confidence: string;
  statusSince: number;
  websiteStatusAt: number | null;
  statusDate: number | null;
  statusDateSource: "JOURNAL" | "HISTORY" | "SUBMISSION" | "INFERRED";
  manualFields: string[];
  lastCheckedAt: number | null;
  adapterStatus: string;
  deadlineId: string | null;
  deadlineAt: number | null;
  revisionType: string | null;
  archived: boolean;
  trackingMode: "PUBLIC_URL" | "ACCOUNT_SESSION" | "BROWSER_SESSION" | "MANUAL";
  trackingIntervalMinutes: number;
  trackingEnabled: boolean;
  automaticTrackingAvailable: boolean;
  automaticTrackingConfigured: boolean;
  assistedTrackingAvailable: boolean;
  trackingCapabilityReason: string;
  trackingCredentialId: string | null;
  trackingCredentialLabel: string | null;
  tracking: {
    runId: string;
    outcome: string;
    checkedAt: number;
    error: string | null;
    diagnosticCode: string | null;
    detectedRawStatus: string | null;
    detectedNormalizedStatus: string | null;
    detectedStatusDate: string | null;
    platformKey: string | null;
    platformName: string | null;
    pageTitle: string | null;
    finalUrl: string | null;
    loginRequired: boolean;
  } | null;
};

export type DashboardData = {
  owner: Owner;
  orcid: { configured: boolean; connected: boolean; id: string | null; displayName: string | null };
  submissions: DashboardSubmission[];
  manuscripts: Array<{ id: string; title: string; reference: string; status: string; currentSubmissionId: string | null; currentSubmissionManuallySelected: boolean; doi: string | null; preprintDoi: string | null; archived: boolean; submissionCount: number; manualFields: string[] }>;
  paperStates: Array<{
    manuscriptId: string;
    currentSubmissionId: string | null;
    normalizedStatus: NormalizedStatus;
    rawStatus: string;
    statusDate: number | null;
    active: boolean;
    archived: boolean;
    reason: string;
  }>;
  journals: Array<{ id: string; name: string; shortName: string | null; issn?: string | null; eissn?: string | null; platform: string | null; platformKey: string | null; submissionUrl: string | null; siteKey: string | null; ranking: JournalRanking | null; rankingNote?: string | null; reviewTimes?: JournalReviewTime[]; archived: boolean; submissionCount: number }>;
  credentials: Array<{
    id: string;
    label: string;
    platformKey: string;
    platformName: string;
    kind: string;
    expiresAt: number | null;
    lastUsedAt: number | null;
  }>;
  sourceConnections: Array<{ id: string; platformKey: string; label: string; dashboardUrl: string | null; lastScannedAt: number | null; lastError: string | null }>;
  externalSourceRecords: Array<{ id: string; platformKey: string; externalKey: string; manuscriptId: string | null; submissionId: string | null; title: string; journalName: string | null; detailUrl: string; currentRawStatus: string | null; latestProgress: string | null; matchConfidence: string; matchMethod: string | null; lastSeenAt: number }>;
  paperEvents: Array<{ id: string; manuscriptId: string; submissionId: string | null; occurredAt: number; type: string; title: string; notes: string | null; source: string }>;
  history: Array<{
    id: string;
    submissionId: string;
    occurredAt: number;
    statusAt: number | null;
    statusDateSource: "JOURNAL" | "MANUAL" | "SUBMISSION" | "INFERRED";
    detectedAt: number;
    lastDetectedAt: number;
    observationCount: number;
    rawStatus: string;
    normalizedStatus: string;
    notes: string | null;
    source: string;
    manualFields: string[];
    manuscriptTitle: string;
    journalName: string;
  }>;
  notifications: Array<{ id: string; submissionId: string | null; type: string; title: string; body: string; createdAt: number }>;
  duplicateSuggestions: Array<{
    leftManuscriptId: string;
    rightManuscriptId: string;
    leftTitle: string;
    rightTitle: string;
    similarity: number;
    reason: string;
    leftLatest: { journalName: string; status: string; statusDate: number | null } | null;
    rightLatest: { journalName: string; status: string; statusDate: number | null } | null;
  }>;
  summary: { total: number; papers: number; active: number; revision: number; accepted: number; rejected: number; archived: number; attention: number };
};


type D1Row = Record<string, unknown>;

function db(): D1Database {
  if (!env.DB) throw new Error("Database binding is unavailable.");
  return env.DB;
}

const initializedSchemaDatabases = new WeakSet<object>();
const pendingSchemaInitializations = new WeakMap<object, Promise<void>>();

export async function ensureRuntimeSchema(): Promise<void> {
  const database = db();
  if (initializedSchemaDatabases.has(database)) return;
  const inflight = pendingSchemaInitializations.get(database);
  if (inflight) return inflight;
  const run = ensureRuntimeSchemaInternal(database).then(() => {
    initializedSchemaDatabases.add(database);
    pendingSchemaInitializations.delete(database);
  }, (error) => {
    pendingSchemaInitializations.delete(database);
    throw error;
  });
  pendingSchemaInitializations.set(database, run);
  return run;
}

async function ensureRuntimeSchemaInternal(database: D1Database): Promise<void> {
  for (const statement of runtimeSchemaStatements) {
    await database.prepare(statement).run();
  }
  const columns = await database.prepare("PRAGMA table_info(tracking_sources)").all<{ name: string }>();
  if (!columns.results.some((column) => column.name === "credential_id")) {
    await database.prepare("ALTER TABLE tracking_sources ADD COLUMN credential_id TEXT REFERENCES tracking_credentials(id) ON DELETE SET NULL").run();
  }
  const journalColumns = await database.prepare("PRAGMA table_info(journals)").all<{ name: string }>();
  if (!journalColumns.results.some((column) => column.name === "archived")) {
    await database.prepare("ALTER TABLE journals ADD COLUMN archived INTEGER NOT NULL DEFAULT 0").run();
  }
  const submissionColumns = await database.prepare("PRAGMA table_info(submissions)").all<{ name: string }>();
  if (!submissionColumns.results.some((column) => column.name === "website_status_at")) {
    await database.prepare("ALTER TABLE submissions ADD COLUMN website_status_at INTEGER").run();
  }
  if (!submissionColumns.results.some((column) => column.name === "platform_identity_key")) {
    await database.prepare("ALTER TABLE submissions ADD COLUMN platform_identity_key TEXT").run();
  }
  if (!submissionColumns.results.some((column) => column.name === "external_submission_aliases_json")) {
    await database.prepare("ALTER TABLE submissions ADD COLUMN external_submission_aliases_json TEXT NOT NULL DEFAULT '[]'").run();
  }
  const manuscriptColumns = await database.prepare("PRAGMA table_info(manuscripts)").all<{ name: string }>();
  if (!manuscriptColumns.results.some((column) => column.name === "doi")) {
    await database.prepare("ALTER TABLE manuscripts ADD COLUMN doi TEXT").run();
  }
  if (!manuscriptColumns.results.some((column) => column.name === "preprint_doi")) {
    await database.prepare("ALTER TABLE manuscripts ADD COLUMN preprint_doi TEXT").run();
  }
  if (!manuscriptColumns.results.some((column) => column.name === "current_submission_id")) {
    await database.prepare("ALTER TABLE manuscripts ADD COLUMN current_submission_id TEXT").run();
  }
  if (!manuscriptColumns.results.some((column) => column.name === "current_submission_manually_selected")) {
    await database.prepare("ALTER TABLE manuscripts ADD COLUMN current_submission_manually_selected INTEGER NOT NULL DEFAULT 0").run();
  }
  const eventColumns = await database.prepare("PRAGMA table_info(status_events)").all<{ name: string }>();
  if (!eventColumns.results.some((column) => column.name === "status_at")) {
    await database.prepare("ALTER TABLE status_events ADD COLUMN status_at INTEGER").run();
  }
  if (!eventColumns.results.some((column) => column.name === "detected_at")) {
    await database.prepare("ALTER TABLE status_events ADD COLUMN detected_at INTEGER").run();
  }
  if (!eventColumns.results.some((column) => column.name === "import_fingerprint")) {
    await database.prepare("ALTER TABLE status_events ADD COLUMN import_fingerprint TEXT").run();
  }
  if (!eventColumns.results.some((column) => column.name === "manually_edited")) {
    await database.prepare("ALTER TABLE status_events ADD COLUMN manually_edited INTEGER NOT NULL DEFAULT 0").run();
  }
  if (!eventColumns.results.some((column) => column.name === "status_date_source")) {
    await database.prepare("ALTER TABLE status_events ADD COLUMN status_date_source TEXT NOT NULL DEFAULT 'INFERRED'").run();
  }
  if (!eventColumns.results.some((column) => column.name === "last_detected_at")) {
    await database.prepare("ALTER TABLE status_events ADD COLUMN last_detected_at INTEGER").run();
  }
  if (!eventColumns.results.some((column) => column.name === "observation_count")) {
    await database.prepare("ALTER TABLE status_events ADD COLUMN observation_count INTEGER NOT NULL DEFAULT 1").run();
  }
  await database.prepare("UPDATE status_events SET detected_at = COALESCE(created_at, occurred_at) WHERE detected_at IS NULL").run();
  await database.prepare("UPDATE status_events SET last_detected_at = COALESCE(detected_at, created_at, occurred_at) WHERE last_detected_at IS NULL").run();
  await database.prepare("UPDATE status_events SET observation_count = 1 WHERE observation_count IS NULL").run();
  await database.prepare(`UPDATE status_events SET status_date_source = CASE
      WHEN confidence = 'MANUAL' OR source LIKE 'MANUAL%' OR manually_edited = 1 THEN 'MANUAL'
      WHEN status_at IS NOT NULL THEN 'JOURNAL'
      ELSE 'INFERRED' END
    WHERE status_date_source IS NULL OR status_date_source = ''`).run();
  await database.prepare(`UPDATE status_events SET status_at = occurred_at
    WHERE status_at IS NULL AND EXISTS (
      SELECT 1 FROM submissions s WHERE s.id = status_events.submission_id AND s.website_status_at = status_events.occurred_at
    )`).run();
  await database.prepare(`UPDATE submissions SET website_status_at = current_status_since
    WHERE website_status_at IS NULL AND current_status_confidence <> 'MANUAL'
    AND EXISTS (
      SELECT 1 FROM submission_platforms platform
      WHERE platform.id = submissions.submission_platform_id AND platform.key = 'editorial-manager'
    )`).run();
  await database.prepare("CREATE INDEX IF NOT EXISTS idx_submissions_platform_identity ON submissions(owner_user_id, platform_identity_key)").run();
  await ensureManualOverrideTriggers(database);
  await migrateLegacySubmissionIdentities(database);
  await migrateDerivedEditorialManagerDuplicates(database);
  await repairExistingDataModel(database);
  await repairPresentationData(database);
  await repairKnownAutomaticStatuses(database);
  await repairExistingStatusEventObservations(database);
  await repairVerboseLegacyStatusEvents(database);
  await repairManualAutomaticStatusEventDuplicates(database);
  await repairMissingCurrentPlatformStatusDates(database);
  await repairScholarOneCurrentStateByJournalDate(database);
  await repairScholarOneRevisionDraftOperationState(database);
  await repairScholarOneSubmittedRevisionChecklistState(database);
  await repairScholarOneArchiveOperationState(database);
  await repairScholarOneDeadlineMetadataState(database);
  await repairTaylorFrancisTimelineHeadings(database);
  await removeTaylorFrancisDeletedUploadTraces(database);
  await database.prepare("PRAGMA optimize").run();
}

async function removeTaylorFrancisDeletedUploadTraces(database: D1Database): Promise<void> {
  const migrationId = "taylor_francis_deleted_upload_trace_cleanup_v1";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;

  // Never hard-delete submissions or manuscripts based on status text.
  // Only softly archive demonstrably auto-imported, empty abandoned T&F
  // upload traces that have zero manual history, deadlines, correspondence,
  // or user edits, and record the migration marker atomically in one batch.
  const traces = await database.prepare(`SELECT s.id, s.owner_user_id
    FROM submissions s
    JOIN submission_platforms platform ON platform.id = s.submission_platform_id
    WHERE platform.key = 'taylor-francis'
      AND s.archived = 0
      AND lower(trim(s.current_raw_status)) = 'deleted'
      AND EXISTS (
        SELECT 1 FROM status_events auto_event
        WHERE auto_event.submission_id = s.id AND auto_event.detected_automatically = 1
      )
      AND NOT EXISTS (
        SELECT 1 FROM status_events manual_event
        WHERE manual_event.submission_id = s.id
          AND (manual_event.source = 'MANUAL' OR manual_event.detected_automatically = 0 OR manual_event.manually_edited = 1)
      )
      AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'SUBMISSION' AND override.entity_id = s.id
      )
      AND NOT EXISTS (SELECT 1 FROM deadlines d WHERE d.submission_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM editorial_messages em WHERE em.submission_id = s.id)
      AND NOT EXISTS (SELECT 1 FROM manuscript_events me WHERE me.submission_id = s.id AND me.source = 'MANUAL')`).all<{ id: string; owner_user_id: string }>();

  const ownerIds = [...new Set(traces.results.map((trace) => trace.owner_user_id))];
  const statements = [
    ...traces.results.map((trace) => database.prepare(
      "UPDATE submissions SET archived = 1, updated_at = unixepoch() WHERE id = ? AND archived = 0",
    ).bind(trace.id)),
    database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
      .bind(migrationId, JSON.stringify({ archivedSubmissions: traces.results.length })),
  ];
  await database.batch(statements);
  for (const ownerId of ownerIds) await refreshPaperProjections(database, ownerId);
}

async function repairKnownAutomaticStatuses(database: D1Database): Promise<void> {
  const migrationId = "known_automatic_status_cleanup_v2";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;

  // These labels are page chrome or progress badges rather than editorial
  // workflow events. They are removed only when automatically captured; user
  // corrections and manually entered events remain untouched.
  const removedNoise = await database.prepare(`DELETE FROM status_events
    WHERE detected_automatically = 1 AND manually_edited = 0 AND source = 'BROWSER_SCAN'
      AND (
        lower(trim(raw_status)) IN ('completed', 'in progress', 'sent back completed', 'sent back in progress')
        OR EXISTS (
          SELECT 1 FROM submissions s
          JOIN submission_platforms platform ON platform.id = s.submission_platform_id
          WHERE s.id = status_events.submission_id AND platform.key = 'scholarone'
            AND (lower(trim(status_events.raw_status)) LIKE 'adm:%'
              OR lower(trim(status_events.raw_status)) = 'contact journal'
              OR lower(trim(status_events.raw_status)) LIKE 'archiving completed%'
              OR lower(trim(status_events.raw_status)) LIKE 'archive completed%'
              OR lower(trim(status_events.raw_status)) = 'files archived')
        )
      )
      AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'STATUS_EVENT' AND override.entity_id = status_events.id
      )`).run();

  const automaticEvents = await database.prepare(`SELECT id, raw_status, normalized_status, source, status_at
    FROM status_events
    WHERE detected_automatically = 1 AND manually_edited = 0
      AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'STATUS_EVENT' AND override.entity_id = status_events.id
          AND override.field_name IN ('rawStatus', 'normalizedStatus')
      )`).all<{ id: string; raw_status: string; normalized_status: string; source: string; status_at: number | null }>();
  let normalizedEvents = 0;
  for (const event of automaticEvents.results) {
    const normalized = normalizePublicStatus(event.raw_status);
    if (normalized.normalizedStatus === "UNKNOWN" || normalized.normalizedStatus === event.normalized_status) continue;
    const changed = await database.prepare(`UPDATE status_events SET normalized_status = ?, confidence = ?, import_fingerprint = ?
      WHERE id = ?`)
      .bind(normalized.normalizedStatus, normalized.confidence,
        statusImportFingerprint(event.source, event.raw_status, normalized.normalizedStatus, event.status_at), event.id).run();
    normalizedEvents += changed.meta.changes ?? 0;
  }

  const automaticSubmissions = await database.prepare(`SELECT id, manuscript_id, current_raw_status, current_normalized_status
    FROM submissions
    WHERE NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'SUBMISSION' AND override.entity_id = submissions.id
          AND override.field_name IN ('rawStatus', 'normalizedStatus')
      )`).all<{ id: string; manuscript_id: string; current_raw_status: string; current_normalized_status: string }>();
  let normalizedSubmissions = 0;
  for (const submission of automaticSubmissions.results) {
    const normalized = normalizePublicStatus(submission.current_raw_status);
    if (normalized.normalizedStatus === "UNKNOWN" || normalized.normalizedStatus === submission.current_normalized_status) continue;
    const changed = await database.prepare(`UPDATE submissions SET current_normalized_status = ?, current_status_confidence = ?, updated_at = unixepoch()
      WHERE id = ?`)
      .bind(normalized.normalizedStatus, normalized.confidence, submission.id).run();
    normalizedSubmissions += changed.meta.changes ?? 0;
    await database.prepare(`UPDATE manuscripts SET current_status = ?, updated_at = unixepoch()
      WHERE id = ? AND current_submission_id = ?`)
      .bind(normalized.normalizedStatus, submission.manuscript_id, submission.id).run();
  }

  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({
      removedNoise: removedNoise.meta.changes ?? 0,
      normalizedEvents,
      normalizedSubmissions,
    })).run();
}

async function repairMissingCurrentPlatformStatusDates(database: D1Database): Promise<void> {
  // Older browser imports recorded the publisher's Submitted/Created date on
  // the Submission but left the matching current StatusEvent undated.  Repair
  // only that current event; assigning the submission date to every historical
  // stage would invent a false workflow. Explicit manual overrides are outside
  // this repair and continue to be protected by the database triggers below.
  await database.prepare(`UPDATE status_events SET
      status_at = COALESCE(
        (SELECT s.website_status_at FROM submissions s WHERE s.id = status_events.submission_id),
        (SELECT s.submitted_at FROM submissions s WHERE s.id = status_events.submission_id)
      ),
      occurred_at = COALESCE(
        (SELECT s.website_status_at FROM submissions s WHERE s.id = status_events.submission_id),
        (SELECT s.submitted_at FROM submissions s WHERE s.id = status_events.submission_id)
      ),
      status_date_source = CASE
        WHEN (SELECT s.website_status_at FROM submissions s WHERE s.id = status_events.submission_id) IS NOT NULL THEN 'JOURNAL'
        ELSE 'SUBMISSION'
      END
    WHERE status_at IS NULL
      AND detected_automatically = 1
      AND manually_edited = 0
      AND confidence <> 'MANUAL'
      AND EXISTS (
        SELECT 1 FROM submissions s
        JOIN submission_platforms platform ON platform.id = s.submission_platform_id
        WHERE s.id = status_events.submission_id
          AND platform.key IN ('scholarone', 'snapp')
          AND lower(s.current_raw_status) = lower(status_events.raw_status)
          AND s.current_normalized_status = status_events.normalized_status
          AND COALESCE(s.website_status_at, s.submitted_at) IS NOT NULL
      )
      AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'STATUS_EVENT' AND override.entity_id = status_events.id
          AND override.field_name = 'statusDate'
      )`).run();

  await database.prepare(`UPDATE submissions SET
      website_status_at = COALESCE(
        (SELECT e.status_at FROM status_events e
          WHERE e.submission_id = submissions.id
            AND lower(e.raw_status) = lower(submissions.current_raw_status)
            AND e.normalized_status = submissions.current_normalized_status
            AND e.status_at IS NOT NULL
          ORDER BY CASE e.status_date_source WHEN 'MANUAL' THEN 4 WHEN 'JOURNAL' THEN 3 WHEN 'SUBMISSION' THEN 2 ELSE 1 END DESC,
            e.status_at DESC LIMIT 1),
        submitted_at
      )
    WHERE website_status_at IS NULL
      AND COALESCE(submitted_at, (SELECT MAX(e.status_at) FROM status_events e WHERE e.submission_id = submissions.id)) IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM submission_platforms platform
        WHERE platform.id = submissions.submission_platform_id AND platform.key IN ('scholarone', 'snapp')
      )
      AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'SUBMISSION' AND override.entity_id = submissions.id
          AND override.field_name = 'statusDate'
      )`).run();
}

async function repairScholarOneCurrentStateByJournalDate(database: D1Database): Promise<void> {
  const migrationId = "scholarone_latest_journal_update_v1";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;

  const submissions = await database.prepare(`SELECT s.id, s.manuscript_id FROM submissions s
    JOIN submission_platforms platform ON platform.id = s.submission_platform_id
    WHERE platform.key = 'scholarone'
      AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'SUBMISSION' AND override.entity_id = s.id
          AND override.field_name IN ('rawStatus', 'normalizedStatus', 'statusDate')
      )`).all<{ id: string; manuscript_id: string }>();
  let repaired = 0;
  for (const submission of submissions.results) {
    const latest = await database.prepare(`SELECT raw_status, normalized_status, confidence, status_at
      FROM status_events
      WHERE submission_id = ? AND status_at IS NOT NULL AND normalized_status <> 'UNKNOWN'
        AND status_date_source IN ('JOURNAL', 'SUBMISSION')
      ORDER BY status_at DESC,
        CASE status_date_source WHEN 'JOURNAL' THEN 2 ELSE 1 END DESC,
        COALESCE(last_detected_at, detected_at, created_at) DESC
      LIMIT 1`).bind(submission.id).first<{
        raw_status: string;
        normalized_status: string;
        confidence: string;
        status_at: number;
      }>();
    if (!latest) continue;
    const changed = await database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?,
      current_status_confidence = ?, current_status_since = ?, website_status_at = ?, updated_at = updated_at
      WHERE id = ?`).bind(latest.raw_status, latest.normalized_status, latest.confidence,
      latest.status_at, latest.status_at, submission.id).run();
    repaired += changed.meta.changes ?? 0;
    await database.prepare(`UPDATE manuscripts SET current_status = ?, updated_at = updated_at
      WHERE id = ? AND current_submission_id = ?`)
      .bind(latest.normalized_status, submission.manuscript_id, submission.id).run();
  }
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ repaired })).run();
}

async function repairScholarOneRevisionDraftOperationState(database: D1Database): Promise<void> {
  const migrationId = "scholarone_revision_draft_operation_cleanup_v1";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;

  const affected = await database.prepare(`SELECT DISTINCT s.id, s.manuscript_id
    FROM submissions s
    JOIN submission_platforms platform ON platform.id = s.submission_platform_id
    JOIN status_events event ON event.submission_id = s.id
    WHERE platform.key = 'scholarone'
      AND lower(trim(event.raw_status)) IN ('a revision has been started', 'revision has been started',
        'a revision has been created', 'revision has been created')
      AND event.detected_automatically = 1 AND event.manually_edited = 0
      AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'STATUS_EVENT' AND override.entity_id = event.id
      )`).all<{ id: string; manuscript_id: string }>();

  const removed = await database.prepare(`DELETE FROM status_events
    WHERE id IN (
      SELECT event.id FROM status_events event
      JOIN submissions s ON s.id = event.submission_id
      JOIN submission_platforms platform ON platform.id = s.submission_platform_id
      WHERE platform.key = 'scholarone'
        AND lower(trim(event.raw_status)) IN ('a revision has been started', 'revision has been started',
          'a revision has been created', 'revision has been created')
        AND event.detected_automatically = 1 AND event.manually_edited = 0
        AND NOT EXISTS (
          SELECT 1 FROM manual_field_overrides override
          WHERE override.entity_type = 'STATUS_EVENT' AND override.entity_id = event.id
        )
    )`).run();

  let repaired = 0;
  for (const submission of affected.results) {
    const manualStatus = await database.prepare(`SELECT 1 AS present FROM manual_field_overrides
      WHERE entity_type = 'SUBMISSION' AND entity_id = ? AND field_name IN ('rawStatus', 'normalizedStatus', 'statusDate') LIMIT 1`)
      .bind(submission.id).first<{ present: number }>();
    if (manualStatus) continue;
    const latest = await database.prepare(`SELECT raw_status, normalized_status, confidence, status_at
      FROM status_events WHERE submission_id = ? AND normalized_status <> 'UNKNOWN'
      ORDER BY COALESCE(status_at, occurred_at, detected_at, created_at) DESC,
        CASE confidence WHEN 'EXACT' THEN 5 WHEN 'HIGH' THEN 4 WHEN 'MEDIUM' THEN 3 WHEN 'LOW' THEN 2 ELSE 1 END DESC,
        COALESCE(last_detected_at, detected_at, created_at) DESC LIMIT 1`)
      .bind(submission.id).first<{ raw_status: string; normalized_status: string; confidence: string; status_at: number | null }>();
    if (!latest) continue;
    const changed = await database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?,
      current_status_confidence = ?, current_status_since = COALESCE(?, current_status_since),
      website_status_at = COALESCE(?, website_status_at), updated_at = unixepoch() WHERE id = ?`)
      .bind(latest.raw_status, latest.normalized_status, latest.confidence, latest.status_at, latest.status_at, submission.id).run();
    repaired += changed.meta.changes ?? 0;
    await database.prepare(`UPDATE manuscripts SET current_status = ?, updated_at = unixepoch()
      WHERE id = ? AND current_submission_id = ?`)
      .bind(latest.normalized_status, submission.manuscript_id, submission.id).run();
  }
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ removed: removed.meta.changes ?? 0, repaired })).run();
}

async function repairScholarOneSubmittedRevisionChecklistState(database: D1Database): Promise<void> {
  const migrationId = "scholarone_submitted_revision_checklist_cleanup_v1";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;

  const affected = await database.prepare(`SELECT DISTINCT s.id, s.manuscript_id
    FROM submissions s
    JOIN submission_platforms platform ON platform.id = s.submission_platform_id
    JOIN status_events checklist ON checklist.submission_id = s.id
    WHERE platform.key = 'scholarone'
      AND lower(trim(checklist.raw_status)) = 'initial checklist'
      AND checklist.detected_automatically = 1 AND checklist.manually_edited = 0
      AND s.external_submission_aliases_json LIKE '%.R%'
      AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'SUBMISSION' AND override.entity_id = s.id
          AND override.field_name IN ('rawStatus', 'normalizedStatus', 'statusDate')
      )`).all<{ id: string; manuscript_id: string }>();

  let repaired = 0;
  let removedNoise = 0;
  for (const submission of affected.results) {
    const checklist = await database.prepare(`SELECT id, status_at, occurred_at
      FROM status_events WHERE submission_id = ? AND lower(trim(raw_status)) = 'initial checklist'
        AND detected_automatically = 1 AND manually_edited = 0
      ORDER BY COALESCE(status_at, occurred_at) DESC LIMIT 1`)
      .bind(submission.id).first<{ id: string; status_at: number | null; occurred_at: number }>();
    if (!checklist) continue;
    const revision = await database.prepare(`SELECT id FROM status_events
      WHERE submission_id = ? AND lower(trim(raw_status)) IN ('a revision has been submitted', 'revision has been submitted')
        AND detected_automatically = 1 AND manually_edited = 0
      ORDER BY COALESCE(last_detected_at, detected_at, created_at) DESC LIMIT 1`)
      .bind(submission.id).first<{ id: string }>();
    const statusAt = checklist.status_at ?? checklist.occurred_at;
    const rawStatus = revision ? "a revision has been submitted" : "Initial Checklist";
    if (revision) {
      await database.prepare(`UPDATE status_events SET normalized_status = 'REVISION_SUBMITTED', confidence = 'HIGH',
        status_at = ?, occurred_at = ?, status_date_source = 'JOURNAL' WHERE id = ?`)
        .bind(statusAt, statusAt, revision.id).run();
      const removed = await database.prepare(`DELETE FROM status_events WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM manual_field_overrides override
          WHERE override.entity_type = 'STATUS_EVENT' AND override.entity_id = status_events.id)`)
        .bind(checklist.id).run();
      removedNoise += removed.meta.changes ?? 0;
    } else {
      await database.prepare(`UPDATE status_events SET normalized_status = 'REVISION_SUBMITTED', confidence = 'MEDIUM',
        status_date_source = 'JOURNAL' WHERE id = ?`).bind(checklist.id).run();
    }
    const removedAdm = await database.prepare(`DELETE FROM status_events WHERE submission_id = ?
      AND lower(trim(raw_status)) LIKE 'adm:%' AND detected_automatically = 1 AND manually_edited = 0
      AND NOT EXISTS (SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'STATUS_EVENT' AND override.entity_id = status_events.id)`)
      .bind(submission.id).run();
    removedNoise += removedAdm.meta.changes ?? 0;
    const changed = await database.prepare(`UPDATE submissions SET current_raw_status = ?,
      current_normalized_status = 'REVISION_SUBMITTED', current_status_confidence = ?,
      current_status_since = ?, website_status_at = ?, updated_at = unixepoch() WHERE id = ?`)
      .bind(rawStatus, revision ? "HIGH" : "MEDIUM", statusAt, statusAt, submission.id).run();
    repaired += changed.meta.changes ?? 0;
    await database.prepare(`UPDATE manuscripts SET current_status = 'REVISION_SUBMITTED', updated_at = unixepoch()
      WHERE id = ? AND current_submission_id = ?`).bind(submission.manuscript_id, submission.id).run();
  }
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ repaired, removedNoise })).run();
}

async function repairScholarOneArchiveOperationState(database: D1Database): Promise<void> {
  const migrationId = "scholarone_archive_operation_cleanup_v1";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;

  const affected = await database.prepare(`SELECT s.id, s.manuscript_id FROM submissions s
    JOIN submission_platforms platform ON platform.id = s.submission_platform_id
    WHERE platform.key = 'scholarone'
      AND (lower(s.current_raw_status) LIKE 'archiving completed%'
        OR lower(s.current_raw_status) LIKE 'archive completed%'
        OR lower(s.current_raw_status) = 'files archived')
      AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'SUBMISSION' AND override.entity_id = s.id
          AND override.field_name IN ('rawStatus', 'normalizedStatus', 'statusDate')
      )`).all<{ id: string; manuscript_id: string }>();
  let repairedStatuses = 0;
  for (const submission of affected.results) {
    const editorial = await database.prepare(`SELECT raw_status, normalized_status, confidence, status_at
      FROM status_events
      WHERE submission_id = ?
        AND lower(raw_status) NOT LIKE 'archiving completed%'
        AND lower(raw_status) NOT LIKE 'archive completed%'
        AND lower(raw_status) <> 'files archived'
        AND lower(raw_status) NOT LIKE 'adm:%'
        AND lower(raw_status) <> 'contact journal'
      ORDER BY COALESCE(status_at, occurred_at) DESC,
        CASE status_date_source WHEN 'MANUAL' THEN 4 WHEN 'JOURNAL' THEN 3 WHEN 'SUBMISSION' THEN 2 ELSE 1 END DESC,
        COALESCE(last_detected_at, detected_at, created_at) DESC
      LIMIT 1`).bind(submission.id).first<{
        raw_status: string; normalized_status: string; confidence: string; status_at: number | null;
      }>();
    if (!editorial) continue;
    const changed = await database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?,
      current_status_confidence = ?, current_status_since = COALESCE(?, current_status_since),
      website_status_at = COALESCE(?, website_status_at), updated_at = unixepoch()
      WHERE id = ?`).bind(editorial.raw_status, editorial.normalized_status, editorial.confidence,
      editorial.status_at, editorial.status_at, submission.id).run();
    repairedStatuses += changed.meta.changes ?? 0;
    await database.prepare(`UPDATE manuscripts SET current_status = ?, updated_at = unixepoch()
      WHERE id = ? AND current_submission_id = ?`)
      .bind(editorial.normalized_status, submission.manuscript_id, submission.id).run();
  }

  const cleaned = await database.prepare(`UPDATE manuscripts SET
      title = trim(substr(title, 1, length(title) - length('Files Archived'))), updated_at = unixepoch()
    WHERE lower(title) LIKE '% files archived'
      AND NOT EXISTS (SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'MANUSCRIPT' AND override.entity_id = manuscripts.id
          AND override.field_name = 'title')`).run();
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ repairedStatuses, cleanedTitles: cleaned.meta.changes ?? 0 })).run();
}

async function repairScholarOneDeadlineMetadataState(database: D1Database): Promise<void> {
  const migrationId = "scholarone_deadline_metadata_cleanup_v1";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;

  const affected = await database.prepare(`SELECT s.id, s.manuscript_id FROM submissions s
    JOIN submission_platforms platform ON platform.id = s.submission_platform_id
    WHERE platform.key = 'scholarone'
      AND (lower(trim(s.current_raw_status)) LIKE 'due on:%'
        OR lower(trim(s.current_raw_status)) LIKE 'deadline:%'
        OR lower(trim(s.current_raw_status)) LIKE 'revision due:%'
        OR lower(trim(s.current_raw_status)) LIKE 'resubmission due:%')
      AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides override
        WHERE override.entity_type = 'SUBMISSION' AND override.entity_id = s.id
          AND override.field_name IN ('rawStatus', 'normalizedStatus', 'statusDate')
      )`).all<{ id: string; manuscript_id: string }>();

  let repairedStatuses = 0;
  for (const submission of affected.results) {
    const editorial = await database.prepare(`SELECT raw_status, normalized_status, confidence, status_at
      FROM status_events
      WHERE submission_id = ? AND normalized_status <> 'UNKNOWN'
        AND lower(raw_status) NOT LIKE 'due on:%'
        AND lower(raw_status) NOT LIKE 'deadline:%'
        AND lower(raw_status) NOT LIKE 'revision due:%'
        AND lower(raw_status) NOT LIKE 'resubmission due:%'
      ORDER BY COALESCE(status_at, occurred_at) DESC,
        CASE status_date_source WHEN 'MANUAL' THEN 4 WHEN 'JOURNAL' THEN 3 WHEN 'SUBMISSION' THEN 2 ELSE 1 END DESC,
        COALESCE(last_detected_at, detected_at, created_at) DESC
      LIMIT 1`).bind(submission.id).first<{
        raw_status: string; normalized_status: string; confidence: string; status_at: number | null;
      }>();
    if (!editorial) continue;
    const changed = await database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?,
      current_status_confidence = ?, current_status_since = COALESCE(?, current_status_since),
      website_status_at = COALESCE(?, website_status_at), updated_at = unixepoch()
      WHERE id = ?`).bind(editorial.raw_status, editorial.normalized_status, editorial.confidence,
      editorial.status_at, editorial.status_at, submission.id).run();
    repairedStatuses += changed.meta.changes ?? 0;
    await database.prepare(`UPDATE manuscripts SET current_status = ?, updated_at = unixepoch()
      WHERE id = ? AND current_submission_id = ?`)
      .bind(editorial.normalized_status, submission.manuscript_id, submission.id).run();
  }

  const removed = await database.prepare(`DELETE FROM status_events
    WHERE detected_automatically = 1 AND source = 'BROWSER_SCAN'
      AND (lower(trim(raw_status)) LIKE 'due on:%'
        OR lower(trim(raw_status)) LIKE 'deadline:%'
        OR lower(trim(raw_status)) LIKE 'revision due:%'
        OR lower(trim(raw_status)) LIKE 'resubmission due:%')
      AND EXISTS (
        SELECT 1 FROM submissions s
        JOIN submission_platforms platform ON platform.id = s.submission_platform_id
        WHERE s.id = status_events.submission_id AND platform.key = 'scholarone'
      )`).run();
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ repairedStatuses, removedDeadlineEvents: removed.meta.changes ?? 0 })).run();
}

async function repairTaylorFrancisTimelineHeadings(database: D1Database): Promise<void> {
  const migrationId = "taylor_francis_timeline_heading_cleanup_v1";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;
  // Earlier card parsing could associate a timeline date with the visual
  // section heading immediately above it. These exact headings are UI chrome,
  // never journal workflow states. Remove only automatic T&F browser events;
  // manual corrections and every substantive publisher status are preserved.
  const removed = await database.prepare(`DELETE FROM status_events
    WHERE detected_automatically = 1 AND source = 'BROWSER_SCAN'
      AND lower(trim(raw_status)) IN ('peer review', 'submission progress', 'timeline', 'history')
      AND EXISTS (
        SELECT 1 FROM submissions s
        JOIN submission_platforms platform ON platform.id = s.submission_platform_id
        WHERE s.id = status_events.submission_id AND platform.key = 'taylor-francis'
      )`).run();
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ removedHeadings: removed.meta.changes ?? 0 })).run();
}

async function ensureManualOverrideTriggers(database: D1Database): Promise<void> {
  const definitions = [
    ["submission_external_id", "submissions", "SUBMISSION", "external_submission_id", "externalSubmissionId", "TEXT"],
    ["submission_submitted_at", "submissions", "SUBMISSION", "submitted_at", "submittedAt", "INTEGER"],
    ["submission_journal", "submissions", "SUBMISSION", "journal_id", "journalId", "TEXT"],
    ["submission_tracking_url", "submissions", "SUBMISSION", "tracking_url", "trackingUrl", "TEXT"],
    ["submission_raw_status", "submissions", "SUBMISSION", "current_raw_status", "rawStatus", "TEXT"],
    ["submission_normalized_status", "submissions", "SUBMISSION", "current_normalized_status", "normalizedStatus", "TEXT"],
    ["submission_status_date", "submissions", "SUBMISSION", "website_status_at", "statusDate", "INTEGER"],
    ["submission_decision", "submissions", "SUBMISSION", "decision_type", "decisionType", "TEXT"],
    ["manuscript_title", "manuscripts", "MANUSCRIPT", "title", "title", "TEXT"],
    ["status_event_raw", "status_events", "STATUS_EVENT", "raw_status", "rawStatus", "TEXT"],
    ["status_event_normalized", "status_events", "STATUS_EVENT", "normalized_status", "normalizedStatus", "TEXT"],
    ["status_event_date", "status_events", "STATUS_EVENT", "status_at", "statusDate", "INTEGER"],
  ] as const;
  for (const [name, table, entityType, column, fieldName, cast] of definitions) {
    await database.prepare(`CREATE TRIGGER IF NOT EXISTS preserve_${name}
      AFTER UPDATE OF ${column} ON ${table}
      WHEN EXISTS (
        SELECT 1 FROM manual_field_overrides o
        WHERE o.entity_type = '${entityType}' AND o.entity_id = NEW.id AND o.field_name = '${fieldName}'
          AND CAST(NEW.${column} AS TEXT) IS NOT o.manual_value
      )
      BEGIN
        UPDATE manual_field_overrides SET automatic_value = CAST(NEW.${column} AS TEXT), updated_at = unixepoch()
          WHERE entity_type = '${entityType}' AND entity_id = NEW.id AND field_name = '${fieldName}';
        UPDATE ${table} SET ${column} = CAST((SELECT manual_value FROM manual_field_overrides
          WHERE entity_type = '${entityType}' AND entity_id = NEW.id AND field_name = '${fieldName}') AS ${cast})
          WHERE id = NEW.id;
      END`).run();
  }
}

async function repairExistingDataModel(database: D1Database): Promise<void> {
  const migrationId = "paper_state_and_journal_sites_v2";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;
  const repairedJournals = 0;
  let repairedStatusDates = 0;
  const undatedEvents = await database.prepare(`SELECT e.id, e.raw_status FROM status_events e
    JOIN submissions s ON s.id = e.submission_id WHERE e.status_at IS NULL`).all<{ id: string; raw_status: string }>();
  for (const event of undatedEvents.results) {
    const parsed = parseScholarOneDate(event.raw_status);
    if (!parsed) continue;
    const timestamp = unix(new Date(`${parsed}T12:00:00.000Z`));
    const changed = await database.prepare("UPDATE status_events SET status_at = ?, occurred_at = ? WHERE id = ? AND status_at IS NULL")
      .bind(timestamp, timestamp, event.id).run();
    repairedStatusDates += changed.meta.changes ?? 0;
  }
  await database.prepare(`UPDATE submissions SET submitted_at = COALESCE(submitted_at, (
      SELECT MIN(e.status_at) FROM status_events e WHERE e.submission_id = submissions.id AND e.status_at IS NOT NULL
    )) WHERE submitted_at IS NULL`).run();
  await database.prepare(`UPDATE submissions SET website_status_at = COALESCE(website_status_at, (
      SELECT e.status_at FROM status_events e WHERE e.submission_id = submissions.id AND e.status_at IS NOT NULL
      ORDER BY e.status_at DESC, e.detected_at DESC LIMIT 1
    )) WHERE website_status_at IS NULL`).run();
  await database.prepare(`UPDATE manuscripts SET title = trim(substr(title, 1, length(title) - length(' View Submission')))
    WHERE title LIKE '% View Submission' AND NOT EXISTS (
      SELECT 1 FROM manual_field_overrides o WHERE o.entity_type = 'MANUSCRIPT' AND o.entity_id = manuscripts.id AND o.field_name = 'title'
    )`).run();
  await database.prepare(`UPDATE manuscripts SET current_submission_id = (
      SELECT s.id FROM submissions s WHERE s.manuscript_id = manuscripts.id
      ORDER BY CASE WHEN s.current_normalized_status IN ('REJECTED', 'WITHDRAWN') THEN 1
          WHEN s.current_normalized_status = 'DRAFT' THEN 2 ELSE 3 END DESC,
        COALESCE(s.submitted_at, s.website_status_at, s.current_status_since, s.updated_at) DESC,
        COALESCE(s.website_status_at, s.current_status_since, s.updated_at) DESC, s.created_at DESC LIMIT 1
    ) WHERE current_submission_manually_selected = 0 OR current_submission_id IS NULL`).run();
  await database.prepare(`UPDATE manuscripts SET current_status = COALESCE((
      SELECT s.current_normalized_status FROM submissions s WHERE s.id = manuscripts.current_submission_id
    ), 'DRAFT'), updated_at = updated_at`).run();
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ repairedJournals, repairedStatusDates })).run();
}

async function repairPresentationData(database: D1Database): Promise<void> {
  const migrationId = "journal_and_title_cleanup_v3";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;
  const owners = await database.prepare("SELECT id FROM users").all<{ id: string }>();
  let cleanedTitles = 0;
  let consolidatedJournals = 0;
  for (const owner of owners.results) {
    const titleRows = await database.prepare(`SELECT id, title FROM manuscripts WHERE owner_user_id = ?
      AND (title LIKE '%&#%' OR title LIKE '%&amp;%' OR title LIKE '%&nbsp;%')`).bind(owner.id).all<{ id: string; title: string }>();
    for (const row of titleRows.results) {
      const cleaned = decodeStoredText(row.title);
      if (cleaned === row.title) continue;
      const changed = await database.prepare(`UPDATE manuscripts SET title = ?, updated_at = unixepoch() WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM manual_field_overrides o
          WHERE o.entity_type = 'MANUSCRIPT' AND o.entity_id = manuscripts.id AND o.field_name = 'title')`)
        .bind(cleaned, row.id).run();
      cleanedTitles += changed.meta.changes ?? 0;
    }
    await database.prepare(`UPDATE manuscripts SET internal_reference = 'SNAPP-' || substr(internal_reference, 4), updated_at = unixepoch()
      WHERE owner_user_id = ? AND internal_reference LIKE 'S1-%' AND EXISTS (
        SELECT 1 FROM submissions s JOIN submission_platforms p ON p.id = s.submission_platform_id
        WHERE s.manuscript_id = manuscripts.id AND p.key = 'snapp'
      )`).bind(owner.id).run();
    const journals = await database.prepare(`SELECT j.id, j.name, j.short_name, j.created_at,
      (SELECT COUNT(*) FROM submissions s WHERE s.journal_id = j.id) AS submission_count
      FROM journals j WHERE j.owner_user_id = ? AND j.archived = 0 ORDER BY j.created_at`)
      .bind(owner.id).all<{ id: string; name: string; short_name: string | null; created_at: number; submission_count: number }>();
    const groups = new Map<string, typeof journals.results>();
    for (const journal of journals.results) {
      const key = journal.name.trim().toLocaleLowerCase("en");
      groups.set(key, [...(groups.get(key) ?? []), journal]);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const ranked = group.slice().sort((left, right) => journalQualityScore(right) - journalQualityScore(left) || left.created_at - right.created_at);
      const keep = ranked[0];
      for (const duplicate of ranked.slice(1)) {
        const moved = await database.prepare(`UPDATE submissions SET journal_id = ?, updated_at = unixepoch()
          WHERE journal_id = ? AND owner_user_id = ? AND NOT EXISTS (
            SELECT 1 FROM manual_field_overrides o WHERE o.entity_type = 'SUBMISSION'
              AND o.entity_id = submissions.id AND o.field_name = 'journalId'
          )`).bind(keep.id, duplicate.id, owner.id).run();
        consolidatedJournals += moved.meta.changes ?? 0;
        await database.prepare("UPDATE journal_site_mappings SET journal_id = ?, updated_at = unixepoch() WHERE journal_id = ? AND owner_user_id = ?")
          .bind(keep.id, duplicate.id, owner.id).run();
        await database.prepare(`UPDATE journals SET archived = CASE WHEN EXISTS (
            SELECT 1 FROM submissions s WHERE s.journal_id = journals.id
          ) THEN archived ELSE 1 END,
          notes = CASE WHEN notes IS NULL OR notes = '' THEN 'Duplicate journal record retained after consolidation.' ELSE notes END,
          updated_at = unixepoch() WHERE id = ?`).bind(duplicate.id).run();
      }
    }
  }
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ cleanedTitles, consolidatedJournals })).run();
}

function journalQualityScore(journal: { short_name: string | null; submission_count: number }): number {
  const meaningfulShortName = Boolean(journal.short_name && journal.short_name.length <= 16 && !journal.short_name.includes("-"));
  return (meaningfulShortName ? 100 : 0) + journal.submission_count;
}

function decodeStoredText(value: string): string {
  return value
    .replace(/&#(x?[0-9a-f]+);?/gi, (_match, code: string) => {
      const numeric = code.toLowerCase().startsWith("x") ? Number.parseInt(code.slice(1), 16) : Number.parseInt(code, 10);
      try { return Number.isFinite(numeric) ? String.fromCodePoint(numeric) : " "; } catch { return " "; }
    })
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&quot;/gi, "\"").replace(/&#39;/gi, "'")
    .replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
}

export async function resolveOwner(request: Request): Promise<Owner> {
  const hostUserId = request.headers.get("x-authenticated-user-id");
  const email = request.headers.get("x-authenticated-user-email");
  const url = new URL(request.url);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if ((!hostUserId || !email) && !local) {
    throw new Response("Authentication required", { status: 401 });
  }

  const resolvedHostId = hostUserId ?? "local-development-owner";
  const resolvedEmail = email ?? "researcher@local.test";
  const encodedName = request.headers.get("x-authenticated-user-name");
  let displayName = "Researcher";
  if (encodedName) {
    try {
      displayName = decodeURIComponent(encodedName);
    } catch {
      displayName = resolvedEmail;
    }
  }
  const id = `usr_${await shortHash(resolvedHostId)}`;
  await db()
    .prepare(
      `INSERT INTO users (id, host_user_id, email, display_name)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET email = excluded.email, display_name = excluded.display_name, updated_at = unixepoch()`,
    )
    .bind(id, resolvedHostId, resolvedEmail, displayName)
    .run();
  return { id, hostUserId: resolvedHostId, email: resolvedEmail, displayName };
}

async function shortHash(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest).slice(0, 12), (value) => value.toString(16).padStart(2, "0")).join("");
}

function id(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function unix(date = new Date()) {
  return Math.floor(date.getTime() / 1000);
}

/**
 * Seeds a clearly labeled, 100% fictional first-run demo dataset once when a
 * desktop workspace starts completely empty. Existing non-empty workspaces are
 * never modified, and recording the marker in app_data_migrations guarantees
 * that once a user deletes the demo records they are never recreated.
 */
export async function seedTestEditionSample(owner: Owner, database: Pick<D1Database, "prepare" | "batch"> = db()): Promise<boolean> {
  const migrationId = `test_edition_sample_v1_${owner.id}`;
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return false;

  const existing = await database.prepare(`
    SELECT
      (SELECT COUNT(*) FROM manuscripts WHERE owner_user_id = ?) AS manuscripts,
      (SELECT COUNT(*) FROM submissions WHERE owner_user_id = ?) AS submissions,
      (SELECT COUNT(*) FROM journals WHERE owner_user_id = ?) AS journals
  `).bind(owner.id, owner.id, owner.id).first<{ manuscripts: number; submissions: number; journals: number }>();
  if ((existing?.manuscripts ?? 0) > 0 || (existing?.submissions ?? 0) > 0 || (existing?.journals ?? 0) > 0) {
    await database.prepare("INSERT OR IGNORE INTO app_data_migrations (id, details_json) VALUES (?, ?)")
      .bind(migrationId, JSON.stringify({ inserted: false, reason: "existing_workspace_data" })).run();
    return false;
  }

  let platform = await database.prepare("SELECT id FROM submission_platforms WHERE key = 'manual'")
    .first<{ id: string }>();
  if (!platform) {
    const platformId = id("platform");
    await database.prepare(`INSERT INTO submission_platforms
      (id, key, name, support_level, adapter_key, notes)
      VALUES (?, 'manual', 'Manual / unknown', 'MANUAL_ONLY', 'manual', 'Used by the fictional first-run demo workspace.')`)
      .bind(platformId).run();
    platform = { id: platformId };
  }

  let publisher = await database.prepare("SELECT id FROM publishers WHERE name = 'Sample Academic Press'")
    .first<{ id: string }>();
  if (!publisher) {
    const publisherId = id("publisher");
    await database.prepare("INSERT INTO publishers (id, name, notes) VALUES (?, 'Sample Academic Press', 'Fictional publisher used only by the first-run demo workspace.')")
      .bind(publisherId).run();
    publisher = { id: publisherId };
  }

  const paper1Id = id("sample_paper");
  const paper2Id = id("sample_paper");
  const paper3Id = id("sample_paper");

  const journalRerId = id("sample_journal");
  const journalJdsId = id("sample_journal");
  const journalQjimId = id("sample_journal");
  const journalAscsId = id("sample_journal");

  const sub1EarlierId = id("sample_submission");
  const sub1CurrentId = id("sample_submission");
  const sub2CurrentId = id("sample_submission");
  const sub3EarlierId = id("sample_submission");
  const sub3AcceptedId = id("sample_submission");

  const deadlineId = id("sample_deadline");
  const now = unix();
  const day = 86_400;
  const at = (daysAgo: number) => now - daysAgo * day;

  const rankingJds = JSON.stringify({
    provider: "Journal Citation Reports",
    source: "Fictional sample metadata",
    releaseYear: 2026,
    dataYear: 2025,
    jif: 3.4,
    quartile: "Q1",
    category: "Example Social Sciences",
    categoryRank: "12/150",
    categories: [{ name: "Example Social Sciences", edition: "SSCI", jifQuartile: "Q1", rank: "12/150" }],
    xinrui: {
      provider: "新锐期刊分区表",
      source: "Fictional sample metadata",
      year: 2026,
      tier: 1,
      category: "示例社会科学",
      categoryEn: "Example Social Sciences",
      top: true,
      subcategories: [{ name: "示例跨学科研究", nameEn: "EXAMPLE INTERDISCIPLINARY STUDIES", tier: 1 }],
    },
  });
  const rankingRer = JSON.stringify({
    provider: "Journal Citation Reports",
    source: "Fictional sample metadata",
    releaseYear: 2026,
    dataYear: 2025,
    jif: 1.8,
    quartile: "Q2",
    category: "Example Humanities",
    categoryRank: "45/120",
    categories: [{ name: "Example Humanities", edition: "ESCI", jifQuartile: "Q2", rank: "45/120" }],
    xinrui: {
      provider: "新锐期刊分区表",
      source: "Fictional sample metadata",
      year: 2026,
      tier: 3,
      category: "示例人文学科",
      categoryEn: "Example Humanities",
      top: false,
      subcategories: [{ name: "示例方法论", nameEn: "EXAMPLE METHODOLOGY", tier: 3 }],
    },
  });
  const rankingQjim = JSON.stringify({
    provider: "Journal Citation Reports",
    source: "Fictional sample metadata",
    releaseYear: 2026,
    dataYear: 2025,
    jif: 2.9,
    quartile: "Q1",
    category: "Example Methodology",
    categoryRank: "18/110",
    categories: [
      { name: "Example Methodology", edition: "SSCI", jifQuartile: "Q1", rank: "18/110" },
      { name: "Example Cultural Studies", edition: "AHCI", jifQuartile: "Q1", rank: "14/90" },
    ],
    xinrui: {
      provider: "新锐期刊分区表",
      source: "Fictional sample metadata",
      year: 2026,
      tier: 2,
      category: "示例社会科学",
      categoryEn: "Example Social Sciences",
      top: true,
      subcategories: [{ name: "示例研究方法", nameEn: "EXAMPLE RESEARCH METHODS", tier: 2 }],
    },
  });

  const indexingSsci = JSON.stringify(["SSCI"]);
  const indexingEsci = JSON.stringify(["ESCI"]);
  const indexingSsciAhci = JSON.stringify(["SSCI", "AHCI"]);
  const indexingNone = JSON.stringify([]);

  const events = [
    // Paper 1 · Attempt 1 (Rejected after peer review)
    { submissionId: sub1EarlierId, daysAgo: 55, raw: "Submitted", normalized: "SUBMITTED", previousRaw: null, previousNormalized: null },
    { submissionId: sub1EarlierId, daysAgo: 48, raw: "Under Review", normalized: "UNDER_REVIEW", previousRaw: "Submitted", previousNormalized: "SUBMITTED" },
    { submissionId: sub1EarlierId, daysAgo: 35, raw: "Rejected", normalized: "REJECTED", previousRaw: "Under Review", previousNormalized: "UNDER_REVIEW" },
    // Paper 1 · Attempt 2 (Active · Major Revision)
    { submissionId: sub1CurrentId, daysAgo: 21, raw: "Submitted", normalized: "SUBMITTED", previousRaw: null, previousNormalized: null },
    { submissionId: sub1CurrentId, daysAgo: 19, raw: "Technical Check", normalized: "TECHNICAL_CHECK", previousRaw: "Submitted", previousNormalized: "SUBMITTED" },
    { submissionId: sub1CurrentId, daysAgo: 16, raw: "Editor Assigned", normalized: "EDITOR_ASSIGNED", previousRaw: "Technical Check", previousNormalized: "TECHNICAL_CHECK" },
    { submissionId: sub1CurrentId, daysAgo: 12, raw: "Under Review", normalized: "UNDER_REVIEW", previousRaw: "Editor Assigned", previousNormalized: "EDITOR_ASSIGNED" },
    { submissionId: sub1CurrentId, daysAgo: 3, raw: "Major Revision", normalized: "MAJOR_REVISION", previousRaw: "Under Review", previousNormalized: "UNDER_REVIEW" },
    // Paper 2 · Active long wait (> 12 weeks in Under Review)
    { submissionId: sub2CurrentId, daysAgo: 102, raw: "Submitted", normalized: "SUBMITTED", previousRaw: null, previousNormalized: null },
    { submissionId: sub2CurrentId, daysAgo: 96, raw: "Editor Assigned", normalized: "EDITOR_ASSIGNED", previousRaw: "Submitted", previousNormalized: "SUBMITTED" },
    { submissionId: sub2CurrentId, daysAgo: 91, raw: "Under Review", normalized: "UNDER_REVIEW", previousRaw: "Editor Assigned", previousNormalized: "EDITOR_ASSIGNED" },
    // Paper 3 · Attempt 1 (Confirmed Desk Rejection)
    { submissionId: sub3EarlierId, daysAgo: 148, raw: "Submitted", normalized: "SUBMITTED", previousRaw: null, previousNormalized: null },
    { submissionId: sub3EarlierId, daysAgo: 145, raw: "With Editor", normalized: "WITH_EDITOR", previousRaw: "Submitted", previousNormalized: "SUBMITTED" },
    { submissionId: sub3EarlierId, daysAgo: 141, raw: "Desk Rejected", normalized: "REJECTED", previousRaw: "With Editor", previousNormalized: "WITH_EDITOR" },
    // Paper 3 · Attempt 2 (Accepted)
    { submissionId: sub3AcceptedId, daysAgo: 128, raw: "Submitted", normalized: "SUBMITTED", previousRaw: null, previousNormalized: null },
    { submissionId: sub3AcceptedId, daysAgo: 118, raw: "Under Review", normalized: "UNDER_REVIEW", previousRaw: "Submitted", previousNormalized: "SUBMITTED" },
    { submissionId: sub3AcceptedId, daysAgo: 76, raw: "Minor Revision", normalized: "MINOR_REVISION", previousRaw: "Under Review", previousNormalized: "UNDER_REVIEW" },
    { submissionId: sub3AcceptedId, daysAgo: 62, raw: "Revision Submitted", normalized: "REVISION_SUBMITTED", previousRaw: "Minor Revision", previousNormalized: "MINOR_REVISION" },
    { submissionId: sub3AcceptedId, daysAgo: 41, raw: "Accepted", normalized: "ACCEPTED", previousRaw: "Revision Submitted", previousNormalized: "REVISION_SUBMITTED" },
  ];

  const statements = [
    database.prepare(`INSERT INTO journals
      (id, owner_user_id, name, short_name, publisher_id, submission_platform_id, category, indexing_json, ranking_json, notes, last_verified_at)
      VALUES (?, ?, 'Review of Example Research', 'RER', ?, ?, 'Sample journal', ?, ?, 'FICTIONAL SAMPLE — safe to edit or delete.', ?)`)
      .bind(journalRerId, owner.id, publisher.id, platform.id, indexingEsci, rankingRer, now),
    database.prepare(`INSERT INTO journals
      (id, owner_user_id, name, short_name, publisher_id, submission_platform_id, category, indexing_json, ranking_json, notes, last_verified_at)
      VALUES (?, ?, 'Journal of Demonstration Studies', 'JDS', ?, ?, 'Sample journal', ?, ?, 'FICTIONAL SAMPLE — safe to edit or delete.', ?)`)
      .bind(journalJdsId, owner.id, publisher.id, platform.id, indexingSsci, rankingJds, now),
    database.prepare(`INSERT INTO journals
      (id, owner_user_id, name, short_name, publisher_id, submission_platform_id, category, indexing_json, ranking_json, notes, last_verified_at)
      VALUES (?, ?, 'Quarterly Journal of Illustrative Methods', 'QJIM', ?, ?, 'Sample journal', ?, ?, 'FICTIONAL SAMPLE — safe to edit or delete.', ?)`)
      .bind(journalQjimId, owner.id, publisher.id, platform.id, indexingSsciAhci, rankingQjim, now),
    database.prepare(`INSERT INTO journals
      (id, owner_user_id, name, short_name, publisher_id, submission_platform_id, category, indexing_json, ranking_json, notes, last_verified_at)
      VALUES (?, ?, 'Annals of Synthetic Case Studies', 'ASCS', ?, ?, 'Sample journal', ?, '{}', 'FICTIONAL SAMPLE — unclassified example journal, safe to edit or delete.', ?)`)
      .bind(journalAscsId, owner.id, publisher.id, platform.id, indexingNone, now),

    // Paper 1 (Active · Major Revision with prior rejected attempt)
    database.prepare(`INSERT INTO manuscripts
      (id, owner_user_id, internal_reference, title, short_title, manuscript_type, abstract, keywords_json, project, research_area, version, completed_at, current_status, current_submission_id, notes)
      VALUES (?, ?, 'SAMPLE-001', 'A Fictional Study of Research Workflows', 'Research Workflows', 'Research Article',
        'A fictional manuscript included to demonstrate papers, multi-journal attempts, status history, deadlines, filters, analytics, editing, archiving, deletion, and backup.',
        '["sample","workflow","demo"]', 'First-run demo', 'Research management', 'v2', ?, 'MAJOR_REVISION', ?,
        'FICTIONAL SAMPLE DATA. Edit any field or delete the sample submissions whenever you are ready to track your own papers.')`)
      .bind(paper1Id, owner.id, at(58), sub1CurrentId),
    database.prepare(`INSERT INTO submissions
      (id, owner_user_id, manuscript_id, journal_id, publisher_id, submission_platform_id, external_submission_id, platform_identity_key,
       submitted_at, current_raw_status, current_normalized_status, current_status_confidence, current_status_since, website_status_at,
       status_last_checked_at, last_successful_check_at, adapter_status, decision_at, decision_type, notes, next_submission_id, archived)
      VALUES (?, ?, ?, ?, ?, ?, 'SAMPLE-RER-001', 'sample:rer:001', ?, 'Rejected', 'REJECTED', 'EXACT', ?, ?, ?, ?, 'MANUAL_ONLY', ?, 'Rejected',
        'FICTIONAL SAMPLE — earlier journal attempt retained in the paper lifecycle after rejection.', ?, 1)`)
      .bind(sub1EarlierId, owner.id, paper1Id, journalRerId, publisher.id, platform.id, at(55), at(35), at(35), now, now, at(35), sub1CurrentId),
    database.prepare(`INSERT INTO submissions
      (id, owner_user_id, manuscript_id, journal_id, publisher_id, submission_platform_id, external_submission_id, platform_identity_key,
       submitted_at, current_raw_status, current_normalized_status, current_status_confidence, current_status_since, website_status_at,
       status_last_checked_at, last_successful_check_at, adapter_status, editorial_office, handling_editor, notes, previous_submission_id)
      VALUES (?, ?, ?, ?, ?, ?, 'SAMPLE-JDS-002', 'sample:jds:002', ?, 'Major Revision', 'MAJOR_REVISION', 'EXACT', ?, ?, ?, ?, 'MANUAL_ONLY',
        'Sample Editorial Office', 'Dr Example Editor', 'FICTIONAL SAMPLE — current submission. Try a manual status update, edit the date, archive it, or export a backup.', ?)`)
      .bind(sub1CurrentId, owner.id, paper1Id, journalJdsId, publisher.id, platform.id, at(21), at(3), at(3), now, now, sub1EarlierId),

    // Paper 2 (Active · Under Review > 12 weeks)
    database.prepare(`INSERT INTO manuscripts
      (id, owner_user_id, internal_reference, title, short_title, manuscript_type, abstract, keywords_json, project, research_area, version, completed_at, current_status, current_submission_id, notes)
      VALUES (?, ?, 'SAMPLE-002', 'Fictional Comparative Analysis of Review Timelines', 'Review Timelines', 'Research Article',
        'A fictional manuscript waiting in peer review for over 12 weeks to illustrate long-wait reminders and follow-up grace windows.',
        '["sample","peer-review","demo"]', 'First-run demo', 'Scholarly communication', 'v1', ?, 'UNDER_REVIEW', ?,
        'FICTIONAL SAMPLE DATA. Demonstrates the 12+ week waiting indicator and follow-up workflow.')`)
      .bind(paper2Id, owner.id, at(108), sub2CurrentId),
    database.prepare(`INSERT INTO submissions
      (id, owner_user_id, manuscript_id, journal_id, publisher_id, submission_platform_id, external_submission_id, platform_identity_key,
       submitted_at, current_raw_status, current_normalized_status, current_status_confidence, current_status_since, website_status_at,
       status_last_checked_at, last_successful_check_at, adapter_status, editorial_office, notes)
      VALUES (?, ?, ?, ?, ?, ?, 'SAMPLE-QJIM-003', 'sample:qjim:003', ?, 'Under Review', 'UNDER_REVIEW', 'EXACT', ?, ?, ?, ?, 'MANUAL_ONLY',
        'Sample Editorial Office', 'FICTIONAL SAMPLE — active manuscript waiting over 12 weeks in peer review.')`)
      .bind(sub2CurrentId, owner.id, paper2Id, journalQjimId, publisher.id, platform.id, at(102), at(91), at(91), now, now),

    // Paper 3 (Accepted after an earlier confirmed desk rejection)
    database.prepare(`INSERT INTO manuscripts
      (id, owner_user_id, internal_reference, title, short_title, manuscript_type, abstract, keywords_json, project, research_area, version, completed_at, current_status, current_submission_id, notes)
      VALUES (?, ?, 'SAMPLE-003', 'Fictional Notes on Open Reproducible Archiving', 'Reproducible Archiving', 'Research Article',
        'A fictional completed paper demonstrating desk-rejection turnaround, resubmission history, and acceptance analytics.',
        '["sample","accepted","demo"]', 'First-run demo', 'Open scholarship', 'v3', ?, 'ACCEPTED', ?,
        'FICTIONAL SAMPLE DATA. Demonstrates Accepted & published view and peer-review funnel metrics.')`)
      .bind(paper3Id, owner.id, at(154), sub3AcceptedId),
    database.prepare(`INSERT INTO submissions
      (id, owner_user_id, manuscript_id, journal_id, publisher_id, submission_platform_id, external_submission_id, platform_identity_key,
       submitted_at, current_raw_status, current_normalized_status, current_status_confidence, current_status_since, website_status_at,
       status_last_checked_at, last_successful_check_at, adapter_status, decision_at, decision_type, notes, next_submission_id, archived)
      VALUES (?, ?, ?, ?, ?, ?, 'SAMPLE-ASCS-004', 'sample:ascs:004', ?, 'Desk Rejected', 'REJECTED', 'EXACT', ?, ?, ?, ?, 'MANUAL_ONLY', ?, 'Desk Rejected',
        'FICTIONAL SAMPLE — confirmed desk rejection before external peer review.', ?, 1)`)
      .bind(sub3EarlierId, owner.id, paper3Id, journalAscsId, publisher.id, platform.id, at(148), at(141), at(141), now, now, at(141), sub3AcceptedId),
    database.prepare(`INSERT INTO submissions
      (id, owner_user_id, manuscript_id, journal_id, publisher_id, submission_platform_id, external_submission_id, platform_identity_key,
       submitted_at, current_raw_status, current_normalized_status, current_status_confidence, current_status_since, website_status_at,
       status_last_checked_at, last_successful_check_at, adapter_status, decision_at, decision_type, editorial_office, notes, previous_submission_id)
      VALUES (?, ?, ?, ?, ?, ?, 'SAMPLE-JDS-005', 'sample:jds:005', ?, 'Accepted', 'ACCEPTED', 'EXACT', ?, ?, ?, ?, 'MANUAL_ONLY', ?, 'Accepted',
        'Sample Editorial Office', 'FICTIONAL SAMPLE — accepted manuscript after minor revision.', ?)`)
      .bind(sub3AcceptedId, owner.id, paper3Id, journalJdsId, publisher.id, platform.id, at(128), at(41), at(41), now, now, at(41), sub3EarlierId),

    database.prepare(`INSERT INTO deadlines
      (id, submission_id, type, revision_type, due_at, source, confidence, status, notes)
      VALUES (?, ?, 'REVISION', 'Major revision', ?, 'SAMPLE_JOURNAL_HISTORY', 'EXACT', 'OPEN', 'FICTIONAL SAMPLE deadline — edit or mark complete while exploring.')`)
      .bind(deadlineId, sub1CurrentId, now + 14 * day),
    database.prepare(`INSERT INTO editorial_messages
      (id, submission_id, type, subject, sender, received_at, original_content, extracted_json, extraction_confirmed_at)
      VALUES (?, ?, 'REVISION_REQUEST', 'Sample decision letter — major revision', 'Sample Editorial Office', ?,
        'FICTIONAL SAMPLE MESSAGE. Please revise the manuscript and respond to the illustrative reviewer comments.',
        '{"decision":"Major Revision","sample":true}', ?)`)
      .bind(id("sample_message"), sub1CurrentId, at(3), now),
    database.prepare(`INSERT INTO notifications
      (id, owner_user_id, submission_id, deadline_id, type, title, body, channel)
      VALUES (?, ?, ?, ?, 'SAMPLE_WELCOME', 'Welcome — explore the fictional demo workspace',
        'Three fictional sample papers are preloaded so you can try the workbench, multi-journal timelines, deadlines, and analytics immediately. Edit or delete them anytime — they will not be recreated once removed.', 'IN_APP')`)
      .bind(id("sample_notification"), owner.id, sub1CurrentId, deadlineId),
  ];
  for (const event of events) {
    const statusAt = at(event.daysAgo);
    statements.push(database.prepare(`INSERT INTO status_events
      (id, submission_id, occurred_at, status_at, status_date_source, detected_at, last_detected_at, observation_count,
       raw_status, normalized_status, source, confidence, notes, previous_raw_status, previous_normalized_status, detected_automatically)
      VALUES (?, ?, ?, ?, 'JOURNAL', ?, ?, 1, ?, ?, 'SAMPLE_JOURNAL_HISTORY', 'EXACT',
        'FICTIONAL SAMPLE event. Detection time is deliberately separate from the journal event date.', ?, ?, 1)`)
      .bind(id("sample_status"), event.submissionId, statusAt, statusAt, now, now, event.raw, event.normalized, event.previousRaw, event.previousNormalized));
  }
  statements.push(database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ inserted: true, paperReferences: ["SAMPLE-001", "SAMPLE-002", "SAMPLE-003"], fictional: true })));
  await database.batch(statements);
  return true;
}

function publisherDate(value: string | null | undefined): number | null {
  if (!value) return null;
  const date = new Date(`${value}T12:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : unix(date);
}

function statusImportFingerprint(source: string, rawStatus: string, normalizedStatus: string, statusAt: number | null): string {
  return `${source.toLowerCase()}|${normalizedStatus}|${rawStatus.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim()}|${statusAt ?? "unknown"}`;
}

type StatusDateEvidence = "JOURNAL" | "MANUAL" | "SUBMISSION" | "INFERRED";

type StatusObservation = {
  submissionId: string;
  rawStatus: string;
  normalizedStatus: string;
  source: string;
  confidence: string;
  statusAt: number | null;
  detectedAt: number;
  fallbackOccurredAt: number;
  notes?: string | null;
  previousRawStatus?: string | null;
  previousNormalizedStatus?: string | null;
  detectedAutomatically?: boolean;
  dateEvidence?: StatusDateEvidence;
  createdByUserId?: string | null;
};

type StoredStatusObservation = {
  id: string;
  submission_id: string;
  occurred_at: number;
  status_at: number | null;
  status_date_source: StatusDateEvidence | null;
  detected_at: number | null;
  last_detected_at: number | null;
  observation_count: number | null;
  raw_status: string;
  normalized_status: string;
  source: string;
  confidence: string;
  notes: string | null;
  detected_automatically: number;
  manually_edited: number;
  created_at: number;
};

function statusEvidenceRank(event: Pick<StoredStatusObservation, "status_date_source" | "status_at" | "confidence" | "source" | "manually_edited">): number {
  if (event.status_date_source === "MANUAL" || event.confidence === "MANUAL" || event.manually_edited || event.source.startsWith("MANUAL")) return 100;
  if (event.status_date_source === "JOURNAL" && event.status_at !== null) return 70;
  if (event.status_date_source === "SUBMISSION" && event.status_at !== null) return 50;
  if (event.status_at !== null) return 50;
  return 10;
}

function sameStatusObservation(existing: StoredStatusObservation, incoming: StatusObservation): boolean {
  const existingManual = existing.status_date_source === "MANUAL" || existing.confidence === "MANUAL" || Boolean(existing.manually_edited);
  const incomingManual = incoming.dateEvidence === "MANUAL" || incoming.confidence === "MANUAL" || !incoming.detectedAutomatically;
  return sameJournalWorkflowEvent(
    { rawStatus: existing.raw_status, normalizedStatus: existing.normalized_status, statusAt: existing.status_at, manualDate: existingManual, source: existing.source, manualCorrection: Boolean(existing.manually_edited) },
    { rawStatus: incoming.rawStatus, normalizedStatus: incoming.normalizedStatus, statusAt: incoming.statusAt, manualDate: incomingManual, source: incoming.source },
  );
}

const submissionObservationQueues = new WeakMap<object, Map<string, Promise<unknown>>>();

function serializeSubmissionObservation<T>(database: D1Database, submissionId: string, task: () => Promise<T>): Promise<T> {
  let queues = submissionObservationQueues.get(database);
  if (!queues) {
    queues = new Map<string, Promise<unknown>>();
    submissionObservationQueues.set(database, queues);
  }
  const previous = queues.get(submissionId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(task);
  const cleanup = next.finally(() => {
    if (queues?.get(submissionId) === cleanup) queues.delete(submissionId);
  });
  queues.set(submissionId, cleanup);
  return next;
}

export async function upsertStatusObservation(database: D1Database, observation: StatusObservation): Promise<{ id: string; created: boolean }> {
  return serializeSubmissionObservation(database, observation.submissionId, () => upsertStatusObservationSerialized(database, observation));
}

async function upsertStatusObservationSerialized(database: D1Database, observation: StatusObservation): Promise<{ id: string; created: boolean }> {
  const submissionFallback = observation.dateEvidence === "SUBMISSION"
    && !["DRAFT", "SUBMITTED", "REVISION_SUBMITTED"].includes(observation.normalizedStatus);
  const candidates = await database.prepare(`SELECT id, submission_id, occurred_at, status_at, status_date_source,
      detected_at, last_detected_at, observation_count, raw_status, normalized_status, source, confidence,
      notes, detected_automatically, manually_edited, created_at
    FROM status_events WHERE submission_id = ? AND normalized_status = ? ORDER BY detected_at DESC, created_at DESC`)
    .bind(observation.submissionId, observation.normalizedStatus).all<StoredStatusObservation>();
  // Prefer a manually corrected match over a later automatic copy. Without
  // this ordering, a repeated crawler observation could keep updating the
  // automatic duplicate while the authoritative manual event remained beside
  // it in the timeline.
  const existing = candidates.results
    .filter((candidate) => sameStatusObservation(candidate, observation)
      || (submissionFallback && candidate.raw_status === observation.rawStatus)
      || (observation.dateEvidence === "JOURNAL" && candidate.raw_status === observation.rawStatus
        && candidate.status_date_source === "INFERRED" && !candidate.manually_edited && candidate.confidence !== "MANUAL"))
    .sort((left, right) => statusEvidenceRank(right) - statusEvidenceRank(left))[0];
  if (submissionFallback) {
    observation = { ...observation,
      statusAt: existing?.status_date_source === "INFERRED" ? existing.status_at ?? existing.detected_at : existing?.detected_at ?? observation.detectedAt,
      dateEvidence: "INFERRED" };
  }
  const dateEvidence = observation.dateEvidence ?? (observation.statusAt !== null ? "JOURNAL" : "INFERRED");
  if (existing) {
    const incomingRank = dateEvidence === "MANUAL"
      ? 100
      : dateEvidence === "JOURNAL" && observation.statusAt !== null
        ? 70
        : dateEvidence === "SUBMISSION" && observation.statusAt !== null
          ? 50
          : 10;
    const shouldImproveDate = observation.statusAt !== null && (incomingRank > statusEvidenceRank(existing)
      || (submissionFallback && existing.status_date_source === "SUBMISSION" && !existing.manually_edited && existing.confidence !== "MANUAL"));
    const shouldImproveSource = incomingRank > statusEvidenceRank(existing) && existing.status_date_source !== "MANUAL";
    await database.prepare(`UPDATE status_events SET
        status_at = CASE WHEN ? THEN ? ELSE status_at END,
        occurred_at = CASE WHEN ? THEN ? ELSE occurred_at END,
        status_date_source = CASE WHEN ? THEN ? ELSE status_date_source END,
        source = CASE WHEN ? THEN ? ELSE source END,
        confidence = CASE WHEN ? THEN ? ELSE confidence END,
        notes = CASE WHEN ? THEN COALESCE(?, notes) ELSE notes END,
        detected_at = MIN(COALESCE(detected_at, ?), ?),
        last_detected_at = MAX(COALESCE(last_detected_at, detected_at, ?), ?),
        observation_count = COALESCE(observation_count, 1) + 1,
        import_fingerprint = COALESCE(import_fingerprint, ?)
      WHERE id = ?`).bind(
        shouldImproveDate ? 1 : 0, observation.statusAt,
        shouldImproveDate ? 1 : 0, observation.statusAt,
        shouldImproveDate ? 1 : 0, dateEvidence,
        shouldImproveSource ? 1 : 0, observation.source,
        shouldImproveSource ? 1 : 0, observation.confidence,
        shouldImproveSource ? 1 : 0, observation.notes ?? null,
        observation.detectedAt, observation.detectedAt,
        observation.detectedAt, observation.detectedAt,
        statusImportFingerprint(observation.source, observation.rawStatus, observation.normalizedStatus, observation.statusAt),
        existing.id,
      ).run();
    return { id: existing.id, created: false };
  }
  const eventId = id("status");
  await database.prepare(`INSERT INTO status_events (id, submission_id, occurred_at, status_at, status_date_source,
      detected_at, last_detected_at, observation_count, raw_status, normalized_status, source, confidence, notes,
      previous_raw_status, previous_normalized_status, detected_automatically, created_by_user_id, import_fingerprint)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(eventId, observation.submissionId, observation.statusAt ?? observation.fallbackOccurredAt, observation.statusAt,
      dateEvidence, observation.detectedAt, observation.detectedAt, observation.rawStatus, observation.normalizedStatus,
      observation.source, observation.confidence, observation.notes ?? null, observation.previousRawStatus ?? null,
      observation.previousNormalizedStatus ?? null, observation.detectedAutomatically === false ? 0 : 1,
      observation.createdByUserId ?? null,
      statusImportFingerprint(observation.source, observation.rawStatus, observation.normalizedStatus, observation.statusAt)).run();
  return { id: eventId, created: true };
}

function inferredJournalShortName(name: string, siteCode: string, platformKey: string): string {
  if (!["snapp", "taylor-francis", "mdpi"].includes(platformKey)) return siteCode.toUpperCase();
  const words = name.match(/[A-Za-z0-9]+/g) ?? [];
  const meaningful = words.filter((word) => !/^(?:and|of|the|for|in|on|a|an)$/i.test(word));
  const acronym = meaningful.map((word) => word[0]).join("").toUpperCase();
  return acronym.length >= 2 && acronym.length <= 12 ? acronym : name.slice(0, 40);
}

type IdentityMigrationRow = {
  id: string;
  owner_user_id: string;
  manuscript_id: string;
  journal_id: string;
  platform_key: string | null;
  external_submission_id: string | null;
  external_submission_aliases_json: string | null;
  tracking_url: string | null;
  journal_submission_url: string | null;
  submitted_at: number | null;
  current_raw_status: string;
  current_normalized_status: string;
  current_status_confidence: string;
  current_status_since: number;
  website_status_at: number | null;
  status_last_checked_at: number | null;
  last_successful_check_at: number | null;
  updated_at: number;
};

async function migrateLegacySubmissionIdentities(database: D1Database): Promise<void> {
  const migrationId = "paper_submission_identity_v1";
  const alreadyApplied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (alreadyApplied) return;
  const result = await database.prepare(`SELECT s.id, s.owner_user_id, s.manuscript_id, s.journal_id,
      p.key AS platform_key, s.external_submission_id, s.external_submission_aliases_json,
      s.tracking_url, j.submission_url AS journal_submission_url, s.submitted_at,
      s.current_raw_status, s.current_normalized_status, s.current_status_confidence,
      s.current_status_since, s.website_status_at, s.status_last_checked_at,
      s.last_successful_check_at, s.updated_at
    FROM submissions s
    LEFT JOIN submission_platforms p ON p.id = s.submission_platform_id
    JOIN journals j ON j.id = s.journal_id
    WHERE s.external_submission_id IS NOT NULL`).all<IdentityMigrationRow>();
  const groups = new Map<string, IdentityMigrationRow[]>();
  for (const row of result.results) {
    if (!row.platform_key || !row.external_submission_id) continue;
    const siteKey = submissionSiteKey(row.platform_key, row.tracking_url, row.journal_submission_url, row.journal_id);
    const identityKey = platformSubmissionIdentity(row.platform_key, siteKey, row.external_submission_id);
    const aliases = legacyAliases(row);
    await database.prepare(`UPDATE submissions SET platform_identity_key = ?, external_submission_aliases_json = ?, updated_at = updated_at
      WHERE id = ?`).bind(identityKey, JSON.stringify(aliases), row.id).run();
    const groupKey = `${row.owner_user_id}|${identityKey}`;
    const group = groups.get(groupKey) ?? [];
    group.push(row);
    groups.set(groupKey, group);
  }
  let consolidated = 0;
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    await consolidateSubmissionIdentityGroup(database, rows);
    consolidated += rows.length - 1;
  }
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ scanned: result.results.length, consolidated })).run();
}

async function migrateDerivedEditorialManagerDuplicates(database: D1Database): Promise<void> {
  const migrationId = "editorial_manager_derived_identity_v3";
  const alreadyApplied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (alreadyApplied) return;
  const result = await consolidateDerivedEditorialManagerDuplicates(database);
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify(result)).run();
}

async function consolidateDerivedEditorialManagerDuplicates(database: D1Database, ownerUserId?: string,
  importedSubmissionIds?: ReadonlySet<string>): Promise<{ scanned: number; consolidated: number }> {
  const result = await database.prepare(`SELECT s.id, s.owner_user_id, s.manuscript_id, s.journal_id,
      p.key AS platform_key, s.external_submission_id, s.external_submission_aliases_json,
      s.tracking_url, j.submission_url AS journal_submission_url, s.submitted_at,
      s.current_raw_status, s.current_normalized_status, s.current_status_confidence,
      s.current_status_since, s.website_status_at, s.status_last_checked_at,
      s.last_successful_check_at, s.updated_at
    FROM submissions s
    JOIN submission_platforms p ON p.id = s.submission_platform_id AND p.key = 'editorial-manager'
    JOIN journals j ON j.id = s.journal_id
    WHERE s.submitted_at IS NOT NULL
      AND (? IS NULL OR s.owner_user_id = ?)
    ORDER BY s.created_at, s.id`).bind(ownerUserId ?? null, ownerUserId ?? null).all<IdentityMigrationRow>();
  const groups = new Map<string, IdentityMigrationRow[]>();
  for (const row of result.results) {
    const groupKey = `${row.owner_user_id}|${row.manuscript_id}|${row.journal_id}|${row.submitted_at}`;
    const group = groups.get(groupKey) ?? [];
    group.push(row);
    groups.set(groupKey, group);
  }
  let consolidated = 0;
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    // A generated placeholder may later acquire the publisher's real ID.
    // Require the same paper, journal and submission date, and never combine
    // two distinct real publisher IDs using this fallback.
    const generated = (row: IdentityMigrationRow) => /^EM-.+-AUTO-/i.test(row.external_submission_id ?? "");
    if (!rows.some(generated)) continue;
    const realIds = new Set(rows.filter((row) => !generated(row)).map((row) => row.external_submission_id).filter(Boolean));
    if (realIds.size > 1) continue;
    if (importedSubmissionIds && !rows.some((row) => importedSubmissionIds.has(row.id))) continue;
    await consolidateSubmissionIdentityGroup(database, rows);
    consolidated += rows.length - 1;
  }
  return { scanned: result.results.length, consolidated };
}

function submissionSiteKey(platformKey: string, trackingUrl: string | null, journalUrl: string | null, journalId: string): string {
  if (platformKey === "snapp") return "springer-nature";
  for (const value of [trackingUrl, journalUrl]) {
    if (!value) continue;
    try {
      const url = new URL(value);
      const path = url.pathname.split("/").filter(Boolean)[0];
      if (path) return `${url.hostname.toLowerCase()}/${path.toLowerCase()}`;
    } catch { /* Legacy malformed URLs fall back to the journal identity. */ }
  }
  return journalId;
}

function legacyAliases(row: IdentityMigrationRow): string[] {
  const existing = parseStringArray(row.external_submission_aliases_json);
  return [...new Set([row.external_submission_id, ...existing].filter((value): value is string => Boolean(value)))];
}

async function consolidateSubmissionIdentityGroup(database: D1Database, rows: IdentityMigrationRow[]): Promise<void> {
  const target = rows.slice().sort((left, right) => (left.submitted_at ?? left.updated_at) - (right.submitted_at ?? right.updated_at))[0];
  const preferred = rows.slice().sort((left, right) => submissionRowRecency(right) - submissionRowRecency(left))[0];
  const aliases = [...new Set(rows.flatMap(legacyAliases))];
  const canonicalId = canonicalPlatformManuscriptId(preferred.platform_key ?? "", preferred.external_submission_id ?? aliases[0] ?? "");
  const identityKey = platformSubmissionIdentity(
    preferred.platform_key ?? "manual",
    submissionSiteKey(preferred.platform_key ?? "manual", preferred.tracking_url, preferred.journal_submission_url, preferred.journal_id),
    canonicalId,
  );
  const earliestSubmittedAt = rows.map((row) => row.submitted_at).filter((value): value is number => value !== null).sort((a, b) => a - b)[0] ?? null;
  const lastCheckedAt = Math.max(0, ...rows.map((row) => row.status_last_checked_at ?? 0)) || null;
  const lastSuccessfulCheckAt = Math.max(0, ...rows.map((row) => row.last_successful_check_at ?? 0)) || null;
  await database.prepare(`UPDATE submissions SET platform_identity_key = ?, external_submission_aliases_json = ?,
      submitted_at = ?, current_raw_status = ?, current_normalized_status = ?, current_status_confidence = ?,
      current_status_since = ?, website_status_at = ?, status_last_checked_at = ?, last_successful_check_at = ?,
      tracking_url = COALESCE(?, tracking_url), updated_at = unixepoch() WHERE id = ?`)
    .bind(identityKey, JSON.stringify(aliases), earliestSubmittedAt, preferred.current_raw_status,
      preferred.current_normalized_status, preferred.current_status_confidence, preferred.current_status_since,
      preferred.website_status_at, lastCheckedAt, lastSuccessfulCheckAt,
      preferred.tracking_url, target.id).run();

  for (const source of rows) {
    if (source.id === target.id) continue;
    const statements = [
      database.prepare("UPDATE status_events SET submission_id = ? WHERE submission_id = ?").bind(target.id, source.id),
      database.prepare("UPDATE deadlines SET submission_id = ? WHERE submission_id = ?").bind(target.id, source.id),
      database.prepare("UPDATE editorial_messages SET submission_id = ? WHERE submission_id = ?").bind(target.id, source.id),
      database.prepare("UPDATE tracking_sources SET submission_id = ? WHERE submission_id = ?").bind(target.id, source.id),
      database.prepare("UPDATE tracking_runs SET submission_id = ? WHERE submission_id = ?").bind(target.id, source.id),
      database.prepare("UPDATE notifications SET submission_id = ? WHERE submission_id = ?").bind(target.id, source.id),
      database.prepare("UPDATE manuscript_events SET submission_id = ? WHERE submission_id = ?").bind(target.id, source.id),
      database.prepare("UPDATE manuscripts SET current_submission_id = ? WHERE current_submission_id = ?").bind(target.id, source.id),
      database.prepare("UPDATE submissions SET previous_submission_id = ? WHERE previous_submission_id = ?").bind(target.id, source.id),
      database.prepare("UPDATE submissions SET next_submission_id = ? WHERE next_submission_id = ?").bind(target.id, source.id),
      database.prepare("DELETE FROM submissions WHERE id = ?").bind(source.id),
    ];
    const attachmentsTable = await database.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'attachments'")
      .first<{ present: number }>();
    if (attachmentsTable) {
      statements.splice(3, 0, database.prepare("UPDATE attachments SET submission_id = ? WHERE submission_id = ?").bind(target.id, source.id));
    }
    await database.batch(statements);
    if (source.manuscript_id !== target.manuscript_id) {
      await mergeManuscriptRecordsInternal(database, target.owner_user_id, target.manuscript_id, source.manuscript_id, "Automatic same-platform manuscript-ID consolidation");
    }
  }
  // Canonicalize only after aliases have been removed so the legacy
  // owner/journal/external-ID uniqueness constraint cannot collide with a source row.
  await database.prepare("UPDATE submissions SET external_submission_id = ? WHERE id = ?")
    .bind(canonicalId, target.id).run();
  await removeExactDuplicateStatusEvents(database, target.id);
  await removeExactDuplicateManuscriptEvents(database, target.manuscript_id);
  await database.prepare("UPDATE manuscripts SET current_status = ?, updated_at = unixepoch() WHERE id = ?")
    .bind(preferred.current_normalized_status, target.manuscript_id).run();
}

async function removeExactDuplicateManuscriptEvents(database: D1Database, manuscriptId: string): Promise<void> {
  const result = await database.prepare(`SELECT id, submission_id, occurred_at, type, title, source
    FROM manuscript_events WHERE manuscript_id = ? ORDER BY occurred_at, created_at, id`).bind(manuscriptId)
    .all<{ id: string; submission_id: string | null; occurred_at: number; type: string; title: string; source: string }>();
  const seen = new Set<string>();
  for (const event of result.results) {
    const key = JSON.stringify([event.submission_id, event.occurred_at, event.type, event.title, event.source]);
    if (seen.has(key)) await database.prepare("DELETE FROM manuscript_events WHERE id = ?").bind(event.id).run();
    else seen.add(key);
  }
}

function submissionRowRecency(row: IdentityMigrationRow): number {
  const revision = scholarOneRevisionNumber(row.external_submission_id ?? "");
  return revision * 10 ** 15 + Math.max(row.website_status_at ?? 0, row.submitted_at ?? 0, row.current_status_since, row.updated_at);
}

async function removeExactDuplicateStatusEvents(database: D1Database, submissionId: string): Promise<void> {
  const result = await database.prepare(`SELECT id, raw_status, normalized_status, status_at, occurred_at, detected_at,
      last_detected_at, observation_count, source, confidence, notes, previous_raw_status, previous_normalized_status,
      detected_automatically, manually_edited, status_date_source
    FROM status_events WHERE submission_id = ? ORDER BY created_at, id`).bind(submissionId)
    .all<{ id: string; raw_status: string; normalized_status: string; status_at: number | null; occurred_at: number; detected_at: number | null;
      last_detected_at: number | null; observation_count: number; source: string; confidence: string; notes: string | null;
      previous_raw_status: string | null; previous_normalized_status: string | null; detected_automatically: number;
      manually_edited: number; status_date_source: string }>();
  const seen = new Map<string, typeof result.results[number]>();
  for (const event of result.results) {
    const key = JSON.stringify([
      event.raw_status.toLowerCase(), event.normalized_status, event.status_at, event.source,
      event.detected_automatically, event.manually_edited, event.status_date_source,
    ]);
    const keeper = seen.get(key);
    if (!keeper) {
      seen.set(key, event);
      continue;
    }
    const firstDetected = Math.min(keeper.detected_at ?? keeper.occurred_at, event.detected_at ?? event.occurred_at);
    const lastDetected = Math.max(
      keeper.last_detected_at ?? keeper.detected_at ?? keeper.occurred_at,
      event.last_detected_at ?? event.detected_at ?? event.occurred_at,
    );
    keeper.detected_at = firstDetected;
    keeper.last_detected_at = lastDetected;
    keeper.observation_count = Math.max(1, keeper.observation_count) + Math.max(1, event.observation_count);
    await database.batch([
      database.prepare(`UPDATE status_events SET detected_at = ?, last_detected_at = ?, observation_count = ? WHERE id = ?`)
        .bind(firstDetected, lastDetected, keeper.observation_count, keeper.id),
      database.prepare("DELETE FROM status_events WHERE id = ?").bind(event.id),
    ]);
  }
}

async function repairExistingStatusEventObservations(database: D1Database): Promise<void> {
  const migrationId = "status_event_observation_reconciliation_v4";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;
  const submissions = await database.prepare("SELECT id FROM submissions").all<{ id: string }>();
  let merged = 0;
  let upgradedDates = 0;
  for (const submission of submissions.results) {
    const result = await database.prepare(`SELECT id, submission_id, occurred_at, status_at, status_date_source,
        detected_at, last_detected_at, observation_count, raw_status, normalized_status, source, confidence,
        notes, detected_automatically, manually_edited, created_at
      FROM status_events WHERE submission_id = ? ORDER BY created_at, detected_at, id`)
      .bind(submission.id).all<StoredStatusObservation>();
    const keepers: StoredStatusObservation[] = [];
    for (const event of result.results) {
      const matchIndex = keepers.findIndex((keeper) => sameStatusObservation(keeper, {
        submissionId: event.submission_id,
        rawStatus: event.raw_status,
        normalizedStatus: event.normalized_status,
        source: event.source,
        confidence: event.confidence,
        statusAt: event.status_at,
        detectedAt: event.detected_at ?? event.created_at,
        fallbackOccurredAt: event.occurred_at,
        detectedAutomatically: Boolean(event.detected_automatically),
        dateEvidence: event.status_date_source ?? (event.status_at === null ? "INFERRED" : "JOURNAL"),
      }));
      if (matchIndex < 0) {
        keepers.push(event);
        continue;
      }
      const previousKeeper = keepers[matchIndex];
      const keeper = statusEvidenceRank(event) > statusEvidenceRank(previousKeeper) ? event : previousKeeper;
      const duplicate = keeper.id === event.id ? previousKeeper : event;
      const keeperHadJournalDate = keeper.status_date_source === "JOURNAL" && keeper.status_at !== null;
      const duplicateHasJournalDate = duplicate.status_date_source === "JOURNAL" && duplicate.status_at !== null;
      const improvedDate = !keeperHadJournalDate && duplicateHasJournalDate && keeper.status_date_source !== "MANUAL";
      await database.prepare(`INSERT OR IGNORE INTO manual_field_overrides
          (id, owner_user_id, entity_type, entity_id, field_name, manual_value, automatic_value, created_at, updated_at)
        SELECT id || '-merged-' || ?, owner_user_id, entity_type, ?, field_name, manual_value, automatic_value, created_at, updated_at
        FROM manual_field_overrides WHERE entity_type = 'STATUS_EVENT' AND entity_id = ?`)
        .bind(keeper.id, keeper.id, duplicate.id).run();
      await database.prepare("DELETE FROM manual_field_overrides WHERE entity_type = 'STATUS_EVENT' AND entity_id = ?")
        .bind(duplicate.id).run();
      await database.prepare(`UPDATE status_events SET
          status_at = CASE WHEN ? THEN ? ELSE status_at END,
          occurred_at = CASE WHEN ? THEN ? ELSE occurred_at END,
          status_date_source = CASE WHEN ? THEN 'JOURNAL' ELSE status_date_source END,
          detected_at = MIN(COALESCE(detected_at, ?), ?),
          last_detected_at = MAX(COALESCE(last_detected_at, detected_at, ?), ?),
          observation_count = COALESCE(observation_count, 1) + COALESCE(?, 1),
          import_fingerprint = COALESCE(import_fingerprint, ?)
        WHERE id = ?`).bind(
          improvedDate ? 1 : 0, duplicate.status_at,
          improvedDate ? 1 : 0, duplicate.status_at,
          improvedDate ? 1 : 0,
          duplicate.detected_at ?? duplicate.created_at, duplicate.detected_at ?? duplicate.created_at,
          duplicate.last_detected_at ?? duplicate.detected_at ?? duplicate.created_at,
          duplicate.last_detected_at ?? duplicate.detected_at ?? duplicate.created_at,
          duplicate.observation_count,
          statusImportFingerprint(keeper.source, keeper.raw_status, keeper.normalized_status, improvedDate ? duplicate.status_at : keeper.status_at),
          keeper.id,
        ).run();
      await database.prepare("DELETE FROM status_events WHERE id = ?").bind(duplicate.id).run();
      merged++;
      if (improvedDate) upgradedDates++;
      const refreshed = await database.prepare(`SELECT id, submission_id, occurred_at, status_at, status_date_source,
          detected_at, last_detected_at, observation_count, raw_status, normalized_status, source, confidence,
          notes, detected_automatically, manually_edited, created_at FROM status_events WHERE id = ?`)
        .bind(keeper.id).first<StoredStatusObservation>();
      if (refreshed) keepers[matchIndex] = refreshed;
    }
    await database.prepare(`UPDATE submissions SET website_status_at = COALESCE((
        SELECT e.status_at FROM status_events e
        WHERE e.submission_id = submissions.id AND e.status_at IS NOT NULL
          AND e.normalized_status = submissions.current_normalized_status
        ORDER BY e.status_at DESC, e.last_detected_at DESC LIMIT 1
      ), website_status_at), updated_at = updated_at
      WHERE id = ? AND NOT EXISTS (
        SELECT 1 FROM manual_field_overrides o WHERE o.entity_type = 'SUBMISSION'
          AND o.entity_id = submissions.id AND o.field_name = 'statusDate'
      )`).bind(submission.id).run();
  }
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ submissions: submissions.results.length, merged, upgradedDates })).run();
}

async function repairVerboseLegacyStatusEvents(database: D1Database): Promise<void> {
  const migrationId = "status_event_verbose_duplicate_reconciliation_v5";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;
  const submissions = await database.prepare("SELECT id, submitted_at FROM submissions").all<{ id: string; submitted_at: number | null }>();
  let merged = 0;
  for (const submission of submissions.results) {
    const rows = await database.prepare(`SELECT id, submission_id, occurred_at, status_at, status_date_source,
        detected_at, last_detected_at, observation_count, raw_status, normalized_status, source, confidence,
        notes, detected_automatically, manually_edited, created_at
      FROM status_events WHERE submission_id = ? ORDER BY created_at, id`).bind(submission.id).all<StoredStatusObservation>();
    const active: Array<StoredStatusObservation | null> = rows.results.slice();
    for (let leftIndex = 0; leftIndex < active.length; leftIndex++) {
      const left = active[leftIndex];
      if (!left) continue;
      for (let rightIndex = leftIndex + 1; rightIndex < active.length; rightIndex++) {
        const right = active[rightIndex];
        if (!right || left.normalized_status !== right.normalized_status) continue;
        const leftEffective = left.status_at ?? submission.submitted_at ?? left.occurred_at;
        const rightEffective = right.status_at ?? submission.submitted_at ?? right.occurred_at;
        if (new Date(leftEffective * 1000).toISOString().slice(0, 10) !== new Date(rightEffective * 1000).toISOString().slice(0, 10)) continue;
        const leftText = left.raw_status.normalize("NFKC").toLocaleLowerCase("en").replace(/\s+/g, " ").trim();
        const rightText = right.raw_status.normalize("NFKC").toLocaleLowerCase("en").replace(/\s+/g, " ").trim();
        const verboseDuplicate = leftText !== rightText && (leftText.includes(rightText) || rightText.includes(leftText))
          && Math.abs(leftText.length - rightText.length) >= 8;
        if (!verboseDuplicate) continue;
        const leftManual = Boolean(left.manually_edited) || left.status_date_source === "MANUAL" || left.confidence === "MANUAL";
        const rightManual = Boolean(right.manually_edited) || right.status_date_source === "MANUAL" || right.confidence === "MANUAL";
        const keeper = leftManual !== rightManual ? (leftManual ? left : right)
          : leftText.length <= rightText.length ? left : right;
        const duplicate = keeper.id === left.id ? right : left;
        const duplicateHasBetterDate = keeper.status_date_source !== "MANUAL" && duplicate.status_at !== null
          && (keeper.status_at === null || statusEvidenceRank(duplicate) > statusEvidenceRank(keeper));
        await database.prepare(`INSERT OR IGNORE INTO manual_field_overrides
            (id, owner_user_id, entity_type, entity_id, field_name, manual_value, automatic_value, created_at, updated_at)
          SELECT id || '-v5-' || ?, owner_user_id, entity_type, ?, field_name, manual_value, automatic_value, created_at, updated_at
          FROM manual_field_overrides WHERE entity_type = 'STATUS_EVENT' AND entity_id = ?`)
          .bind(keeper.id, keeper.id, duplicate.id).run();
        await database.prepare("DELETE FROM manual_field_overrides WHERE entity_type = 'STATUS_EVENT' AND entity_id = ?").bind(duplicate.id).run();
        await database.prepare(`UPDATE status_events SET
            status_at = CASE WHEN ? THEN ? ELSE status_at END,
            occurred_at = CASE WHEN ? THEN ? ELSE occurred_at END,
            status_date_source = CASE WHEN ? THEN ? ELSE status_date_source END,
            detected_at = MIN(COALESCE(detected_at, ?), ?),
            last_detected_at = MAX(COALESCE(last_detected_at, detected_at, ?), ?),
            observation_count = COALESCE(observation_count, 1) + COALESCE(?, 1)
          WHERE id = ?`).bind(duplicateHasBetterDate ? 1 : 0, duplicate.status_at,
            duplicateHasBetterDate ? 1 : 0, duplicate.status_at,
            duplicateHasBetterDate ? 1 : 0, duplicate.status_date_source ?? "JOURNAL",
            duplicate.detected_at ?? duplicate.created_at, duplicate.detected_at ?? duplicate.created_at,
            duplicate.last_detected_at ?? duplicate.detected_at ?? duplicate.created_at,
            duplicate.last_detected_at ?? duplicate.detected_at ?? duplicate.created_at,
            duplicate.observation_count, keeper.id).run();
        await database.prepare("DELETE FROM status_events WHERE id = ?").bind(duplicate.id).run();
        active[rightIndex] = null;
        if (duplicate.id === left.id) { active[leftIndex] = keeper; merged++; break; }
        merged++;
      }
    }
  }
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ submissions: submissions.results.length, merged })).run();
}

async function repairManualAutomaticStatusEventDuplicates(database: D1Database): Promise<void> {
  const migrationId = "status_event_manual_automatic_reconciliation_v6";
  const applied = await database.prepare("SELECT id FROM app_data_migrations WHERE id = ?")
    .bind(migrationId).first<{ id: string }>();
  if (applied) return;
  const submissions = await database.prepare("SELECT id FROM submissions").all<{ id: string }>();
  let merged = 0;
  for (const submission of submissions.results) {
    const rows = await database.prepare(`SELECT e.id, e.submission_id, e.occurred_at, e.status_at, e.status_date_source,
        e.detected_at, e.last_detected_at, e.observation_count, e.raw_status, e.normalized_status, e.source,
        e.confidence, e.notes, e.detected_automatically, e.manually_edited, e.created_at,
        EXISTS (SELECT 1 FROM manual_field_overrides o
          WHERE o.entity_type = 'STATUS_EVENT' AND o.entity_id = e.id) AS has_manual_override
      FROM status_events e WHERE e.submission_id = ? ORDER BY e.created_at, e.id`)
      .bind(submission.id).all<StoredStatusObservation & { has_manual_override: number }>();
    const active: Array<(StoredStatusObservation & { has_manual_override: number }) | null> = rows.results.slice();
    for (let leftIndex = 0; leftIndex < active.length; leftIndex++) {
      const left = active[leftIndex];
      if (!left) continue;
      for (let rightIndex = leftIndex + 1; rightIndex < active.length; rightIndex++) {
        const right = active[rightIndex];
        if (!right || left.normalized_status !== right.normalized_status) continue;
        if (!left.status_at || !right.status_at || !sameUtcDate(left.status_at, right.status_at)) continue;
        const leftText = left.raw_status.normalize("NFKC").toLocaleLowerCase("en").replace(/\s+/g, " ").trim();
        const rightText = right.raw_status.normalize("NFKC").toLocaleLowerCase("en").replace(/\s+/g, " ").trim();
        if (leftText !== rightText) continue;
        const leftManual = Boolean(left.manually_edited || left.has_manual_override)
          || left.status_date_source === "MANUAL" || left.confidence === "MANUAL" || left.source.startsWith("MANUAL");
        const rightManual = Boolean(right.manually_edited || right.has_manual_override)
          || right.status_date_source === "MANUAL" || right.confidence === "MANUAL" || right.source.startsWith("MANUAL");
        // Collapse only a manual/automatic pair. Two manually recorded events
        // may intentionally describe separate same-day workflow actions.
        if (leftManual === rightManual) continue;
        const keeper = leftManual ? left : right;
        const duplicate = leftManual ? right : left;
        await database.prepare(`INSERT OR IGNORE INTO manual_field_overrides
            (id, owner_user_id, entity_type, entity_id, field_name, manual_value, automatic_value, created_at, updated_at)
          SELECT id || '-v6-' || ?, owner_user_id, entity_type, ?, field_name, manual_value, automatic_value, created_at, updated_at
          FROM manual_field_overrides WHERE entity_type = 'STATUS_EVENT' AND entity_id = ?`)
          .bind(keeper.id, keeper.id, duplicate.id).run();
        await database.prepare("DELETE FROM manual_field_overrides WHERE entity_type = 'STATUS_EVENT' AND entity_id = ?")
          .bind(duplicate.id).run();
        await database.prepare(`UPDATE status_events SET
            detected_at = MIN(COALESCE(detected_at, ?), ?),
            last_detected_at = MAX(COALESCE(last_detected_at, detected_at, ?), ?),
            observation_count = COALESCE(observation_count, 1) + COALESCE(?, 1),
            import_fingerprint = COALESCE(import_fingerprint, ?)
          WHERE id = ?`).bind(
            duplicate.detected_at ?? duplicate.created_at, duplicate.detected_at ?? duplicate.created_at,
            duplicate.last_detected_at ?? duplicate.detected_at ?? duplicate.created_at,
            duplicate.last_detected_at ?? duplicate.detected_at ?? duplicate.created_at,
            duplicate.observation_count,
            statusImportFingerprint(duplicate.source, duplicate.raw_status, duplicate.normalized_status, duplicate.status_at),
            keeper.id,
          ).run();
        await database.prepare("DELETE FROM status_events WHERE id = ?").bind(duplicate.id).run();
        merged++;
        if (duplicate.id === left.id) {
          active[leftIndex] = keeper;
          active[rightIndex] = null;
          break;
        }
        active[rightIndex] = null;
      }
    }
  }
  await database.prepare("INSERT INTO app_data_migrations (id, details_json) VALUES (?, ?)")
    .bind(migrationId, JSON.stringify({ submissions: submissions.results.length, merged })).run();
}

async function refreshPaperProjections(database: D1Database, ownerUserId: string): Promise<void> {
  const dateOnlyId = (column: string) => `(lower(substr(${column}, 1, 3)) IN ('jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec')
    AND substr(${column}, 4) GLOB '[-_/][0-9][0-9][0-9][0-9]')`;
  await database.prepare(`UPDATE manuscripts SET current_submission_id = (
      SELECT s.id FROM submissions s WHERE s.manuscript_id = manuscripts.id
      AND NOT (COALESCE(${dateOnlyId("s.external_submission_id")}, 0) AND 1 = (
        SELECT COUNT(*) FROM submissions peer WHERE peer.manuscript_id = s.manuscript_id
          AND peer.journal_id = s.journal_id AND peer.submitted_at = s.submitted_at AND peer.archived = 0
          AND peer.external_submission_id <> '' AND NOT ${dateOnlyId("peer.external_submission_id")}
      ))
      ORDER BY CASE WHEN s.current_normalized_status IN ('REJECTED', 'WITHDRAWN') THEN 1
          WHEN s.current_normalized_status = 'DRAFT' THEN 2 ELSE 3 END DESC,
        COALESCE(s.submitted_at, s.website_status_at, s.current_status_since, s.updated_at) DESC,
        COALESCE(s.website_status_at, s.current_status_since, s.updated_at) DESC, s.created_at DESC LIMIT 1
    ) WHERE owner_user_id = ? AND (current_submission_manually_selected = 0 OR current_submission_id IS NULL
      OR NOT EXISTS (SELECT 1 FROM submissions selected WHERE selected.id = manuscripts.current_submission_id AND selected.manuscript_id = manuscripts.id))`)
    .bind(ownerUserId).run();
  await database.prepare(`UPDATE manuscripts SET current_status = COALESCE((
      SELECT s.current_normalized_status FROM submissions s WHERE s.id = manuscripts.current_submission_id
    ), 'DRAFT'), updated_at = updated_at WHERE owner_user_id = ?`).bind(ownerUserId).run();
}

export async function getDashboard(owner: Owner): Promise<DashboardData> {
  const database = db();
  await refreshPaperProjections(database, owner.id);
  const [submissionResult, manuscriptResult, journalResult, credentialResult, historyResult, notificationResult, duplicateReviewResult, overrideResult, orcid, sourceConnectionResult, externalSourceResult, paperEventResult] = await Promise.all([
    database.prepare(`SELECT
      s.id, s.manuscript_id, m.title AS manuscript_title, m.internal_reference,
      s.journal_id, j.name AS journal_name, j.short_name AS journal_short_name,
      sp.key AS submission_platform_key, sp.name AS submission_platform_name,
      (SELECT site_key FROM journal_site_mappings map WHERE map.journal_id = j.id ORDER BY map.manually_confirmed DESC, map.updated_at DESC LIMIT 1) AS site_key,
      s.external_submission_id, s.tracking_url, s.submitted_at,
      s.current_raw_status, s.current_normalized_status, s.current_status_confidence,
      s.current_status_since, s.website_status_at, s.status_last_checked_at, s.adapter_status, s.archived,
      (SELECT event.status_at FROM status_events event WHERE event.submission_id = s.id
        AND event.normalized_status = s.current_normalized_status AND event.status_at IS NOT NULL
        ORDER BY CASE event.status_date_source WHEN 'MANUAL' THEN 4 WHEN 'JOURNAL' THEN 3 WHEN 'SUBMISSION' THEN 2 ELSE 1 END DESC,
          event.status_at DESC, event.detected_at DESC LIMIT 1) AS current_event_status_at,
      (SELECT event.status_date_source FROM status_events event WHERE event.submission_id = s.id
        AND event.normalized_status = s.current_normalized_status AND event.status_at IS NOT NULL
        ORDER BY CASE event.status_date_source WHEN 'MANUAL' THEN 4 WHEN 'JOURNAL' THEN 3 WHEN 'SUBMISSION' THEN 2 ELSE 1 END DESC,
          event.status_at DESC, event.detected_at DESC LIMIT 1) AS current_event_status_date_source,
      d.id AS deadline_id, d.due_at AS deadline_at, d.revision_type,
      tr.id AS tracking_run_id, tr.outcome AS tracking_outcome, tr.started_at AS tracking_started_at,
      tr.error_message AS tracking_error, tr.diagnostic_code AS tracking_diagnostic_code,
      tr.detected_raw_status, tr.detected_normalized_status, tr.metadata_json AS tracking_metadata_json,
      ts.kind AS tracking_mode, ts.check_interval_minutes AS tracking_interval_minutes,
      ts.enabled AS tracking_enabled, ts.credential_id AS tracking_credential_id,
      tc.label AS tracking_credential_label
      FROM submissions s
      JOIN manuscripts m ON m.id = s.manuscript_id
      JOIN journals j ON j.id = s.journal_id
      LEFT JOIN submission_platforms sp ON sp.id = s.submission_platform_id
      LEFT JOIN deadlines d ON d.id = (
        SELECT id FROM deadlines WHERE submission_id = s.id AND status = 'OPEN' ORDER BY due_at LIMIT 1
      )
      LEFT JOIN tracking_runs tr ON tr.id = (
        SELECT id FROM tracking_runs WHERE submission_id = s.id ORDER BY started_at DESC LIMIT 1
      )
      LEFT JOIN tracking_sources ts ON ts.id = (
        SELECT id FROM tracking_sources WHERE submission_id = s.id ORDER BY created_at DESC LIMIT 1
      )
      LEFT JOIN tracking_credentials tc ON tc.id = ts.credential_id
      WHERE s.owner_user_id = ?
      ORDER BY s.archived,
        MAX(
          COALESCE(s.website_status_at, 0),
          COALESCE((SELECT MAX(event.occurred_at) FROM status_events event WHERE event.submission_id = s.id), 0),
          COALESCE(s.submitted_at, 0),
          s.updated_at
        ) DESC`).bind(owner.id).all<D1Row>(),
    database.prepare(`SELECT m.id, m.title, m.internal_reference, m.current_status, m.current_submission_id,
      m.current_submission_manually_selected, m.doi, m.preprint_doi, m.archived,
      (SELECT COUNT(*) FROM submissions s WHERE s.manuscript_id = m.id) AS submission_count
      FROM manuscripts m WHERE m.owner_user_id = ? ORDER BY m.archived, m.title`).bind(owner.id).all<D1Row>(),
    database.prepare(`SELECT j.id, j.name, j.short_name, j.issn, j.eissn, j.submission_url, j.ranking_json, j.indexing_json, j.archived,
      p.key AS platform_key, p.name AS platform_name,
      (SELECT site_key FROM journal_site_mappings map WHERE map.journal_id = j.id ORDER BY map.manually_confirmed DESC, map.updated_at DESC LIMIT 1) AS site_key,
      (SELECT COUNT(*) FROM submissions s WHERE s.journal_id = j.id) AS submission_count
      FROM journals j
      LEFT JOIN submission_platforms p ON p.id = j.submission_platform_id
      WHERE j.owner_user_id = ? ORDER BY j.archived, j.name`).bind(owner.id).all<D1Row>(),
    database.prepare(`SELECT c.id, c.label, c.kind, c.expires_at, c.last_used_at,
      p.key AS platform_key, p.name AS platform_name
      FROM tracking_credentials c JOIN submission_platforms p ON p.id = c.submission_platform_id
      WHERE c.owner_user_id = ? ORDER BY c.label`).bind(owner.id).all<D1Row>(),
    database.prepare(`SELECT e.id, e.submission_id, e.occurred_at,
      e.status_at AS effective_status_at,
      CASE WHEN e.status_date_source IN ('MANUAL', 'JOURNAL', 'SUBMISSION', 'INFERRED') THEN e.status_date_source
        WHEN e.status_at IS NOT NULL THEN 'JOURNAL' ELSE 'INFERRED' END AS status_date_source,
      e.detected_at, COALESCE(e.last_detected_at, e.detected_at) AS last_detected_at,
      COALESCE(e.observation_count, 1) AS observation_count, e.raw_status, e.normalized_status,
      e.notes, e.source, m.title AS manuscript_title, j.name AS journal_name
      FROM status_events e JOIN submissions s ON s.id = e.submission_id
      JOIN manuscripts m ON m.id = s.manuscript_id JOIN journals j ON j.id = s.journal_id
      WHERE s.owner_user_id = ? ORDER BY e.status_at IS NULL, e.status_at DESC,
        COALESCE(e.last_detected_at, e.detected_at) DESC, e.id DESC`).bind(owner.id).all<D1Row>(),
    database.prepare("SELECT id, submission_id, type, title, body, created_at FROM notifications WHERE owner_user_id = ? AND read_at IS NULL ORDER BY created_at DESC LIMIT 50").bind(owner.id).all<D1Row>(),
    database.prepare("SELECT manuscript_a_id, manuscript_b_id FROM manuscript_duplicate_reviews WHERE owner_user_id = ? AND status = 'DISMISSED'")
      .bind(owner.id).all<{ manuscript_a_id: string; manuscript_b_id: string }>(),
    database.prepare("SELECT entity_type, entity_id, field_name FROM manual_field_overrides WHERE owner_user_id = ?")
      .bind(owner.id).all<{ entity_type: string; entity_id: string; field_name: string }>(),
    database.prepare("SELECT orcid, display_name FROM orcid_profiles WHERE user_id = ?").bind(owner.id).first<{ orcid: string; display_name: string | null }>(),
    database.prepare(`SELECT id, platform_key, label, dashboard_url, last_scanned_at, last_error
      FROM external_source_connections WHERE owner_user_id = ? ORDER BY platform_key, label`).bind(owner.id).all<D1Row>(),
    database.prepare(`SELECT id, platform_key, external_key, manuscript_id, submission_id, title, journal_name,
      detail_url, current_raw_status, latest_progress, match_confidence, match_method, last_seen_at
      FROM external_source_records WHERE owner_user_id = ? ORDER BY last_seen_at DESC, title`).bind(owner.id).all<D1Row>(),
    database.prepare(`SELECT me.id, me.manuscript_id, me.submission_id, me.occurred_at, me.type, me.title, me.notes, me.source
      FROM manuscript_events me JOIN manuscripts m ON m.id = me.manuscript_id
      WHERE m.owner_user_id = ? ORDER BY me.occurred_at DESC, me.id DESC`).bind(owner.id).all<D1Row>(),
  ]);

  const overrideFields = new Map<string, string[]>();
  for (const override of overrideResult.results) {
    const key = `${override.entity_type}:${override.entity_id}`;
    overrideFields.set(key, [...(overrideFields.get(key) ?? []), override.field_name]);
  }
  const submissions = submissionResult.results.map((row) => mapSubmission(row, overrideFields.get(`SUBMISSION:${String(row.id)}`) ?? []));
  const now = unix();
  const manuscriptRecords = manuscriptResult.results.map((row) => ({
    id: String(row.id), title: String(row.title), reference: String(row.internal_reference), status: String(row.current_status),
    currentSubmissionId: nullableString(row.current_submission_id),
    currentSubmissionManuallySelected: Boolean(row.current_submission_manually_selected),
    doi: nullableString(row.doi), preprintDoi: nullableString(row.preprint_doi),
    archived: Boolean(row.archived), submissionCount: Number(row.submission_count),
    manualFields: overrideFields.get(`MANUSCRIPT:${String(row.id)}`) ?? [],
  }));
  const submissionById = new Map(submissions.map((submission) => [submission.id, submission]));
  const paperStates: DashboardData["paperStates"] = manuscriptRecords.map((paper) => {
    const current = paper.currentSubmissionId ? submissionById.get(paper.currentSubmissionId) ?? null : null;
    const normalizedStatus = current?.normalizedStatus ?? (paper.status in STATUS_LABELS ? paper.status as NormalizedStatus : "DRAFT");
    const archived = paper.archived || Boolean(current?.archived);
    const active = !archived && Boolean(current) && ACTIVE_STATUSES.has(normalizedStatus);
    const reason = archived
      ? current?.archived ? "Current journal submission is archived" : "Paper is archived"
      : active ? `${STATUS_LABELS[normalizedStatus]} at ${current?.journalName ?? "current journal"}`
      : current ? `${STATUS_LABELS[normalizedStatus]} is the current terminal state` : "No journal submission yet";
    return {
      manuscriptId: paper.id,
      currentSubmissionId: current?.id ?? null,
      normalizedStatus,
      rawStatus: current?.rawStatus ?? "Draft",
      statusDate: current?.statusDate ?? null,
      active,
      archived,
      reason,
    };
  });
  const activePaperStates = paperStates.filter((paper) => paper.active);
  const currentSubmissions = paperStates.map((paper) => paper.currentSubmissionId ? submissionById.get(paper.currentSubmissionId) ?? null : null);
  const dismissedPairs = new Set(duplicateReviewResult.results.map((row) => orderedManuscriptPair(row.manuscript_a_id, row.manuscript_b_id).join("|")));
  return {
    owner,
    orcid: {
      configured: Boolean(runtimeEnv("ORCID_CLIENT_ID") && runtimeEnv("ORCID_CLIENT_SECRET")),
      connected: Boolean(orcid),
      id: orcid?.orcid ?? null,
      displayName: orcid?.display_name ?? null,
    },
    submissions,
    manuscripts: manuscriptRecords,
    paperStates,
    journals: journalResult.results.map((row) => {
      const rankingNote = parseJournalVerificationNote(nullableString(row.ranking_json));
      return {
        id: String(row.id), name: String(row.name), shortName: nullableString(row.short_name),
        ...(nullableString(row.issn) ? { issn: nullableString(row.issn) } : {}),
        ...(nullableString(row.eissn) ? { eissn: nullableString(row.eissn) } : {}),
        platform: nullableString(row.platform_name),
        platformKey: nullableString(row.platform_key), submissionUrl: nullableString(row.submission_url), siteKey: nullableString(row.site_key),
        ranking: parseJournalRanking(nullableString(row.ranking_json), nullableString(row.indexing_json)),
        ...(rankingNote ? { rankingNote } : {}),
        reviewTimes: journalReviewTimes({ name: String(row.name), issn: nullableString(row.issn), eissn: nullableString(row.eissn) }),
        archived: Boolean(row.archived), submissionCount: Number(row.submission_count),
      };
    }),
    credentials: credentialResult.results.map((row) => ({
      id: String(row.id), label: String(row.label), platformKey: String(row.platform_key), platformName: String(row.platform_name),
      kind: String(row.kind), expiresAt: nullableNumber(row.expires_at), lastUsedAt: nullableNumber(row.last_used_at),
    })),
    sourceConnections: sourceConnectionResult.results.map((row) => ({ id: String(row.id), platformKey: String(row.platform_key), label: String(row.label), dashboardUrl: nullableString(row.dashboard_url), lastScannedAt: nullableNumber(row.last_scanned_at), lastError: nullableString(row.last_error) })),
    externalSourceRecords: externalSourceResult.results.map((row) => ({ id: String(row.id), platformKey: String(row.platform_key), externalKey: String(row.external_key), manuscriptId: nullableString(row.manuscript_id), submissionId: nullableString(row.submission_id), title: String(row.title), journalName: nullableString(row.journal_name), detailUrl: String(row.detail_url), currentRawStatus: nullableString(row.current_raw_status), latestProgress: nullableString(row.latest_progress), matchConfidence: String(row.match_confidence), matchMethod: nullableString(row.match_method), lastSeenAt: Number(row.last_seen_at) })),
    paperEvents: paperEventResult.results.map((row) => ({ id: String(row.id), manuscriptId: String(row.manuscript_id), submissionId: nullableString(row.submission_id), occurredAt: Number(row.occurred_at), type: String(row.type), title: String(row.title), notes: nullableString(row.notes), source: String(row.source) })),
    history: historyResult.results.map((row) => ({
      id: String(row.id), submissionId: String(row.submission_id), occurredAt: Number(row.occurred_at),
      statusAt: nullableNumber(row.effective_status_at), statusDateSource: String(row.status_date_source) as "JOURNAL" | "MANUAL" | "SUBMISSION" | "INFERRED", detectedAt: nullableNumber(row.detected_at) ?? Number(row.occurred_at),
      lastDetectedAt: nullableNumber(row.last_detected_at) ?? nullableNumber(row.detected_at) ?? Number(row.occurred_at),
      observationCount: nullableNumber(row.observation_count) ?? 1,
      rawStatus: String(row.raw_status), normalizedStatus: String(row.normalized_status), notes: nullableString(row.notes),
      source: String(row.source), manualFields: overrideFields.get(`STATUS_EVENT:${String(row.id)}`) ?? [],
      manuscriptTitle: String(row.manuscript_title), journalName: String(row.journal_name),
    })),
    notifications: notificationResult.results.map((row) => ({ id: String(row.id), submissionId: nullableString(row.submission_id), type: String(row.type), title: String(row.title), body: String(row.body), createdAt: Number(row.created_at) })),
    duplicateSuggestions: buildDuplicateSuggestions(manuscriptRecords, submissions, dismissedPairs),
    summary: {
      total: submissions.length,
      papers: paperStates.filter((item) => !item.archived).length,
      active: activePaperStates.length,
      revision: activePaperStates.filter((item) => ["REVISION_REQUESTED", "MINOR_REVISION", "MAJOR_REVISION", "REVISION_SUBMITTED"].includes(item.normalizedStatus)).length,
      accepted: paperStates.filter((item) => !item.archived && ["ACCEPTED", "PRODUCTION", "PUBLISHED"].includes(item.normalizedStatus)).length,
      rejected: paperStates.filter((item) => !item.archived && item.normalizedStatus === "REJECTED").length,
      archived: paperStates.filter((item) => item.archived).length,
      attention: currentSubmissions.filter((item) => item && !item.archived && item.deadlineAt !== null && item.deadlineAt - now <= 7 * 86400).length,
    },
  };
}

function mapSubmission(row: D1Row, manualFields: string[] = []): DashboardSubmission {
  const trackingMetadata = safeJson(row.tracking_metadata_json);
  const platform = isRecord(trackingMetadata.platform) ? trackingMetadata.platform : null;
  const websiteStatusAt = nullableNumber(row.website_status_at);
  const submittedAt = nullableNumber(row.submitted_at);
  const currentEventStatusAt = nullableNumber(row.current_event_status_at);
  const statusSince = Number(row.current_status_since);
  const statusDate = websiteStatusAt ?? currentEventStatusAt ?? submittedAt;
  const inferredStatusDateSource = nullableString(row.current_event_status_date_source);
  const trackingUrl = nullableString(row.tracking_url);
  const trackingMode = normalizeTrackingMode(nullableString(row.tracking_mode), Boolean(trackingUrl));
  const trackingCredentialId = nullableString(row.tracking_credential_id);
  const adapterStatus = String(row.adapter_status);
  const trackingEnabled = row.tracking_enabled === null || row.tracking_enabled === undefined ? Boolean(trackingUrl) : Boolean(row.tracking_enabled);
  const automaticTrackingConfigured = trackingEnabled
    && ((trackingMode === "ACCOUNT_SESSION" && Boolean(trackingCredentialId)) || trackingMode === "PUBLIC_URL");
  const automaticTrackingAvailable = automaticTrackingConfigured
    && !["MANUAL_ONLY", "AUTH_REQUIRED", "BROWSER_SCAN"].includes(adapterStatus);
  const trackingCapabilityReason = automaticTrackingAvailable
    ? trackingMode === "ACCOUNT_SESSION" ? "Authenticated platform checks are available." : "The saved URL can be checked automatically."
    : trackingMode === "BROWSER_SESSION" || adapterStatus === "BROWSER_SCAN"
      ? "This submission currently uses a user-initiated browser scan."
      : adapterStatus === "AUTH_REQUIRED"
        ? "A valid platform account connection is required before automatic checks can run."
        : trackingMode === "MANUAL" || adapterStatus === "MANUAL_ONLY"
          ? "No working automatic tracking method is configured."
          : "Automatic tracking is not currently available for this submission.";
  const assistedTrackingAvailable = Boolean(trackingUrl)
    && ["editorial-manager", "scholarone", "snapp", "taylor-francis", "mdpi"].includes(nullableString(row.submission_platform_key) ?? "");
  return {
    id: String(row.id), manuscriptId: String(row.manuscript_id), manuscriptTitle: String(row.manuscript_title),
    manuscriptReference: String(row.internal_reference), journalId: String(row.journal_id), journalName: String(row.journal_name),
    journalShortName: nullableString(row.journal_short_name), platformKey: nullableString(row.submission_platform_key),
    platformName: nullableString(row.submission_platform_name), siteKey: nullableString(row.site_key), externalSubmissionId: nullableString(row.external_submission_id),
    trackingUrl, submittedAt, rawStatus: String(row.current_raw_status),
    normalizedStatus: String(row.current_normalized_status) as NormalizedStatus, confidence: String(row.current_status_confidence),
    statusSince, websiteStatusAt, statusDate,
    statusDateSource: manualFields.includes("statusDate")
      ? "JOURNAL"
      : websiteStatusAt || currentEventStatusAt
        ? inferredStatusDateSource === "SUBMISSION" ? "SUBMISSION" : inferredStatusDateSource === "INFERRED" ? "INFERRED" : "JOURNAL"
        : submittedAt ? "SUBMISSION" : "INFERRED",
    manualFields,
    lastCheckedAt: nullableNumber(row.status_last_checked_at), adapterStatus,
    deadlineId: nullableString(row.deadline_id), deadlineAt: nullableNumber(row.deadline_at), revisionType: nullableString(row.revision_type), archived: Boolean(row.archived),
    trackingMode,
    trackingIntervalMinutes: nullableNumber(row.tracking_interval_minutes) ?? 1440,
    trackingEnabled,
    automaticTrackingAvailable,
    automaticTrackingConfigured,
    assistedTrackingAvailable,
    trackingCapabilityReason,
    trackingCredentialId,
    trackingCredentialLabel: nullableString(row.tracking_credential_label),
    tracking: row.tracking_run_id ? {
      runId: String(row.tracking_run_id), outcome: String(row.tracking_outcome), checkedAt: Number(row.tracking_started_at),
      error: nullableString(row.tracking_error), diagnosticCode: nullableString(row.tracking_diagnostic_code),
      detectedRawStatus: nullableString(row.detected_raw_status), detectedNormalizedStatus: nullableString(row.detected_normalized_status),
      detectedStatusDate: nullableString(trackingMetadata.statusDate),
      platformKey: platform ? nullableString(platform.key) : null, platformName: platform ? nullableString(platform.name) : null,
      pageTitle: nullableString(trackingMetadata.pageTitle), finalUrl: nullableString(trackingMetadata.finalUrl),
      loginRequired: Boolean(trackingMetadata.loginRequired),
    } : null,
  };
}

function buildDuplicateSuggestions(
  manuscripts: DashboardData["manuscripts"],
  submissions: DashboardSubmission[],
  dismissedPairs: Set<string>,
): DashboardData["duplicateSuggestions"] {
  const latestByManuscript = new Map<string, DashboardSubmission>();
  for (const submission of submissions) {
    const current = latestByManuscript.get(submission.manuscriptId);
    if (!current || (submission.submittedAt ?? submission.statusSince) > (current.submittedAt ?? current.statusSince)) {
      latestByManuscript.set(submission.manuscriptId, submission);
    }
  }
  const suggestions: DashboardData["duplicateSuggestions"] = [];
  const candidates = manuscripts.filter((manuscript) => !manuscript.archived);
  for (let leftIndex = 0; leftIndex < candidates.length; leftIndex++) {
    for (let rightIndex = leftIndex + 1; rightIndex < candidates.length; rightIndex++) {
      const left = candidates[leftIndex];
      const right = candidates[rightIndex];
      const pair = orderedManuscriptPair(left.id, right.id).join("|");
      if (dismissedPairs.has(pair)) continue;
      const sameDoi = Boolean(left.doi && right.doi && left.doi.toLowerCase() === right.doi.toLowerCase())
        || Boolean(left.preprintDoi && right.preprintDoi && left.preprintDoi.toLowerCase() === right.preprintDoi.toLowerCase());
      const similarity = paperTitleSimilarity(left.title, right.title);
      if (!sameDoi && similarity < 0.72) continue;
      const leftLatest = latestByManuscript.get(left.id) ?? null;
      const rightLatest = latestByManuscript.get(right.id) ?? null;
      suggestions.push({
        leftManuscriptId: left.id,
        rightManuscriptId: right.id,
        leftTitle: left.title,
        rightTitle: right.title,
        similarity,
        reason: sameDoi ? "Matching DOI or preprint DOI" : similarity === 1 ? "Exact title match" : `${Math.round(similarity * 100)}% title overlap`,
        leftLatest: leftLatest ? { journalName: leftLatest.journalName, status: leftLatest.normalizedStatus, statusDate: leftLatest.websiteStatusAt } : null,
        rightLatest: rightLatest ? { journalName: rightLatest.journalName, status: rightLatest.normalizedStatus, statusDate: rightLatest.websiteStatusAt } : null,
      });
    }
  }
  return suggestions.sort((left, right) => right.similarity - left.similarity).slice(0, 12);
}

async function findExistingManuscriptForImport(database: D1Database, ownerUserId: string, title: string): Promise<{ id: string } | null> {
  const candidates = await database.prepare("SELECT id, title FROM manuscripts WHERE owner_user_id = ? AND archived = 0")
    .bind(ownerUserId).all<{ id: string; title: string }>();
  const ranked = candidates.results
    .map((candidate) => ({ id: candidate.id, score: paperTitleSimilarity(candidate.title, title) }))
    .filter((candidate) => candidate.score >= 0.9)
    .sort((left, right) => right.score - left.score);
  if (!ranked.length) return null;
  if (ranked.length > 1 && ranked[0].score - ranked[1].score < 0.08) return null;
  return { id: ranked[0].id };
}

function nullableString(value: unknown): string | null { return value === null || value === undefined ? null : String(value); }
function nullableNumber(value: unknown): number | null { return value === null || value === undefined ? null : Number(value); }

function runtimeEnv(key: string): string | undefined {
  return (env as unknown as Record<string, string | undefined>)[key] ?? process.env[key];
}
function trackingCredentialKey(): string {
  const key = runtimeEnv("TRACKING_CREDENTIAL_KEY");
  if (!key) throw new Error("Journal account encryption is not configured.");
  return key;
}
function normalizeTrackingMode(value: string | null, hasUrl: boolean): DashboardSubmission["trackingMode"] {
  if (value === "ACCOUNT_SESSION" || value === "BROWSER_SESSION" || value === "MANUAL" || value === "PUBLIC_URL") return value;
  if (value === "TRACKING_URL") return "PUBLIC_URL";
  return hasUrl ? "PUBLIC_URL" : "MANUAL";
}
function publicTrackingAdapterKey(value: string | URL): "scholarone-url" | "snapp-public-url" | "generic-tracking-url" {
  const url = value instanceof URL ? value : new URL(value);
  const platform = detectPlatform(url);
  if (platform.key === "scholarone") return "scholarone-url";
  if (platform.key === "snapp") return "snapp-public-url";
  return "generic-tracking-url";
}
function isSingleSnappSubmissionUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return detectPlatform(url).key === "snapp" && /\/(?:submission|submission-details)\/[a-z0-9-]{8,}(?:\/|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}
function platformSiteKeyFromUrl(platformKey: string, value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (platformKey === "snapp") return "springer-nature";
    const firstPath = url.pathname.split("/").filter(Boolean)[0]?.toLowerCase();
    return firstPath || url.hostname.toLowerCase();
  } catch { return null; }
}
function isRecord(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
function safeJson(value: unknown): Record<string, unknown> {
  if (typeof value !== "string" || !value) return {};
  try { const parsed: unknown = JSON.parse(value); return isRecord(parsed) ? parsed : {}; }
  catch { return {}; }
}

function parseStringArray(value: unknown): string[] {
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}

export async function createManuscript(owner: Owner, input: { title: string; reference: string; type?: string; notes?: string }) {
  const manuscriptId = id("manuscript");
  await db().batch([
    db().prepare(`INSERT INTO manuscripts (id, owner_user_id, internal_reference, title, manuscript_type, notes)
      VALUES (?, ?, ?, ?, ?, ?)`).bind(manuscriptId, owner.id, input.reference, input.title, input.type ?? null, input.notes ?? null),
    db().prepare(`INSERT INTO manuscript_events (id, manuscript_id, type, title, source)
      VALUES (?, ?, 'CREATED', 'Manuscript created', 'MANUAL')`).bind(id("event"), manuscriptId),
    audit(owner.id, "CREATE", "Manuscript", manuscriptId),
  ]);
  return manuscriptId;
}

export async function createJournal(owner: Owner, input: { journalId?: string; name: string; shortName?: string; publisher?: string; platform?: string; submissionUrl?: string }) {
  const database = db();
  let publisherId: string | null = null;
  if (input.publisher) {
    const existing = await database.prepare("SELECT id FROM publishers WHERE name = ?").bind(input.publisher).first<{ id: string }>();
    publisherId = existing?.id ?? id("publisher");
    if (!existing) await database.prepare("INSERT INTO publishers (id, name) VALUES (?, ?)").bind(publisherId, input.publisher).run();
  }
  const platformKey = input.platform || "manual";
  let platform = await database.prepare("SELECT id FROM submission_platforms WHERE key = ?").bind(platformKey).first<{ id: string }>();
  if (!platform) {
    const platformId = id("platform");
    const platformDefinition = ({
      scholarone: { name: "ScholarOne Manuscripts", support: "EXPERIMENTAL", adapter: "scholarone-url" },
      "editorial-manager": { name: "Editorial Manager", support: "SUPPORTED", adapter: "editorial-manager" },
      snapp: { name: "Springer Nature Snapp", support: "EXPERIMENTAL", adapter: "snapp-public-url" },
      "taylor-francis": { name: "Taylor & Francis Submission Portal", support: "SUPPORTED", adapter: "taylor-francis-browser" },
      mdpi: { name: "MDPI SuSy", support: "SUPPORTED", adapter: "mdpi-browser" },
      ojs: { name: "Open Journal Systems", support: "MANUAL_ONLY", adapter: "manual" },
      custom: { name: "Custom system", support: "MANUAL_ONLY", adapter: "manual" },
      manual: { name: "Manual / unknown", support: "MANUAL_ONLY", adapter: "manual" },
    } as Record<string, { name: string; support: string; adapter: string }>)[platformKey]
      ?? { name: platformKey, support: "MANUAL_ONLY", adapter: "manual" };
    await database.prepare("INSERT INTO submission_platforms (id, key, name, support_level, adapter_key) VALUES (?, ?, ?, ?, ?)")
      .bind(platformId, platformKey, platformDefinition.name, platformDefinition.support, platformDefinition.adapter).run();
    platform = { id: platformId };
  }
  if (input.journalId) await assertOwned("journals", input.journalId, owner.id);
  const existingJournal = input.journalId
    ? { id: input.journalId }
    : await database.prepare(`SELECT id FROM journals WHERE owner_user_id = ? AND
        (lower(name) = lower(?) OR (? IS NOT NULL AND submission_url = ?)) ORDER BY created_at LIMIT 1`)
      .bind(owner.id, input.name, input.submissionUrl ?? null, input.submissionUrl ?? null).first<{ id: string }>();
  const journalId = existingJournal?.id ?? id("journal");
  if (existingJournal) {
    await database.batch([
      database.prepare(`UPDATE journals SET name = ?, short_name = COALESCE(?, short_name), publisher_id = COALESCE(?, publisher_id),
        submission_platform_id = ?, submission_url = COALESCE(?, submission_url), archived = 0, updated_at = unixepoch()
        WHERE id = ? AND owner_user_id = ?`).bind(input.name, input.shortName ?? null, publisherId, platform.id, input.submissionUrl ?? null, journalId, owner.id),
      audit(owner.id, "UPDATE", "Journal", journalId),
    ]);
  } else {
    await database.batch([
      database.prepare(`INSERT INTO journals (id, owner_user_id, name, short_name, publisher_id, submission_platform_id, submission_url)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind(journalId, owner.id, input.name, input.shortName ?? null, publisherId, platform.id, input.submissionUrl ?? null),
      audit(owner.id, "CREATE", "Journal", journalId),
    ]);
  }
  const siteKey = platformSiteKeyFromUrl(platformKey, input.submissionUrl);
  if (siteKey) {
    await database.prepare(`INSERT INTO journal_site_mappings
        (id, owner_user_id, platform_key, site_key, journal_id, source, manually_confirmed)
      VALUES (?, ?, ?, ?, ?, 'MANUAL', 1)
      ON CONFLICT(owner_user_id, platform_key, site_key) DO UPDATE SET journal_id = excluded.journal_id,
        source = 'MANUAL', manually_confirmed = 1, updated_at = unixepoch()`)
      .bind(id("site_mapping"), owner.id, platformKey, siteKey, journalId).run();
  }
  return journalId;
}

export async function createSubmission(owner: Owner, input: {
  manuscriptId: string; journalId: string; externalId?: string; submittedAt?: string; trackingUrl?: string;
  rawStatus: string; normalizedStatus: NormalizedStatus;
}) {
  await assertOwned("manuscripts", input.manuscriptId, owner.id);
  await assertOwned("journals", input.journalId, owner.id);
  const existing = input.externalId
    ? await db().prepare(`SELECT id FROM submissions WHERE owner_user_id = ? AND lower(external_submission_id) = lower(?)
        ORDER BY updated_at DESC LIMIT 1`).bind(owner.id, canonicalPlatformManuscriptId("scholarone", input.externalId)).first<{ id: string }>()
    : input.trackingUrl
      ? await db().prepare("SELECT id FROM submissions WHERE owner_user_id = ? AND tracking_url = ? ORDER BY updated_at DESC LIMIT 1")
        .bind(owner.id, input.trackingUrl).first<{ id: string }>()
      : await db().prepare(`SELECT id FROM submissions WHERE owner_user_id = ? AND manuscript_id = ? AND journal_id = ?
          ORDER BY COALESCE(submitted_at, current_status_since, updated_at) DESC LIMIT 1`)
        .bind(owner.id, input.manuscriptId, input.journalId).first<{ id: string }>();
  if (existing) {
    await editSubmission(owner, {
      submissionId: existing.id,
      manuscriptId: input.manuscriptId,
      journalId: input.journalId,
      externalId: input.externalId,
      submittedAt: input.submittedAt,
      trackingUrl: input.trackingUrl,
      rawStatus: input.rawStatus,
      normalizedStatus: input.normalizedStatus,
      makeCurrent: true,
    });
    return existing.id;
  }
  const submissionId = id("submission");
  const occurredAt = input.submittedAt ? unix(new Date(`${input.submittedAt}T12:00:00Z`)) : unix();
  let trackingEligible = false;
  let trackingAdapterKey: "scholarone-url" | "snapp-public-url" | "generic-tracking-url" = "generic-tracking-url";
  if (input.trackingUrl) {
    try {
      const trackingUrl = validatePublicTrackingUrl(input.trackingUrl);
      trackingEligible = true;
      trackingAdapterKey = publicTrackingAdapterKey(trackingUrl);
    }
    catch { trackingEligible = false; }
  }
  await db().batch([
    db().prepare(`INSERT INTO submissions (id, owner_user_id, manuscript_id, journal_id, external_submission_id, submitted_at,
      tracking_url, current_raw_status, current_normalized_status, current_status_confidence, current_status_since, adapter_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, ?)`).bind(
      submissionId, owner.id, input.manuscriptId, input.journalId, input.externalId ?? null, occurredAt,
      input.trackingUrl ?? null, input.rawStatus, input.normalizedStatus, occurredAt, trackingEligible ? "EXPERIMENTAL" : "MANUAL_ONLY",
    ),
    db().prepare(`INSERT INTO status_events (id, submission_id, occurred_at, status_at, status_date_source, detected_at, last_detected_at, raw_status, normalized_status, source, confidence, created_by_user_id)
      VALUES (?, ?, ?, ?, 'MANUAL', ?, ?, ?, ?, 'MANUAL', 'MANUAL', ?)`).bind(id("status"), submissionId, occurredAt, occurredAt, unix(), unix(), input.rawStatus, input.normalizedStatus, owner.id),
    db().prepare(`INSERT INTO manuscript_events (id, manuscript_id, submission_id, occurred_at, type, title, source)
      VALUES (?, ?, ?, ?, 'SUBMITTED', 'Submitted to journal', 'MANUAL')`).bind(id("event"), input.manuscriptId, submissionId, occurredAt),
    db().prepare(`UPDATE manuscripts SET current_status = ?, current_submission_id = ?,
      current_submission_manually_selected = 0, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
      .bind(input.normalizedStatus, submissionId, input.manuscriptId, owner.id),
    audit(owner.id, "CREATE", "Submission", submissionId),
  ]);
  if (input.trackingUrl) {
    const detection = detectPlatform(new URL(input.trackingUrl));
    await db().prepare(`INSERT INTO tracking_sources (id, submission_id, kind, url, adapter_key, enabled)
      VALUES (?, ?, 'PUBLIC_URL', ?, ?, ?)`)
      .bind(id("source"), submissionId, input.trackingUrl, trackingAdapterKey, trackingEligible ? 1 : 0).run();
    if (detection.key !== "custom") {
      await db().prepare("UPDATE submissions SET notes = COALESCE(notes || '\n', '') || ? WHERE id = ?")
        .bind(`Detected platform: ${detection.name} (${detection.confidence.toLowerCase()} confidence).`, submissionId).run();
    }
  }
  return submissionId;
}

export async function connectEditorialManagerCredential(owner: Owner, input: {
  loginUrl: string;
  username: string;
  password: string;
}) {
  const encryptionKey = trackingCredentialKey();
  let connection: Awaited<ReturnType<typeof connectEditorialManagerAccount>>;
  try {
    connection = await connectEditorialManagerAccount(input.loginUrl, input.username, input.password);
  } catch (error) {
    await authAudit(owner.id, "CREDENTIAL_CONNECT", "TrackingCredential", null, "FAILURE").run();
    throw error;
  }
  const database = db();
  let platform = await database.prepare("SELECT id FROM submission_platforms WHERE key = 'editorial-manager'").first<{ id: string }>();
  if (!platform) {
    platform = { id: id("platform") };
    await database.prepare(`INSERT INTO submission_platforms (id, key, name, support_level, adapter_key, notes)
      VALUES (?, 'editorial-manager', 'Editorial Manager', 'SUPPORTED', 'editorial-manager', 'Live account validation is enabled for supported editorialmanager.com publication sites.')`)
      .bind(platform.id).run();
  } else {
    await database.prepare(`UPDATE submission_platforms SET name = 'Editorial Manager', support_level = 'SUPPORTED', adapter_key = 'editorial-manager', updated_at = unixepoch()
      WHERE id = ?`).bind(platform.id).run();
  }

  const accountKey = (await shortHash(`${connection.session.origin}/${connection.session.journalCode}/${input.username.toLowerCase()}`)).slice(0, 6);
  const label = `${connection.publicationName} · ${connection.session.usernameHint} · ${accountKey}`.slice(0, 200);
  const encryptedPayload = await encryptSecret(connection.session, encryptionKey);
  const expiresAt = unix(new Date(connection.session.expiresAt));
  const existing = await database.prepare("SELECT id FROM tracking_credentials WHERE owner_user_id = ? AND label = ?")
    .bind(owner.id, label).first<{ id: string }>();
  const credentialId = existing?.id ?? id("credential");
  await database.batch([
    database.prepare(`INSERT INTO tracking_credentials (id, owner_user_id, submission_platform_id, kind, label, encrypted_payload, key_version, expires_at, last_used_at)
      VALUES (?, ?, ?, 'SESSION_COOKIE', ?, ?, 1, ?, ?)
      ON CONFLICT(owner_user_id, label) DO UPDATE SET submission_platform_id = excluded.submission_platform_id,
      kind = excluded.kind, encrypted_payload = excluded.encrypted_payload, key_version = excluded.key_version,
      expires_at = excluded.expires_at, last_used_at = excluded.last_used_at, updated_at = unixepoch()`)
      .bind(credentialId, owner.id, platform.id, label, encryptedPayload, expiresAt, unix()),
    authAudit(owner.id, existing ? "CREDENTIAL_REFRESH" : "CREDENTIAL_CONNECT", "TrackingCredential", credentialId, "SUCCESS"),
  ]);
  const synchronized = await synchronizeEditorialManagerSubmissions(owner, platform.id, credentialId, connection);
  return {
    credentialId,
    label,
    found: connection.submissions.length,
    imported: synchronized.imported,
    updated: synchronized.updated,
    message: connection.submissions.length
      ? `Account connected. ${synchronized.imported} submission${synchronized.imported === 1 ? "" : "s"} imported and ${synchronized.updated} existing record${synchronized.updated === 1 ? "" : "s"} updated.`
      : `${connection.message} You can still add a submission ID and tracking URL manually.`,
  };
}

export async function connectScholarOneCredential(owner: Owner, input: {
  loginUrl: string;
  username: string;
  password: string;
}) {
  let connection: Awaited<ReturnType<typeof connectScholarOneAccount>>;
  try {
    connection = await connectScholarOneAccount(input.loginUrl, input.username, input.password);
  } catch (error) {
    await authAudit(owner.id, "CREDENTIAL_CONNECT", "TrackingCredential", null, "FAILURE", "scholarone").run();
    throw error;
  }
  const database = db();
  let platform = await database.prepare("SELECT id FROM submission_platforms WHERE key = 'scholarone'").first<{ id: string }>();
  if (!platform) {
    platform = { id: id("platform") };
    await database.prepare(`INSERT INTO submission_platforms (id, key, name, support_level, adapter_key, notes)
      VALUES (?, 'scholarone', 'ScholarOne Manuscripts', 'EXPERIMENTAL', 'scholarone', 'Standard Author account verification and Submitted Manuscripts import are enabled.')`)
      .bind(platform.id).run();
  } else {
    await database.prepare(`UPDATE submission_platforms SET name = 'ScholarOne Manuscripts', adapter_key = 'scholarone', updated_at = unixepoch()
      WHERE id = ?`).bind(platform.id).run();
  }
  const accountKey = (await shortHash(`${connection.session.origin}/${connection.session.siteCode}/${input.username.toLowerCase()}`)).slice(0, 6);
  const label = `${connection.publicationName} · ${connection.session.usernameHint} · ${accountKey}`.slice(0, 200);
  const encryptedPayload = await encryptSecret(connection.session, trackingCredentialKey());
  const expiresAt = unix(new Date(connection.session.expiresAt));
  const existing = await database.prepare("SELECT id FROM tracking_credentials WHERE owner_user_id = ? AND label = ?")
    .bind(owner.id, label).first<{ id: string }>();
  const credentialId = existing?.id ?? id("credential");
  await database.batch([
    database.prepare(`INSERT INTO tracking_credentials (id, owner_user_id, submission_platform_id, kind, label, encrypted_payload, key_version, expires_at, last_used_at)
      VALUES (?, ?, ?, 'SESSION_COOKIE', ?, ?, 1, ?, ?)
      ON CONFLICT(owner_user_id, label) DO UPDATE SET submission_platform_id = excluded.submission_platform_id,
      kind = excluded.kind, encrypted_payload = excluded.encrypted_payload, key_version = excluded.key_version,
      expires_at = excluded.expires_at, last_used_at = excluded.last_used_at, updated_at = unixepoch()`)
      .bind(credentialId, owner.id, platform.id, label, encryptedPayload, expiresAt, unix()),
    authAudit(owner.id, existing ? "CREDENTIAL_REFRESH" : "CREDENTIAL_CONNECT", "TrackingCredential", credentialId, "SUCCESS", "scholarone"),
  ]);
  const synchronized = await synchronizeScholarOneSubmissions(owner, platform.id, credentialId, connection);
  return {
    credentialId,
    label,
    found: connection.submissions.length,
    imported: synchronized.imported,
    updated: synchronized.updated,
    message: connection.submissions.length
      ? `ScholarOne connected. ${synchronized.imported} submission${synchronized.imported === 1 ? "" : "s"} imported and ${synchronized.updated} existing record${synchronized.updated === 1 ? "" : "s"} updated.`
      : `${connection.message} The account remains connected so you can scan it again.`,
  };
}

async function reconcileCandidateStatusEvents(
  database: D1Database,
  submissionId: string,
  candidate: ScholarOneSubmissionCandidate,
  source: string,
  notes: string,
  detectedAt: number,
  fallbackOccurredAt: number,
  previous?: { rawStatus: string; normalizedStatus: string },
): Promise<number> {
  const history = candidate.statusHistory.length ? candidate.statusHistory : [{
    rawStatus: candidate.rawStatus,
    normalizedStatus: candidate.normalizedStatus,
    confidence: candidate.confidence,
    statusChangedAt: candidate.statusChangedAt,
  }];
  if (candidate.statusHistory.some((event) => event.statusChangedAt)) {
    await database.prepare(`DELETE FROM status_events WHERE submission_id = ? AND raw_status = ?
      AND status_at IS NULL AND status_date_source = 'INFERRED' AND detected_automatically = 1
      AND manually_edited = 0 AND confirmed_by_user_at IS NULL`)
      .bind(submissionId, candidate.rawStatus).run();
  }
  const terminalJournalEvent = history.filter((event) => event.rawStatus === candidate.rawStatus
    && event.normalizedStatus === candidate.normalizedStatus
    && event.statusDateSource === "JOURNAL" && event.statusChangedAt
    && ["REJECTED", "WITHDRAWN", "ACCEPTED", "PUBLISHED"].includes(event.normalizedStatus))
    .sort((left, right) => String(right.statusChangedAt).localeCompare(String(left.statusChangedAt)))[0];
  if (terminalJournalEvent?.statusChangedAt) {
    const authoritativeDate = publisherDate(terminalJournalEvent.statusChangedAt);
    await database.prepare(`DELETE FROM status_events WHERE submission_id = ? AND raw_status = ? AND normalized_status = ?
      AND detected_automatically = 1 AND manually_edited = 0 AND confirmed_by_user_at IS NULL
      AND status_at IS NOT NULL AND status_at <> ?`)
      .bind(submissionId, terminalJournalEvent.rawStatus, terminalJournalEvent.normalizedStatus, authoritativeDate).run();
  }
  let addedCount = 0;
  for (const event of history) {
    // A terminal status can be repeated in the publisher's audit payload as a
    // snapshot on an earlier technical event. Only the newest publisher-dated
    // occurrence represents the actual decision. Keeping the snapshot would
    // make a rejection appear days before the journal's decision timeline.
    if (terminalJournalEvent?.statusChangedAt
      && event.rawStatus === terminalJournalEvent.rawStatus
      && event.normalizedStatus === terminalJournalEvent.normalizedStatus
      && event.statusChangedAt
      && event.statusChangedAt !== terminalJournalEvent.statusChangedAt) continue;
    if (isAutomaticStatusNoise(event.rawStatus)) continue;
    const isCurrent = event.rawStatus === candidate.rawStatus && event.normalizedStatus === candidate.normalizedStatus;
    const eventDate = event.statusChangedAt ?? (isCurrent ? candidate.statusChangedAt ?? candidate.initialSubmittedAt : candidate.initialSubmittedAt);
    const statusAt = publisherDate(eventDate);
    const dateEvidence: StatusDateEvidence = event.statusDateSource
      ?? (event.statusChangedAt ? "JOURNAL" : statusAt !== null ? "SUBMISSION" : "INFERRED");
    const upserted = await upsertStatusObservation(database, {
      submissionId,
      rawStatus: event.rawStatus,
      normalizedStatus: event.normalizedStatus,
      source,
      confidence: event.confidence,
      statusAt,
      detectedAt,
      fallbackOccurredAt,
      notes,
      previousRawStatus: isCurrent ? previous?.rawStatus ?? null : null,
      previousNormalizedStatus: isCurrent ? previous?.normalizedStatus ?? null : null,
      detectedAutomatically: true,
      dateEvidence,
    });
    if (upserted.created) addedCount++;
  }
  if (candidate.statusDateSource === "SUBMISSION"
    && !["DRAFT", "SUBMITTED", "REVISION_SUBMITTED"].includes(candidate.normalizedStatus)) {
    await applyInferredCurrentEventDate(database, submissionId);
  }
  return addedCount;
}

async function applyInferredCurrentEventDate(database: D1Database, submissionId: string): Promise<void> {
  await database.prepare(`UPDATE submissions SET website_status_at = (
      SELECT e.status_at FROM status_events e WHERE e.submission_id = submissions.id
        AND e.raw_status = submissions.current_raw_status AND e.normalized_status = submissions.current_normalized_status
        AND e.status_date_source = 'INFERRED' ORDER BY e.detected_at DESC LIMIT 1
    ), current_status_since = COALESCE((SELECT e.status_at FROM status_events e
      WHERE e.submission_id = submissions.id AND e.raw_status = submissions.current_raw_status
        AND e.normalized_status = submissions.current_normalized_status AND e.status_date_source = 'INFERRED'
      ORDER BY e.detected_at DESC LIMIT 1), current_status_since)
    WHERE id = ? AND NOT EXISTS (SELECT 1 FROM manual_field_overrides o WHERE o.entity_type = 'SUBMISSION'
      AND o.entity_id = submissions.id AND o.field_name = 'statusDate')
    AND EXISTS (SELECT 1 FROM status_events e WHERE e.submission_id = submissions.id
      AND e.raw_status = submissions.current_raw_status AND e.normalized_status = submissions.current_normalized_status
      AND e.status_date_source = 'INFERRED')
    AND NOT EXISTS (SELECT 1 FROM status_events e WHERE e.submission_id = submissions.id
      AND e.raw_status = submissions.current_raw_status AND e.normalized_status = submissions.current_normalized_status
      AND (e.status_date_source IN ('JOURNAL','MANUAL') OR e.manually_edited = 1))`).bind(submissionId).run();
}

function isAutomaticStatusNoise(rawStatus: string): boolean {
  return /^(?:contact\s+journal|adm\s*:|view\s+(?:submission|decision\s+letter)|decision\s+letter)$/i.test(rawStatus.trim())
    || /^(?:completed|in\s+progress|sent\s+back\s+(?:completed|in\s+progress))$/i.test(rawStatus.trim());
}

async function synchronizeScholarOneSubmissions(
  owner: Owner,
  platformId: string,
  credentialId: string | null,
  connection: Awaited<ReturnType<typeof connectScholarOneAccount>>,
  options: { browserAssisted?: boolean; forcedSubmissionId?: string | null; platformKey?: "scholarone" | "snapp" | "editorial-manager" | "taylor-francis" | "mdpi"; siteUrl?: string; accountIdentityKey?: string | null } = {},
): Promise<{ imported: number; updated: number; statusEventsAdded: number; submissionIds: string[] }> {
  if (!connection.submissions.length) return { imported: 0, updated: 0, statusEventsAdded: 0, submissionIds: [] };
  const database = db();
  const browserAssisted = Boolean(options.browserAssisted);
  const platformKey = options.platformKey ?? "scholarone";
  const sourceKind = browserAssisted ? "BROWSER_SESSION" : "ACCOUNT_SESSION";
  const adapterKey = browserAssisted ? `${platformKey}-browser` : "scholarone";
  const eventSource = browserAssisted ? "BROWSER_SCAN" : "SCHOLARONE_IMPORT";
  const adapterStatus = browserAssisted ? "BROWSER_SCAN" : "ACTIVE";
  const sourceEnabled = browserAssisted ? 0 : 1;
  const nextCheckAt = browserAssisted ? null : unix() + 86400;
  const siteUrl = options.siteUrl ?? `${connection.session.origin}/${connection.session.siteCode}`;
  const centralizedPlatform = platformKey === "taylor-francis" || platformKey === "mdpi";
  type ExistingImportedSubmission = {
    id: string;
    manuscript_id: string;
    journal_id: string;
    short_name?: string | null;
    current_raw_status: string;
    current_normalized_status: string;
    website_status_at: number | null;
    external_submission_id: string | null;
    external_submission_aliases_json: string | null;
    platform_identity_key: string | null;
  };
  const forcedSubmission = options.forcedSubmissionId
    ? await database.prepare(`SELECT s.id, s.manuscript_id, s.journal_id, j.short_name,
        s.current_raw_status, s.current_normalized_status, s.website_status_at,
        s.external_submission_id, s.external_submission_aliases_json, s.platform_identity_key
      FROM submissions s JOIN journals j ON j.id = s.journal_id
      WHERE s.id = ? AND s.owner_user_id = ?`).bind(options.forcedSubmissionId, owner.id).first<ExistingImportedSubmission>()
    : null;
  const forcedJournal = forcedSubmission ? { id: forcedSubmission.journal_id, short_name: forcedSubmission.short_name ?? null } : null;
  const forcedExternalIds = forcedSubmission
    ? [forcedSubmission.external_submission_id, ...parseStringArray(forcedSubmission.external_submission_aliases_json)]
      .filter((value): value is string => Boolean(value))
    : [];
  const resolveJournal = async (candidateJournalName: string | null | undefined, useForcedJournal: boolean) => {
    if (useForcedJournal && forcedJournal) return forcedJournal;
    const baseSiteKey = connection.session.siteCode.toLowerCase();
    const requestedName = centralizedPlatform && candidateJournalName?.trim()
      ? candidateJournalName.trim()
      : connection.publicationName;
    const candidateSiteKey = centralizedPlatform
      ? `${baseSiteKey}:${normalizePaperTitle(requestedName).replace(/\s+/g, "-").slice(0, 80)}`
      : baseSiteKey;
    const publicationName = requestedName;
    const publicationPath = `%/${baseSiteKey}%`;
    let resolved = await database.prepare(`SELECT id, short_name FROM journals WHERE id = COALESCE((
        SELECT journal_id FROM journal_site_mappings WHERE owner_user_id = ? AND platform_key = ? AND site_key = ?
      ), '') OR (owner_user_id = ? AND (lower(name) = lower(?) OR (? = 0 AND lower(COALESCE(submission_url, '')) LIKE ?)))
      ORDER BY created_at LIMIT 1`)
      .bind(owner.id, platformKey, candidateSiteKey, owner.id, publicationName, centralizedPlatform ? 1 : 0, publicationPath)
      .first<{ id: string; short_name: string | null }>();
    if (!resolved) {
      resolved = { id: id("journal"), short_name: null };
      await database.batch([
        database.prepare(`INSERT INTO journals (id, owner_user_id, name, short_name, submission_platform_id, submission_url, last_verified_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .bind(resolved.id, owner.id, publicationName,
            inferredJournalShortName(publicationName, connection.session.siteCode, platformKey),
            platformId, siteUrl, unix()),
        audit(owner.id, "IMPORT", "Journal", resolved.id),
      ]);
    } else {
      await database.prepare(`UPDATE journals SET submission_platform_id = ?, submission_url = COALESCE(submission_url, ?),
        last_verified_at = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
        .bind(platformId, siteUrl, unix(), resolved.id, owner.id).run();
      if (platformKey === "snapp" && (!resolved.short_name || /^[0-9a-f-]{32,}$/i.test(resolved.short_name))) {
        await database.prepare("UPDATE journals SET short_name = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?")
          .bind(inferredJournalShortName(publicationName, connection.session.siteCode, platformKey), resolved.id, owner.id).run();
      }
    }
    await database.prepare(`INSERT INTO journal_site_mappings
        (id, owner_user_id, platform_key, site_key, journal_id, source, manually_confirmed)
      VALUES (?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(owner_user_id, platform_key, site_key) DO UPDATE SET
        journal_id = CASE WHEN journal_site_mappings.manually_confirmed = 1 THEN journal_site_mappings.journal_id ELSE excluded.journal_id END,
        source = CASE WHEN journal_site_mappings.manually_confirmed = 1 THEN journal_site_mappings.source ELSE excluded.source END,
        updated_at = unixepoch()`)
      .bind(id("site_mapping"), owner.id, platformKey, candidateSiteKey, resolved.id, "INFERRED").run();
    return resolved;
  };

  let imported = 0;
  let updated = 0;
  let statusEventsAdded = 0;
  const synchronizedSubmissionIds = new Set<string>();
  for (const candidate of connection.submissions) {
    // Taylor & Francis and MDPI dashboards are account-wide and may list many
    // journals. Resolve the journal from each row/card rather than assigning
    // every submission to a generic platform-level journal.
    const candidateMatchesForced = Boolean(forcedSubmission && (
      connection.submissions.length === 1
      || [candidate.externalSubmissionId, ...candidate.externalSubmissionAliases]
        .some((candidateId) => forcedExternalIds.some((forcedId) => samePlatformSubmissionId(platformKey, candidateId, forcedId)))
    ));
    const journal = await resolveJournal(candidate.journalName, candidateMatchesForced);
    const unscopedAccountKey = platformKey === "snapp"
      ? "springer-nature"
      : `${new URL(siteUrl).hostname.toLowerCase()}/${connection.session.siteCode.toLowerCase()}`;
    const accountKey = options.accountIdentityKey
      ? `${new URL(siteUrl).hostname.toLowerCase()}/${connection.session.siteCode.toLowerCase()}/${options.accountIdentityKey}`
      : unscopedAccountKey;
    const observedIdentityKey = platformSubmissionIdentity(platformKey, accountKey, candidate.externalSubmissionId);
    const unscopedIdentityKey = platformSubmissionIdentity(platformKey, unscopedAccountKey, candidate.externalSubmissionId);
    const externalId = canonicalPlatformManuscriptId(platformKey, candidate.externalSubmissionId);
    const aliases = [...new Set([externalId, ...candidate.externalSubmissionAliases])];
    const submittedAt = publisherDate(candidate.initialSubmittedAt);
    const statusChangedAt = publisherDate(candidate.statusChangedAt) ?? submittedAt;
    let existingSubmission = candidateMatchesForced
      ? forcedSubmission
      : await database.prepare(`SELECT s.id, s.manuscript_id, s.current_raw_status, s.current_normalized_status, s.website_status_at,
          s.external_submission_id, s.external_submission_aliases_json, s.platform_identity_key, s.journal_id
        FROM submissions s JOIN manuscripts m ON m.id = s.manuscript_id
        WHERE s.owner_user_id = ? AND (
          s.platform_identity_key = ? OR (s.journal_id = ? AND lower(s.external_submission_id) = lower(?)
            AND (? = 1 OR s.platform_identity_key IS NULL OR s.platform_identity_key = ?))
        ) ORDER BY s.created_at LIMIT 1`)
        .bind(owner.id, observedIdentityKey, journal.id, externalId,
          !centralizedPlatform || !options.accountIdentityKey ? 1 : 0, unscopedIdentityKey)
        .first<ExistingImportedSubmission>();
    if (!existingSubmission && platformKey === "editorial-manager" && submittedAt !== null) {
      // A Processed folder can omit the manuscript number while the later
      // Decision folder reveals it. Upgrade that exact same journal/title/date
      // submission from its stable derived ID instead of creating a new Paper.
      existingSubmission = await database.prepare(`SELECT s.id, s.manuscript_id, s.current_raw_status, s.current_normalized_status,
          s.website_status_at, s.external_submission_id, s.external_submission_aliases_json, s.platform_identity_key, s.journal_id
        FROM submissions s JOIN manuscripts m ON m.id = s.manuscript_id
        WHERE s.owner_user_id = ? AND s.journal_id = ? AND s.external_submission_id LIKE 'EM-%-AUTO-%'
          AND lower(trim(m.title)) = lower(trim(?)) AND s.submitted_at = ?
        ORDER BY s.created_at LIMIT 1`)
        .bind(owner.id, journal.id, candidate.title, submittedAt)
        .first<ExistingImportedSubmission>();
    }
    if (existingSubmission) {
      const identityKey = candidateMatchesForced && !options.accountIdentityKey
        ? existingSubmission.platform_identity_key ?? observedIdentityKey
        : observedIdentityKey;
      synchronizedSubmissionIds.add(existingSubmission.id);
      if (platformKey === "taylor-francis" && candidate.title.trim()
        && !/^Taylor & Francis submission\s+\S+$/i.test(candidate.title.trim())) {
        await database.prepare(`UPDATE manuscripts SET title = ?, updated_at = unixepoch()
          WHERE id = ? AND owner_user_id = ? AND title = ? AND NOT EXISTS (
            SELECT 1 FROM manual_field_overrides o WHERE o.owner_user_id = ?
              AND o.entity_type = 'MANUSCRIPT' AND o.entity_id = manuscripts.id AND o.field_name = 'title'
          )`).bind(candidate.title, existingSubmission.manuscript_id, owner.id,
          `Taylor & Francis submission ${candidate.externalSubmissionId}`, owner.id).run();
      }
      const resolvedAliases = [...new Set([
        ...aliases,
        existingSubmission.external_submission_id,
        ...parseStringArray(existingSubmission.external_submission_aliases_json),
      ].filter((value): value is string => Boolean(value)))];
      const manualStatus = await database.prepare(`SELECT 1 AS present FROM manual_field_overrides
        WHERE owner_user_id = ? AND entity_type = 'SUBMISSION' AND entity_id = ?
          AND field_name IN ('rawStatus', 'normalizedStatus') LIMIT 1`)
        .bind(owner.id, existingSubmission.id).first<{ present: number }>();
      const manualStatusDate = await database.prepare(`SELECT 1 AS present FROM manual_field_overrides
        WHERE owner_user_id = ? AND entity_type = 'SUBMISSION' AND entity_id = ? AND field_name = 'statusDate' LIMIT 1`)
        .bind(owner.id, existingSubmission.id).first<{ present: number }>();
      const source = await database.prepare("SELECT id FROM tracking_sources WHERE submission_id = ? ORDER BY created_at DESC LIMIT 1")
        .bind(existingSubmission.id).first<{ id: string }>();
      const sourceId = source?.id ?? id("source");
      const sameStatus = candidate.rawStatus === existingSubmission.current_raw_status
        && candidate.normalizedStatus === existingSubmission.current_normalized_status;
      const journalDateIsCurrent = statusChangedAt !== null
        && (existingSubmission.website_status_at === null || statusChangedAt >= existingSubmission.website_status_at);
      // Older ScholarOne folders (especially Decisions) are still imported into
      // the timeline, but must not roll the current card backwards. The newest
      // publisher Last Updated date is the current-state ordering key.
      const hasPublisherStatus = Boolean(candidate.rawStatus.trim()) && !/^unknown$/i.test(candidate.rawStatus.trim());
      const shouldApplyCurrent = !manualStatus && hasPublisherStatus
        && (sameStatus || existingSubmission.website_status_at === null || journalDateIsCurrent);
      const changed = shouldApplyCurrent && !sameStatus;
      const statusDateToApply = !manualStatusDate && journalDateIsCurrent ? statusChangedAt : null;
      const checkedAt = unix();
      const statements = [
        database.prepare(`INSERT INTO tracking_sources (id, submission_id, kind, url, adapter_key, credential_id, enabled, check_interval_minutes, next_check_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1440, ?)
          ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, url = excluded.url, adapter_key = excluded.adapter_key,
          credential_id = excluded.credential_id, enabled = excluded.enabled, next_check_at = excluded.next_check_at, updated_at = unixepoch()`)
          .bind(sourceId, existingSubmission.id, sourceKind, candidate.trackingUrl, adapterKey, credentialId, sourceEnabled, nextCheckAt),
        database.prepare(`UPDATE submissions SET tracking_url = ?, submission_platform_id = ?, external_submission_id = ?,
          platform_identity_key = ?, external_submission_aliases_json = ?, submitted_at = COALESCE(submitted_at, ?),
          website_status_at = COALESCE(?, website_status_at),
          current_status_since = CASE WHEN ? = 1 AND ? IS NOT NULL THEN ? ELSE current_status_since END,
          status_last_checked_at = ?, last_successful_check_at = ?,
          adapter_status = ?, last_error = NULL, last_error_at = NULL,
          updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
          .bind(candidate.trackingUrl, platformId, externalId, identityKey, JSON.stringify(resolvedAliases), submittedAt,
            statusDateToApply, sameStatus ? 1 : 0, statusDateToApply, statusDateToApply,
            checkedAt, checkedAt, adapterStatus, existingSubmission.id, owner.id),
      ];
      if (changed) {
        const now = checkedAt;
        const occurredAt = statusChangedAt ?? now;
        statements.push(
          database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?, current_status_confidence = ?,
            current_status_since = CASE WHEN current_normalized_status <> ? THEN ? ELSE current_status_since END,
            website_status_at = COALESCE(?, website_status_at), updated_at = ? WHERE id = ? AND owner_user_id = ?`)
            .bind(candidate.rawStatus, candidate.normalizedStatus, candidate.confidence, candidate.normalizedStatus, occurredAt,
              statusDateToApply, now, existingSubmission.id, owner.id),
          database.prepare("UPDATE manuscripts SET current_status = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
            .bind(candidate.normalizedStatus, now, existingSubmission.manuscript_id, owner.id),
        );
      }
      await database.batch(statements);
      statusEventsAdded += await reconcileCandidateStatusEvents(
        database,
        existingSubmission.id,
        candidate,
        eventSource,
        `${browserAssisted ? "Captured from the visible, browser-authenticated journal page." : "Imported from the connected ScholarOne Author dashboard."}${candidatePlatformMetadata(candidate)}`,
        checkedAt,
        submittedAt ?? checkedAt,
        { rawStatus: existingSubmission.current_raw_status, normalizedStatus: existingSubmission.current_normalized_status },
      );
      updated++;
      continue;
    }

    const matchedManuscript = await findExistingManuscriptForImport(database, owner.id, candidate.title);
    const manuscript = matchedManuscript ?? { id: id("manuscript") };
    const referencePrefix = platformKey === "snapp" ? "SNAPP" : platformKey === "taylor-francis" ? "TF" : platformKey === "mdpi" ? "MDPI" : "S1";
    const reference = `${referencePrefix}-${connection.session.siteCode.toUpperCase()}-${(await shortHash(externalId)).slice(0, 8).toUpperCase()}`;
    if (!matchedManuscript) {
      await database.batch([
        database.prepare(`INSERT INTO manuscripts (id, owner_user_id, internal_reference, title, current_status, notes)
          VALUES (?, ?, ?, ?, ?, ?)`)
          .bind(manuscript.id, owner.id, reference, candidate.title, candidate.normalizedStatus,
            `Imported from a browser-verified ${platformKey === "snapp" ? "Springer Nature SNAPP" : platformKey === "taylor-francis" ? "Taylor & Francis" : platformKey === "mdpi" ? "MDPI" : "ScholarOne"} page.`),
        database.prepare(`INSERT INTO manuscript_events (id, manuscript_id, type, title, source)
          VALUES (?, ?, 'IMPORTED', ?, ?)`)
          .bind(id("event"), manuscript.id,
            `Paper imported from ${platformKey === "snapp" ? "SNAPP" : platformKey === "editorial-manager" ? "Editorial Manager" : platformKey === "taylor-francis" ? "Taylor & Francis" : platformKey === "mdpi" ? "MDPI" : "ScholarOne"}`,
            platformKey === "editorial-manager" ? "EDITORIAL_MANAGER" : platformKey.toUpperCase()),
        audit(owner.id, "IMPORT", "Manuscript", manuscript.id),
      ]);
    }
    const submissionId = id("submission");
    const identityKey = observedIdentityKey;
    synchronizedSubmissionIds.add(submissionId);
    const now = unix();
    const initialStatusAt = statusChangedAt ?? submittedAt ?? now;
    await database.batch([
      database.prepare(`INSERT INTO submissions (id, owner_user_id, manuscript_id, journal_id, submission_platform_id,
        external_submission_id, platform_identity_key, external_submission_aliases_json, tracking_url, submitted_at, current_raw_status, current_normalized_status, current_status_confidence,
        current_status_since, website_status_at, status_last_checked_at, last_successful_check_at, adapter_status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(submissionId, owner.id, manuscript.id, journal.id, platformId, externalId, identityKey, JSON.stringify(aliases), candidate.trackingUrl,
          submittedAt, candidate.rawStatus, candidate.normalizedStatus, candidate.confidence, initialStatusAt, statusChangedAt, now, now, adapterStatus),
      database.prepare(`INSERT INTO tracking_sources (id, submission_id, kind, url, adapter_key, credential_id, enabled, check_interval_minutes, next_check_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1440, ?)`)
        .bind(id("source"), submissionId, sourceKind, candidate.trackingUrl, adapterKey, credentialId, sourceEnabled, browserAssisted ? null : now + 86400),
      database.prepare(`INSERT INTO manuscript_events (id, manuscript_id, submission_id, occurred_at, type, title, source)
        VALUES (?, ?, ?, ?, 'SUBMISSION_IMPORTED', ?, ?)`)
        .bind(id("event"), manuscript.id, submissionId, submittedAt ?? now,
          `Submission imported from ${platformKey === "snapp" ? "SNAPP" : platformKey === "editorial-manager" ? "Editorial Manager" : platformKey === "taylor-francis" ? "Taylor & Francis" : platformKey === "mdpi" ? "MDPI" : "ScholarOne"}`,
          platformKey === "editorial-manager" ? "EDITORIAL_MANAGER" : platformKey.toUpperCase()),
      database.prepare(`UPDATE manuscripts SET current_status = ?, current_submission_id = ?,
        current_submission_manually_selected = 0, updated_at = ? WHERE id = ? AND owner_user_id = ?`)
        .bind(candidate.normalizedStatus, submissionId, now, manuscript.id, owner.id),
      audit(owner.id, "IMPORT", "Submission", submissionId),
    ]);
    statusEventsAdded += await reconcileCandidateStatusEvents(database, submissionId, candidate, eventSource, `Imported from ${candidate.folder}.${candidatePlatformMetadata(candidate)}`, now, initialStatusAt);
    imported++;
  }
  return { imported, updated, statusEventsAdded, submissionIds: [...synchronizedSubmissionIds] };
}

function candidatePlatformMetadata(candidate: ScholarOneSubmissionCandidate): string {
  const fields = [
    candidate.journalName ? `journal: ${candidate.journalName}` : null,
    candidate.sectionName ? `section/special issue: ${candidate.sectionName}` : null,
    candidate.charges ? `charges: ${candidate.charges}` : null,
  ].filter((value): value is string => Boolean(value));
  return fields.length ? ` Platform metadata — ${fields.join("; ")}.` : "";
}

export async function importBrowserScan(owner: Owner, input: unknown, context: { platformAccountId?: string | null } = {}) {
  const payload = parseBrowserScanPayload(input);
  const parsed = parseBrowserScan(payload);
  if (parsed.platform === "research-square") return importResearchSquareBrowserScan(owner, parsed, payload.manuscriptId ?? null);
  if (parsed.platform === "ssrn") return importSsrnBrowserScan(owner, parsed, payload.manuscriptId ?? null);
  if (parsed.submissionId) await assertOwned("submissions", parsed.submissionId, owner.id);
  const database = db();
  const platformName = parsed.platform === "scholarone" ? "ScholarOne Manuscripts"
    : parsed.platform === "snapp" ? "Springer Nature Snapp"
      : parsed.platform === "editorial-manager" ? "Editorial Manager"
        : parsed.platform === "taylor-francis" ? "Taylor & Francis Submission Portal" : "MDPI SuSy";
  let platform = await database.prepare("SELECT id FROM submission_platforms WHERE key = ?")
    .bind(parsed.platform).first<{ id: string }>();
  if (!platform) {
    platform = { id: id("platform") };
    await database.prepare(`INSERT INTO submission_platforms (id, key, name, support_level, adapter_key, notes)
      VALUES (?, ?, ?, 'SUPPORTED', ?, 'Browser-verified page scanning; no journal password or browser cookie is stored.')`)
      .bind(platform.id, parsed.platform, platformName, `${parsed.platform}-browser`).run();
  } else {
    await database.prepare(`UPDATE submission_platforms SET support_level = 'SUPPORTED', adapter_key = ?,
      notes = 'Browser-verified page scanning; no journal password or browser cookie is stored.', updated_at = unixepoch()
      WHERE id = ?`).bind(`${parsed.platform}-browser`, platform.id).run();
  }

  const now = new Date();
  const groupedSubmissions = new Map<string, typeof parsed.submissions>();
  for (const candidate of parsed.submissions) {
    const name = (parsed.platform === "taylor-francis" || parsed.platform === "mdpi")
      ? candidate.journalName?.trim() || parsed.publicationName
      : parsed.publicationName;
    groupedSubmissions.set(name, [...(groupedSubmissions.get(name) ?? []), candidate]);
  }
  const groups = [...groupedSubmissions.entries()];
  let synchronized = { imported: 0, updated: 0, statusEventsAdded: 0, submissionIds: [] as string[] };
  for (const [publicationName, submissions] of groups) {
    const connection = {
      session: {
        platform: "scholarone" as const,
        origin: new URL(parsed.pageUrl).origin,
        siteCode: parsed.siteCode,
        cookies: {}, usernameHint: "browser-verified", verifiedAt: now.toISOString(), expiresAt: now.toISOString(),
      },
      publicationName,
      submissions,
      scanSummary: `${submissions.length} visible submission row${submissions.length === 1 ? "" : "s"} captured.`,
      message: "Browser scan captured.",
    };
    const result = await synchronizeScholarOneSubmissions(owner, platform.id, null, connection, {
      browserAssisted: true, forcedSubmissionId: parsed.submissionId, platformKey: parsed.platform, siteUrl: parsed.pageUrl,
      accountIdentityKey: (parsed.platform === "taylor-francis" || parsed.platform === "mdpi")
        ? context.platformAccountId ?? payload.accountKey ?? null
        : null,
    });
    synchronized = {
      imported: synchronized.imported + result.imported,
      updated: synchronized.updated + result.updated,
      statusEventsAdded: synchronized.statusEventsAdded + result.statusEventsAdded,
      submissionIds: [...new Set([...synchronized.submissionIds, ...result.submissionIds])],
    };
  }
  return {
    found: parsed.submissions.length,
    imported: synchronized.imported,
    updated: synchronized.updated,
    statusEventsAdded: synchronized.statusEventsAdded,
    submissionIds: synchronized.submissionIds,
    platform: parsed.platform,
    message: `${platformName} browser scan complete. ${synchronized.imported} submission${synchronized.imported === 1 ? "" : "s"} imported and ${synchronized.updated} existing record${synchronized.updated === 1 ? "" : "s"} updated, including the status date shown by the journal.`,
  };
}

async function importSsrnBrowserScan(owner: Owner, parsed: ParsedSsrnScan, forcedManuscriptId: string | null) {
  const database = db();
  if (forcedManuscriptId) await assertOwned("manuscripts", forcedManuscriptId, owner.id);
  const now = unix();
  const connectionLabel = "SSRN · My Papers";
  const existingConnection = await database.prepare(`SELECT id FROM external_source_connections
    WHERE owner_user_id = ? AND platform_key = 'ssrn' AND label = ?`).bind(owner.id, connectionLabel).first<{ id: string }>();
  const connectionId = existingConnection?.id ?? id("source_connection");
  await database.prepare(`INSERT INTO external_source_connections
      (id, owner_user_id, platform_key, label, dashboard_url, enabled, last_scanned_at, last_error, metadata_json)
    VALUES (?, ?, 'ssrn', ?, ?, 1, ?, NULL, ?)
    ON CONFLICT(owner_user_id, platform_key, label) DO UPDATE SET dashboard_url = excluded.dashboard_url,
      enabled = 1, last_scanned_at = excluded.last_scanned_at, last_error = NULL,
      metadata_json = excluded.metadata_json, updated_at = unixepoch()`)
    .bind(connectionId, owner.id, connectionLabel, parsed.pageUrl, now, JSON.stringify({ scanType: parsed.scanType })).run();

  const papers = await database.prepare(`SELECT id, title, current_submission_id FROM manuscripts
    WHERE owner_user_id = ? AND archived = 0`).bind(owner.id).all<{ id: string; title: string; current_submission_id: string | null }>();
  let matched = 0;
  let unmatched = 0;
  let eventCount = 0;
  for (const record of parsed.records) {
    const stored = await database.prepare(`SELECT id, manuscript_id FROM external_source_records
      WHERE owner_user_id = ? AND platform_key = 'ssrn' AND external_key = ?`)
      .bind(owner.id, record.externalKey).first<{ id: string; manuscript_id: string | null }>();
    const match = forcedManuscriptId
      ? { manuscriptId: forcedManuscriptId, confidence: "MANUAL", method: "USER_SELECTED" }
      : stored?.manuscript_id
        ? { manuscriptId: stored.manuscript_id, confidence: "LINKED", method: "EXISTING_LINK" }
        : bestPaperMatch(record.title, papers.results);
    const manuscriptId = match?.manuscriptId ?? null;
    const recordId = stored?.id ?? id("external_record");
    const normalized = record.currentRawStatus ? normalizePublicStatus(record.currentRawStatus).normalizedStatus : null;
    await database.prepare(`INSERT INTO external_source_records
        (id, owner_user_id, connection_id, platform_key, external_key, manuscript_id, submission_id, title,
         journal_name, detail_url, current_raw_status, current_normalized_status, latest_progress,
         match_confidence, match_method, metadata_json, first_seen_at, last_seen_at, last_scanned_at)
      VALUES (?, ?, ?, 'ssrn', ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner_user_id, platform_key, external_key) DO UPDATE SET connection_id = excluded.connection_id,
        manuscript_id = COALESCE(external_source_records.manuscript_id, excluded.manuscript_id), title = excluded.title,
        detail_url = excluded.detail_url, current_raw_status = excluded.current_raw_status,
        current_normalized_status = excluded.current_normalized_status, latest_progress = excluded.latest_progress,
        match_confidence = CASE WHEN external_source_records.match_confidence IN ('MANUAL','LINKED') THEN external_source_records.match_confidence ELSE excluded.match_confidence END,
        match_method = CASE WHEN external_source_records.match_confidence IN ('MANUAL','LINKED') THEN external_source_records.match_method ELSE excluded.match_method END,
        metadata_json = excluded.metadata_json, last_seen_at = excluded.last_seen_at,
        last_scanned_at = excluded.last_scanned_at, updated_at = unixepoch()`)
      .bind(recordId, owner.id, connectionId, record.externalKey, manuscriptId, record.title, record.detailUrl,
        record.currentRawStatus, normalized, record.latestProgress, match?.confidence ?? "UNMATCHED", match?.method ?? null,
        JSON.stringify({ events: record.events.length, source: "SSRN_MY_PAPERS" }), now, now, now).run();
    if (!manuscriptId) { unmatched++; continue; }
    matched++;
    for (const event of record.events) {
      const occurredAt = publisherDate(event.eventDate);
      if (!occurredAt) continue;
      const type = event.kind === "PREPRINT" ? "PREPRINT" : "EXTERNAL_PROGRESS";
      const existing = await database.prepare(`SELECT id FROM manuscript_events WHERE manuscript_id = ?
        AND submission_id IS NULL AND occurred_at = ? AND type = ? AND lower(title) = lower(?) AND source = 'SSRN'`)
        .bind(manuscriptId, occurredAt, type, event.title).first<{ id: string }>();
      if (existing) continue;
      await database.prepare(`INSERT INTO manuscript_events
        (id, manuscript_id, submission_id, occurred_at, type, title, notes, source)
        VALUES (?, ?, NULL, ?, ?, ?, ?, 'SSRN')`)
        .bind(id("event"), manuscriptId, occurredAt, type, event.title, record.detailUrl).run();
      eventCount++;
    }
  }
  return {
    platform: "ssrn", found: parsed.records.length, imported: 0, updated: matched, statusEventsAdded: eventCount,
    message: `SSRN My Papers found ${parsed.records.length} paper${parsed.records.length === 1 ? "" : "s"}: ${matched} linked to existing papers, ${unmatched} left for review, and ${eventCount} dated preprint event${eventCount === 1 ? "" : "s"} added.`,
  };
}

async function importResearchSquareBrowserScan(owner: Owner, parsed: ParsedResearchSquareScan, forcedManuscriptId: string | null) {
  const database = db();
  if (forcedManuscriptId) await assertOwned("manuscripts", forcedManuscriptId, owner.id);
  const now = unix();
  const connectionLabel = "Research Square · My Articles";
  const existingConnection = await database.prepare(`SELECT id FROM external_source_connections
    WHERE owner_user_id = ? AND platform_key = 'research-square' AND label = ?`).bind(owner.id, connectionLabel).first<{ id: string }>();
  const connectionId = existingConnection?.id ?? id("source_connection");
  await database.prepare(`INSERT INTO external_source_connections
      (id, owner_user_id, platform_key, label, dashboard_url, enabled, last_scanned_at, last_error, metadata_json)
    VALUES (?, ?, 'research-square', ?, ?, 1, ?, NULL, ?)
    ON CONFLICT(owner_user_id, platform_key, label) DO UPDATE SET dashboard_url = excluded.dashboard_url,
      enabled = 1, last_scanned_at = excluded.last_scanned_at, last_error = NULL,
      metadata_json = excluded.metadata_json, updated_at = unixepoch()`)
    .bind(connectionId, owner.id, connectionLabel, parsed.pageUrl, now, JSON.stringify({ scanType: parsed.scanType })).run();

  const papers = await database.prepare(`SELECT id, title, current_submission_id FROM manuscripts
    WHERE owner_user_id = ? AND archived = 0`).bind(owner.id).all<{ id: string; title: string; current_submission_id: string | null }>();
  let matched = 0;
  let unmatched = 0;
  let eventCount = 0;
  for (const record of parsed.records) {
    const stored = await database.prepare(`SELECT id, manuscript_id, submission_id FROM external_source_records
      WHERE owner_user_id = ? AND platform_key = 'research-square' AND external_key = ?`)
      .bind(owner.id, record.externalKey).first<{ id: string; manuscript_id: string | null; submission_id: string | null }>();
    const match = forcedManuscriptId
      ? { manuscriptId: forcedManuscriptId, confidence: "MANUAL", method: "USER_SELECTED" }
      : stored?.manuscript_id
        ? { manuscriptId: stored.manuscript_id, confidence: "LINKED", method: "EXISTING_LINK" }
        : bestPaperMatch(record.title, papers.results);
    const manuscriptId = match?.manuscriptId ?? null;
    const hasJournalWorkflow = Boolean(record.journalName || record.currentRawStatus
      || record.events.some((event) => event.kind === "JOURNAL_STATUS"));
    const submissionId = manuscriptId && hasJournalWorkflow
      ? await selectResearchSquareSubmission(database, owner.id, manuscriptId, record, stored?.submission_id ?? null)
      : null;
    const recordId = stored?.id ?? id("external_record");
    await database.prepare(`INSERT INTO external_source_records
        (id, owner_user_id, connection_id, platform_key, external_key, manuscript_id, submission_id, title,
         journal_name, detail_url, current_raw_status, current_normalized_status, latest_progress,
         match_confidence, match_method, metadata_json, first_seen_at, last_seen_at, last_scanned_at)
      VALUES (?, ?, ?, 'research-square', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(owner_user_id, platform_key, external_key) DO UPDATE SET connection_id = excluded.connection_id,
        manuscript_id = COALESCE(external_source_records.manuscript_id, excluded.manuscript_id),
        submission_id = COALESCE(excluded.submission_id, external_source_records.submission_id),
        title = CASE WHEN lower(excluded.title) IN ('upload new version', 'article overview')
          OR lower(excluded.title) LIKE 'research square manuscript %'
          THEN external_source_records.title ELSE excluded.title END,
        journal_name = COALESCE(excluded.journal_name, external_source_records.journal_name), detail_url = excluded.detail_url,
        current_raw_status = CASE
          WHEN external_source_records.current_normalized_status IN ('REJECTED','ACCEPTED','PUBLISHED','WITHDRAWN')
            AND COALESCE(excluded.current_normalized_status, 'UNKNOWN') NOT IN ('REJECTED','ACCEPTED','PUBLISHED','WITHDRAWN')
          THEN external_source_records.current_raw_status
          ELSE COALESCE(excluded.current_raw_status, external_source_records.current_raw_status)
        END,
        current_normalized_status = CASE
          WHEN external_source_records.current_normalized_status IN ('REJECTED','ACCEPTED','PUBLISHED','WITHDRAWN')
            AND COALESCE(excluded.current_normalized_status, 'UNKNOWN') NOT IN ('REJECTED','ACCEPTED','PUBLISHED','WITHDRAWN')
          THEN external_source_records.current_normalized_status
          ELSE COALESCE(excluded.current_normalized_status, external_source_records.current_normalized_status)
        END,
        latest_progress = COALESCE(excluded.latest_progress, external_source_records.latest_progress),
        match_confidence = CASE WHEN external_source_records.match_confidence IN ('MANUAL','LINKED') THEN external_source_records.match_confidence ELSE excluded.match_confidence END,
        match_method = CASE WHEN external_source_records.match_confidence IN ('MANUAL','LINKED') THEN external_source_records.match_method ELSE excluded.match_method END,
        metadata_json = excluded.metadata_json, last_seen_at = excluded.last_seen_at, last_scanned_at = excluded.last_scanned_at,
        updated_at = unixepoch()`)
      .bind(recordId, owner.id, connectionId, record.externalKey, manuscriptId, submissionId, record.title,
        record.journalName, record.detailUrl, record.currentRawStatus, record.currentRawStatus ? normalizePublicStatus(record.currentRawStatus).normalizedStatus : null,
        record.latestProgress, match?.confidence ?? "UNMATCHED", match?.method ?? null,
        JSON.stringify({ events: record.events.length, scanType: parsed.scanType, preprintDoi: record.preprintDoi }), now, now, parsed.scanType === "DETAIL" ? now : null).run();
    if (!manuscriptId) { unmatched++; continue; }
    matched++;
    if (record.preprintDoi) {
      const manualPreprintDoi = await database.prepare(`SELECT 1 AS present FROM manual_field_overrides
        WHERE owner_user_id = ? AND entity_type = 'MANUSCRIPT' AND entity_id = ? AND field_name = 'preprintDoi' LIMIT 1`)
        .bind(owner.id, manuscriptId).first<{ present: number }>();
      if (!manualPreprintDoi) await database.prepare("UPDATE manuscripts SET preprint_doi = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
        .bind(record.preprintDoi, now, manuscriptId, owner.id).run();
    }
    if (parsed.scanType === "DETAIL") eventCount += await importResearchSquareEvents(database, owner, manuscriptId, submissionId, record, now);
  }
  return {
    platform: "research-square",
    found: parsed.records.length,
    imported: 0,
    updated: matched,
    statusEventsAdded: eventCount,
    message: parsed.scanType === "ACCOUNT_LIST"
      ? `Research Square scan found ${parsed.records.length} article${parsed.records.length === 1 ? "" : "s"}: ${matched} linked to existing papers and ${unmatched} left for review.`
      : `Research Square detail updated ${matched} linked paper${matched === 1 ? "" : "s"} and reconciled ${eventCount} dated progress event${eventCount === 1 ? "" : "s"}.`,
  };
}

function bestPaperMatch(title: string, papers: Array<{ id: string; title: string }>): { manuscriptId: string; confidence: string; method: string } | null {
  const exact = papers.filter((paper) => normalizePaperTitle(paper.title) === normalizePaperTitle(title));
  if (exact.length === 1) return { manuscriptId: exact[0].id, confidence: "EXACT", method: "EXACT_TITLE" };
  const ranked = papers.map((paper) => ({ paper, score: paperTitleSimilarity(title, paper.title) })).sort((a, b) => b.score - a.score);
  if (ranked[0]?.score >= 0.86 && (ranked[1]?.score ?? 0) <= ranked[0].score - 0.08) {
    return { manuscriptId: ranked[0].paper.id, confidence: "HIGH", method: `TITLE_SIMILARITY_${ranked[0].score.toFixed(2)}` };
  }
  const sourceTokens = normalizePaperTitle(title).split(" ").filter(Boolean);
  const prefixMatches = papers.map((paper) => {
    const targetTokens = normalizePaperTitle(paper.title).split(" ").filter(Boolean);
    let shared = 0;
    while (shared < sourceTokens.length && shared < targetTokens.length && sourceTokens[shared] === targetTokens[shared]) shared++;
    return { paper, shared };
  }).filter((candidate) => candidate.shared >= 5).sort((left, right) => right.shared - left.shared);
  if (prefixMatches.length === 1 || (prefixMatches[0] && prefixMatches[0].shared > (prefixMatches[1]?.shared ?? 0) + 1)) {
    return { manuscriptId: prefixMatches[0].paper.id, confidence: "HIGH", method: `UNIQUE_TITLE_PREFIX_${prefixMatches[0].shared}` };
  }
  return null;
}

async function selectResearchSquareSubmission(database: D1Database, ownerId: string, manuscriptId: string, record: ResearchSquareRecord, storedSubmissionId: string | null): Promise<string | null> {
  const rows = await database.prepare(`SELECT s.id, j.name, j.short_name FROM submissions s JOIN journals j ON j.id = s.journal_id
    WHERE s.owner_user_id = ? AND s.manuscript_id = ? ORDER BY COALESCE(s.submitted_at, s.created_at) DESC`)
    .bind(ownerId, manuscriptId).all<{ id: string; name: string; short_name: string | null }>();
  if (record.journalName) {
    const ranked = rows.results
      .map((row) => ({ row, score: researchSquareJournalMatchScore(record.journalName!, row.name, row.short_name) }))
      .sort((left, right) => right.score - left.score);
    if (ranked[0]?.score >= 0.8 && (ranked[1]?.score ?? 0) <= ranked[0].score - 0.12) return ranked[0].row.id;
  }
  if (storedSubmissionId) {
    const stored = rows.results.find((row) => row.id === storedSubmissionId);
    // Older builds sometimes linked a Research Square article to whichever
    // submission happened to be current.  Only retain that stored link when
    // the page does not name a journal, or when the named journal still
    // agrees with it.  Otherwise allow the journal match above (or manual
    // review below) to repair the association.
    if (stored && (!record.journalName || researchSquareJournalMatchScore(record.journalName, stored.name, stored.short_name) >= 0.8)) return stored.id;
  }
  // A one-submission paper is unambiguous even when the local journal record
  // only contains an abbreviation. Multi-submission papers require a journal
  // match so a rejected earlier attempt is never projected onto the current
  // journal merely because it is newer.
  if (rows.results.length === 1) return rows.results[0].id;
  return null;
}

function researchSquareJournalMatchScore(sourceName: string, storedName: string, storedShortName: string | null): number {
  const source = normalizePaperTitle(sourceName);
  const names = [storedName, storedShortName ?? ""].map(normalizePaperTitle).filter(Boolean);
  if (names.includes(source)) return 1;
  const sourceCompact = source.replace(/\s/g, "");
  const significant = source.split(" ").filter((token) => !["and", "of", "the", "for"].includes(token));
  const acronym = significant.map((token) => token[0]).join("");
  let best = 0;
  for (const name of names) {
    const compact = name.replace(/\s/g, "");
    if (compact === acronym && acronym.length >= 3) best = Math.max(best, 0.98);
    if (compact.length >= 3 && sourceCompact.startsWith(compact.slice(0, Math.min(3, compact.length)))) best = Math.max(best, 0.86);
    if (compact.length >= 2 && sourceCompact.startsWith(compact.slice(0, 2))) best = Math.max(best, 0.8);
  }
  return best;
}

async function importResearchSquareEvents(database: D1Database, owner: Owner, manuscriptId: string, submissionId: string | null, record: ResearchSquareRecord, detectedAt: number): Promise<number> {
  let count = 0;
  // Older Research Square scans treated the generic My Articles word "Posted"
  // as proof that a preprint existed. It is only a workflow/list status. Repair
  // those false positives before importing the authoritative detail timeline.
  await database.prepare(`DELETE FROM manuscript_events
    WHERE manuscript_id = ? AND source = 'RESEARCH_SQUARE' AND type = 'PREPRINT'
      AND lower(trim(title)) IN ('posted', 'created')`).bind(manuscriptId).run();
  await database.prepare(`UPDATE manuscript_events SET type = 'VERSION'
    WHERE manuscript_id = ? AND source = 'RESEARCH_SQUARE' AND type = 'PREPRINT'
      AND lower(title) LIKE '%not preprint%'`).bind(manuscriptId).run();
  const statusCandidates: Array<{ rawStatus: string; normalizedStatus: string; confidence: string; occurredAt: number }> = [];
  for (const event of record.events) {
    const occurredAt = publisherDate(event.eventDate);
    if (!occurredAt) continue;
    if (event.kind === "JOURNAL_STATUS" && submissionId && event.normalizedStatus !== "UNKNOWN") {
      statusCandidates.push({ rawStatus: event.title, normalizedStatus: event.normalizedStatus, confidence: event.confidence, occurredAt });
      const result = await upsertStatusObservation(database, { submissionId, rawStatus: event.title,
        normalizedStatus: event.normalizedStatus, source: "RESEARCH_SQUARE", confidence: event.confidence,
        statusAt: occurredAt, detectedAt, fallbackOccurredAt: occurredAt,
        notes: "Journal workflow evidence shown on the linked Research Square detail page.", detectedAutomatically: true, dateEvidence: "JOURNAL" });
      if (result.created) count++;
      continue;
    }
    const type = event.kind === "VERSION" ? "VERSION" : event.kind === "PREPRINT" ? "PREPRINT" : "EXTERNAL_PROGRESS";
    const eventSubmissionId = event.kind === "PREPRINT" || event.kind === "VERSION" ? null : submissionId;
    const existing = await database.prepare(`SELECT id FROM manuscript_events WHERE manuscript_id = ?
      AND COALESCE(submission_id, '') = COALESCE(?, '') AND occurred_at = ? AND type = ? AND lower(title) = lower(?) AND source = 'RESEARCH_SQUARE'`)
      .bind(manuscriptId, eventSubmissionId, occurredAt, type, event.title).first<{ id: string }>();
    if (!existing) {
      await database.prepare(`INSERT INTO manuscript_events (id, manuscript_id, submission_id, occurred_at, type, title, notes, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'RESEARCH_SQUARE')`).bind(id("event"), manuscriptId, eventSubmissionId, occurredAt, type, event.title, record.detailUrl).run();
      count++;
    }
  }
  if (submissionId && statusCandidates.length) {
    const latest = statusCandidates.sort((left, right) => right.occurredAt - left.occurredAt)[0];
    const current = await database.prepare(`SELECT current_raw_status, current_normalized_status, website_status_at
      FROM submissions WHERE id = ? AND owner_user_id = ? AND manuscript_id = ?`)
      .bind(submissionId, owner.id, manuscriptId).first<{ current_raw_status: string; current_normalized_status: string; website_status_at: number | null }>();
    const manualStatus = await database.prepare(`SELECT 1 AS present FROM manual_field_overrides
      WHERE owner_user_id = ? AND entity_type = 'SUBMISSION' AND entity_id = ?
        AND field_name IN ('rawStatus', 'normalizedStatus') LIMIT 1`).bind(owner.id, submissionId).first<{ present: number }>();
    const manualStatusDate = await database.prepare(`SELECT 1 AS present FROM manual_field_overrides
      WHERE owner_user_id = ? AND entity_type = 'SUBMISSION' AND entity_id = ? AND field_name = 'statusDate' LIMIT 1`)
      .bind(owner.id, submissionId).first<{ present: number }>();
    const dateIsCurrent = current && (current.website_status_at === null || latest.occurredAt >= current.website_status_at);
    const statusChanged = current && (latest.rawStatus !== current.current_raw_status || latest.normalizedStatus !== current.current_normalized_status);
    if (current && dateIsCurrent) {
      const statements = [database.prepare(`UPDATE submissions SET status_last_checked_at = ?, last_successful_check_at = ?,
        adapter_status = 'ACTIVE', last_error = NULL, last_error_at = NULL,
        website_status_at = CASE WHEN ? THEN ? ELSE website_status_at END, updated_at = ?
        WHERE id = ? AND owner_user_id = ?`).bind(detectedAt, detectedAt, manualStatusDate ? 0 : 1, latest.occurredAt, detectedAt, submissionId, owner.id)];
      if (!manualStatus && statusChanged) {
        statements.push(
          database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?, current_status_confidence = ?,
            current_status_since = ?, website_status_at = CASE WHEN ? THEN ? ELSE website_status_at END, updated_at = ?
            WHERE id = ? AND owner_user_id = ?`).bind(latest.rawStatus, latest.normalizedStatus, latest.confidence,
              latest.occurredAt, manualStatusDate ? 0 : 1, latest.occurredAt, detectedAt, submissionId, owner.id),
          database.prepare("UPDATE manuscripts SET current_status = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
            .bind(latest.normalizedStatus, detectedAt, manuscriptId, owner.id),
        );
      }
      await database.batch(statements);
    }
  }
  return count;
}

export async function linkExternalSourceRecord(owner: Owner, recordId: string, manuscriptId: string, submissionId?: string | null) {
  await assertOwned("manuscripts", manuscriptId, owner.id);
  if (submissionId) await assertOwned("submissions", submissionId, owner.id);
  const result = await db().prepare(`UPDATE external_source_records SET manuscript_id = ?, submission_id = ?,
    match_confidence = 'MANUAL', match_method = 'USER_SELECTED', updated_at = unixepoch()
    WHERE id = ? AND owner_user_id = ?`).bind(manuscriptId, submissionId ?? null, recordId, owner.id).run();
  if (!result.meta.changes) throw new Error("External preprint record was not found.");
  return { message: "Preprint record linked to the selected paper. Synchronize its platform account again to import dated progress." };
}

async function synchronizeEditorialManagerSubmissions(
  owner: Owner,
  platformId: string,
  credentialId: string,
  connection: Awaited<ReturnType<typeof connectEditorialManagerAccount>>,
): Promise<{ imported: number; updated: number }> {
  if (!connection.submissions.length) return { imported: 0, updated: 0 };
  const database = db();
  const siteUrl = `${connection.session.origin}/${connection.session.journalCode}/default2.aspx`;
  const publicationPath = `%/${connection.session.journalCode.toLowerCase()}/%`;
  let journal = await database.prepare(`SELECT id FROM journals WHERE owner_user_id = ?
    AND (lower(name) = lower(?) OR lower(COALESCE(submission_url, '')) LIKE ?) ORDER BY created_at LIMIT 1`)
    .bind(owner.id, connection.publicationName, publicationPath).first<{ id: string }>();
  if (!journal) {
    journal = { id: id("journal") };
    await database.batch([
      database.prepare(`INSERT INTO journals (id, owner_user_id, name, short_name, submission_platform_id, submission_url, last_verified_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind(journal.id, owner.id, connection.publicationName, connection.session.journalCode.toUpperCase(), platformId, siteUrl, unix()),
      audit(owner.id, "IMPORT", "Journal", journal.id),
    ]);
  } else {
    await database.prepare(`UPDATE journals SET submission_platform_id = ?, submission_url = COALESCE(submission_url, ?),
      last_verified_at = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
      .bind(platformId, siteUrl, unix(), journal.id, owner.id).run();
  }

  let imported = 0;
  let updated = 0;
  for (const candidate of connection.submissions) {
    const submittedAt = publisherDate(candidate.initialSubmittedAt);
    const statusChangedAt = publisherDate(candidate.statusChangedAt);
    type ExistingEditorialManagerSubmission = {
      id: string;
      manuscript_id: string;
      current_raw_status: string;
      current_normalized_status: string;
      external_submission_id: string | null;
      external_submission_aliases_json: string | null;
    };
    let existingSubmission = await database.prepare(`SELECT id, manuscript_id, current_raw_status, current_normalized_status,
        external_submission_id, external_submission_aliases_json
      FROM submissions WHERE owner_user_id = ? AND journal_id = ? AND lower(external_submission_id) = lower(?)`)
      .bind(owner.id, journal.id, candidate.externalSubmissionId)
      .first<ExistingEditorialManagerSubmission>();
    if (!existingSubmission && submittedAt !== null) {
      existingSubmission = await database.prepare(`SELECT s.id, s.manuscript_id, s.current_raw_status, s.current_normalized_status,
          s.external_submission_id, s.external_submission_aliases_json
        FROM submissions s JOIN manuscripts m ON m.id = s.manuscript_id
        WHERE s.owner_user_id = ? AND s.journal_id = ? AND s.external_submission_id LIKE 'EM-%-AUTO-%'
          AND lower(trim(m.title)) = lower(trim(?)) AND s.submitted_at = ?
        ORDER BY s.created_at LIMIT 1`)
        .bind(owner.id, journal.id, candidate.title, submittedAt)
        .first<ExistingEditorialManagerSubmission>();
    }
    if (existingSubmission) {
      const externalId = canonicalPlatformManuscriptId("editorial-manager", candidate.externalSubmissionId);
      const accountKey = `${connection.session.origin}/${connection.session.journalCode}`;
      const aliases = [...new Set([
        externalId,
        existingSubmission.external_submission_id,
        ...parseStringArray(existingSubmission.external_submission_aliases_json),
      ].filter((value): value is string => Boolean(value)))];
      const manualStatus = await database.prepare(`SELECT 1 AS present FROM manual_field_overrides
        WHERE owner_user_id = ? AND entity_type = 'SUBMISSION' AND entity_id = ?
          AND field_name IN ('rawStatus', 'normalizedStatus') LIMIT 1`).bind(owner.id, existingSubmission.id).first<{ present: number }>();
      const manualStatusDate = await database.prepare(`SELECT 1 AS present FROM manual_field_overrides
        WHERE owner_user_id = ? AND entity_type = 'SUBMISSION' AND entity_id = ? AND field_name = 'statusDate' LIMIT 1`)
        .bind(owner.id, existingSubmission.id).first<{ present: number }>();
      const source = await database.prepare("SELECT id FROM tracking_sources WHERE submission_id = ? ORDER BY created_at DESC LIMIT 1")
        .bind(existingSubmission.id).first<{ id: string }>();
      const sourceId = source?.id ?? id("source");
      const changed = !manualStatus && candidate.confidence === "HIGH"
        && candidate.normalizedStatus !== "UNKNOWN"
        && (candidate.rawStatus !== existingSubmission.current_raw_status || candidate.normalizedStatus !== existingSubmission.current_normalized_status);
      const statements = [
        database.prepare(`INSERT INTO tracking_sources (id, submission_id, kind, url, adapter_key, credential_id, enabled, check_interval_minutes, next_check_at)
          VALUES (?, ?, 'ACCOUNT_SESSION', ?, 'editorial-manager', ?, 1, 1440, ?)
          ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, url = excluded.url, adapter_key = excluded.adapter_key,
          credential_id = excluded.credential_id, enabled = 1, next_check_at = excluded.next_check_at, updated_at = unixepoch()`)
          .bind(sourceId, existingSubmission.id, candidate.trackingUrl, credentialId, unix() + 86400),
        database.prepare(`UPDATE submissions SET tracking_url = ?, submission_platform_id = ?, external_submission_id = ?,
          platform_identity_key = ?, external_submission_aliases_json = ?, submitted_at = COALESCE(?, submitted_at),
          current_status_since = COALESCE(?, current_status_since), website_status_at = COALESCE(?, website_status_at), adapter_status = 'ACTIVE',
          last_error = NULL, last_error_at = NULL, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
          .bind(candidate.trackingUrl, platformId, externalId,
            platformSubmissionIdentity("editorial-manager", accountKey, externalId), JSON.stringify(aliases), submittedAt,
            manualStatusDate ? null : statusChangedAt,
            manualStatusDate ? null : statusChangedAt, existingSubmission.id, owner.id),
      ];
      if (changed) {
        const now = unix();
        const occurredAt = statusChangedAt ?? now;
        statements.push(
          database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?, current_status_confidence = ?,
            current_status_since = CASE WHEN current_normalized_status <> ? THEN ? ELSE current_status_since END,
            website_status_at = COALESCE(?, website_status_at), updated_at = ?
            WHERE id = ? AND owner_user_id = ?`)
            .bind(candidate.rawStatus, candidate.normalizedStatus, candidate.confidence, candidate.normalizedStatus, occurredAt,
              manualStatusDate ? null : statusChangedAt, now, existingSubmission.id, owner.id),
          database.prepare("UPDATE manuscripts SET current_status = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
            .bind(candidate.normalizedStatus, now, existingSubmission.manuscript_id, owner.id),
        );
      }
      await database.batch(statements);
      if (changed) {
        await upsertStatusObservation(database, {
          submissionId: existingSubmission.id,
          rawStatus: candidate.rawStatus,
          normalizedStatus: candidate.normalizedStatus,
          source: "EDITORIAL_MANAGER_IMPORT",
          confidence: candidate.confidence,
          statusAt: statusChangedAt,
          detectedAt: unix(),
          fallbackOccurredAt: statusChangedAt ?? unix(),
          notes: "Imported from the connected Author submission folder.",
          previousRawStatus: existingSubmission.current_raw_status,
          previousNormalizedStatus: existingSubmission.current_normalized_status,
          detectedAutomatically: true,
          dateEvidence: statusChangedAt === null ? "INFERRED" : "JOURNAL",
        });
      }
      updated++;
      continue;
    }

    const manuscript = { id: id("manuscript") };
    const reference = `EM-${connection.session.journalCode.toUpperCase()}-${(await shortHash(candidate.externalSubmissionId)).slice(0, 8).toUpperCase()}`;
    await database.batch([
      database.prepare(`INSERT INTO manuscripts (id, owner_user_id, internal_reference, title, current_status, notes)
        VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(manuscript.id, owner.id, reference, candidate.title, candidate.normalizedStatus,
          candidate.externalSubmissionIdSource === "DERIVED"
            ? "Imported from a connected Editorial Manager Author account. The platform did not expose a visible manuscript number, so a stable local tracking ID was derived from the listing metadata. Cross-journal title matches require confirmation before papers are merged."
            : "Imported from a connected Editorial Manager Author account. Cross-journal title matches require confirmation before papers are merged."),
      database.prepare(`INSERT INTO manuscript_events (id, manuscript_id, type, title, source)
        VALUES (?, ?, 'IMPORTED', 'Paper imported from Editorial Manager', 'EDITORIAL_MANAGER')`)
        .bind(id("event"), manuscript.id),
      audit(owner.id, "IMPORT", "Manuscript", manuscript.id),
    ]);
    const submissionId = id("submission");
    const now = unix();
    const initialStatusAt = statusChangedAt ?? submittedAt ?? now;
    await database.batch([
      database.prepare(`INSERT INTO submissions (id, owner_user_id, manuscript_id, journal_id, submission_platform_id,
        external_submission_id, platform_identity_key, external_submission_aliases_json, tracking_url, submitted_at, current_raw_status, current_normalized_status, current_status_confidence,
        current_status_since, website_status_at, status_last_checked_at, last_successful_check_at, adapter_status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`)
        .bind(submissionId, owner.id, manuscript.id, journal.id, platformId, candidate.externalSubmissionId,
          platformSubmissionIdentity("editorial-manager", `${connection.session.origin}/${connection.session.journalCode}`, candidate.externalSubmissionId),
          JSON.stringify([candidate.externalSubmissionId]), candidate.trackingUrl,
          submittedAt, candidate.rawStatus, candidate.normalizedStatus, candidate.confidence, initialStatusAt, statusChangedAt, now, now),
      database.prepare(`INSERT INTO tracking_sources (id, submission_id, kind, url, adapter_key, credential_id, enabled, check_interval_minutes, next_check_at)
        VALUES (?, ?, 'ACCOUNT_SESSION', ?, 'editorial-manager', ?, 1, 1440, ?)`)
        .bind(id("source"), submissionId, candidate.trackingUrl, credentialId, now + 86400),
      database.prepare(`INSERT INTO manuscript_events (id, manuscript_id, submission_id, occurred_at, type, title, source)
        VALUES (?, ?, ?, ?, 'SUBMISSION_IMPORTED', 'Submission imported from Editorial Manager', 'EDITORIAL_MANAGER')`)
        .bind(id("event"), manuscript.id, submissionId, submittedAt ?? now),
      database.prepare("UPDATE manuscripts SET current_status = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
        .bind(candidate.normalizedStatus, now, manuscript.id, owner.id),
      audit(owner.id, "IMPORT", "Submission", submissionId),
    ]);
    await upsertStatusObservation(database, {
      submissionId,
      rawStatus: candidate.rawStatus,
      normalizedStatus: candidate.normalizedStatus,
      source: "EDITORIAL_MANAGER_IMPORT",
      confidence: candidate.confidence,
      statusAt: statusChangedAt,
      detectedAt: now,
      fallbackOccurredAt: initialStatusAt,
      notes: `Imported from ${candidate.folder}.`,
      detectedAutomatically: true,
      dateEvidence: statusChangedAt === null ? "INFERRED" : "JOURNAL",
    });
    imported++;
  }
  return { imported, updated };
}

export async function syncEditorialManagerCredential(owner: Owner, credentialId: string) {
  const database = db();
  const credential = await database.prepare(`SELECT c.id, c.submission_platform_id, c.encrypted_payload
    FROM tracking_credentials c JOIN submission_platforms p ON p.id = c.submission_platform_id
    WHERE c.id = ? AND c.owner_user_id = ? AND p.key = 'editorial-manager'`)
    .bind(credentialId, owner.id)
    .first<{ id: string; submission_platform_id: string; encrypted_payload: string }>();
  if (!credential) throw new Error("Connected Editorial Manager account not found.");
  const session = await decryptSecret<EditorialManagerSession>(credential.encrypted_payload, trackingCredentialKey());
  const discovery = await discoverEditorialManagerAccountSubmissions(session);
  const refreshedPayload = await encryptSecret(discovery.session, trackingCredentialKey());
  await database.prepare(`UPDATE tracking_credentials SET encrypted_payload = ?, last_used_at = ?, updated_at = ?
    WHERE id = ? AND owner_user_id = ?`).bind(refreshedPayload, unix(), unix(), credential.id, owner.id).run();
  const synchronized = await synchronizeEditorialManagerSubmissions(owner, credential.submission_platform_id, credential.id, {
    ...discovery,
    message: `${discovery.submissions.length} submission${discovery.submissions.length === 1 ? "" : "s"} found.`,
  });
  return {
    found: discovery.submissions.length,
    imported: synchronized.imported,
    updated: synchronized.updated,
    message: discovery.submissions.length
      ? `Sync complete. ${synchronized.imported} submission${synchronized.imported === 1 ? "" : "s"} imported and ${synchronized.updated} existing record${synchronized.updated === 1 ? "" : "s"} refreshed.`
      : `The account is connected, but no submission rows were recognized. ${discovery.scanSummary}`,
  };
}

export async function syncScholarOneCredential(owner: Owner, credentialId: string) {
  const database = db();
  const credential = await database.prepare(`SELECT c.id, c.submission_platform_id, c.encrypted_payload
    FROM tracking_credentials c JOIN submission_platforms p ON p.id = c.submission_platform_id
    WHERE c.id = ? AND c.owner_user_id = ? AND p.key = 'scholarone'`)
    .bind(credentialId, owner.id)
    .first<{ id: string; submission_platform_id: string; encrypted_payload: string }>();
  if (!credential) throw new Error("Connected ScholarOne account not found.");
  const session = await decryptSecret<ScholarOneSession>(credential.encrypted_payload, trackingCredentialKey());
  const discovery = await discoverScholarOneAccountSubmissions(session);
  const refreshedPayload = await encryptSecret(discovery.session, trackingCredentialKey());
  await database.prepare(`UPDATE tracking_credentials SET encrypted_payload = ?, expires_at = ?, last_used_at = ?, updated_at = ?
    WHERE id = ? AND owner_user_id = ?`)
    .bind(refreshedPayload, unix(new Date(discovery.session.expiresAt)), unix(), unix(), credential.id, owner.id).run();
  const synchronized = await synchronizeScholarOneSubmissions(owner, credential.submission_platform_id, credential.id, {
    ...discovery,
    message: `${discovery.submissions.length} submission${discovery.submissions.length === 1 ? "" : "s"} found.`,
  });
  return {
    found: discovery.submissions.length,
    imported: synchronized.imported,
    updated: synchronized.updated,
    message: discovery.submissions.length
      ? `ScholarOne sync complete. ${synchronized.imported} submission${synchronized.imported === 1 ? "" : "s"} imported and ${synchronized.updated} existing record${synchronized.updated === 1 ? "" : "s"} refreshed.`
      : `The ScholarOne account is connected, but no Submitted Manuscripts rows were recognized. ${discovery.scanSummary}`,
  };
}

async function ensureSnappPlatform(database: D1Database): Promise<{ id: string }> {
  let platform = await database.prepare("SELECT id FROM submission_platforms WHERE key = 'snapp'").first<{ id: string }>();
  if (!platform) {
    platform = { id: id("platform") };
    await database.prepare(`INSERT INTO submission_platforms (id, key, name, support_level, adapter_key, notes)
      VALUES (?, 'snapp', 'Springer Nature SNAPP', 'SUPPORTED', 'snapp-account',
        'Reusable encrypted Springer Nature account connection plus direct manuscript URLs.')`).bind(platform.id).run();
  } else {
    await database.prepare(`UPDATE submission_platforms SET name = 'Springer Nature SNAPP', support_level = 'SUPPORTED',
      adapter_key = 'snapp-account', notes = 'Reusable encrypted Springer Nature account connection plus direct manuscript URLs.',
      updated_at = unixepoch() WHERE id = ?`).bind(platform.id).run();
  }
  return platform;
}

export async function connectSnappAccountCredential(owner: Owner, input: {
  trackingUrl: string;
  email: string;
  password: string;
  submissionId?: string;
}) {
  let inspection: SnappAccountInspection;
  try {
    inspection = await connectSnappAccount(input.trackingUrl, input.email, input.password);
  } catch (error) {
    await authAudit(owner.id, "CREDENTIAL_CONNECT", "TrackingCredential", null, "FAILURE", "snapp").run();
    throw error;
  }
  const database = db();
  const platform = await ensureSnappPlatform(database);
  const accountKey = (await shortHash(input.email.trim().toLowerCase())).slice(0, 8);
  const label = `Springer Nature · ${inspection.session.emailHint} · ${accountKey}`.slice(0, 200);
  const encryptedPayload = await encryptSecret(inspection.session, trackingCredentialKey());
  const existing = await database.prepare("SELECT id FROM tracking_credentials WHERE owner_user_id = ? AND label = ?")
    .bind(owner.id, label).first<{ id: string }>();
  const credentialId = existing?.id ?? id("credential");
  await database.batch([
    database.prepare(`INSERT INTO tracking_credentials (id, owner_user_id, submission_platform_id, kind, label, encrypted_payload, key_version, expires_at, last_used_at)
      VALUES (?, ?, ?, 'ACCOUNT_PASSWORD', ?, ?, 1, ?, ?)
      ON CONFLICT(owner_user_id, label) DO UPDATE SET submission_platform_id = excluded.submission_platform_id,
        kind = excluded.kind, encrypted_payload = excluded.encrypted_payload, key_version = excluded.key_version,
        expires_at = excluded.expires_at, last_used_at = excluded.last_used_at, updated_at = unixepoch()`)
      .bind(credentialId, owner.id, platform.id, label, encryptedPayload, unix(new Date(inspection.session.expiresAt)), unix()),
    authAudit(owner.id, existing ? "CREDENTIAL_REFRESH" : "CREDENTIAL_CONNECT", "TrackingCredential", credentialId, "SUCCESS", "snapp"),
  ]);
  let linkedSubmissionId = input.submissionId ?? null;
  if (linkedSubmissionId) await assertOwned("submissions", linkedSubmissionId, owner.id);
  if (!linkedSubmissionId) {
    const match = await database.prepare("SELECT id FROM submissions WHERE owner_user_id = ? AND tracking_url = ? ORDER BY updated_at DESC LIMIT 1")
      .bind(owner.id, input.trackingUrl).first<{ id: string }>();
    linkedSubmissionId = match?.id ?? null;
  }
  if (linkedSubmissionId) {
    await applySnappAccountInspection(owner, linkedSubmissionId, credentialId, input.trackingUrl, inspection);
  }
  return {
    credentialId,
    label,
    linkedSubmissionId,
    statusFound: Boolean(inspection.candidate),
    message: linkedSubmissionId
      ? inspection.candidate
        ? "Springer Nature account connected. The SNAPP manuscript and its available journal-dated history were synchronized."
        : "Springer Nature account connected and automatic access is available. The current page did not expose server-rendered status history, so the browser Show history scan remains available as a supplement."
      : "Springer Nature account connected. Select this reusable account in each SNAPP submission's tracking configuration.",
  };
}

async function applySnappAccountInspection(
  owner: Owner,
  submissionId: string,
  credentialId: string,
  trackingUrl: string,
  inspection: SnappAccountInspection,
): Promise<void> {
  const database = db();
  const platform = await ensureSnappPlatform(database);
  const current = await database.prepare(`SELECT id, manuscript_id, current_raw_status, current_normalized_status, submitted_at
    FROM submissions WHERE id = ? AND owner_user_id = ?`).bind(submissionId, owner.id)
    .first<{ id: string; manuscript_id: string; current_raw_status: string; current_normalized_status: string; submitted_at: number | null }>();
  if (!current) throw new Error("Submission not found.");
  const source = await database.prepare("SELECT id FROM tracking_sources WHERE submission_id = ? ORDER BY created_at DESC LIMIT 1")
    .bind(submissionId).first<{ id: string }>();
  const sourceId = source?.id ?? id("source");
  const now = unix();
  const candidate = inspection.candidate;
  const statusAt = publisherDate(candidate?.statusChangedAt ?? null);
  const submittedAt = publisherDate(candidate?.initialSubmittedAt ?? null);
  const manualStatus = await database.prepare(`SELECT 1 AS present FROM manual_field_overrides
    WHERE owner_user_id = ? AND entity_type = 'SUBMISSION' AND entity_id = ?
      AND field_name IN ('rawStatus', 'normalizedStatus') LIMIT 1`).bind(owner.id, submissionId).first<{ present: number }>();
  const manualStatusDate = await database.prepare(`SELECT 1 AS present FROM manual_field_overrides
    WHERE owner_user_id = ? AND entity_type = 'SUBMISSION' AND entity_id = ? AND field_name = 'statusDate' LIMIT 1`)
    .bind(owner.id, submissionId).first<{ present: number }>();
  const changed = Boolean(!manualStatus && candidate && candidate.normalizedStatus !== "UNKNOWN"
    && (candidate.rawStatus !== current.current_raw_status || candidate.normalizedStatus !== current.current_normalized_status));
  const statements = [
    database.prepare(`INSERT INTO tracking_sources (id, submission_id, kind, url, adapter_key, credential_id, enabled, check_interval_minutes, next_check_at)
      VALUES (?, ?, 'ACCOUNT_SESSION', ?, 'snapp-account', ?, 1, 1440, ?)
      ON CONFLICT(id) DO UPDATE SET kind = 'ACCOUNT_SESSION', url = excluded.url, adapter_key = 'snapp-account',
        credential_id = excluded.credential_id, enabled = 1, next_check_at = excluded.next_check_at, updated_at = unixepoch()`)
      .bind(sourceId, submissionId, trackingUrl, credentialId, now + 86400),
    database.prepare(`UPDATE submissions SET tracking_url = ?, submission_platform_id = ?, submitted_at = COALESCE(submitted_at, ?),
      status_last_checked_at = ?, last_successful_check_at = ?, adapter_status = 'ACTIVE', last_error = NULL, last_error_at = NULL,
      website_status_at = CASE WHEN ? IS NOT NULL AND current_normalized_status = ? THEN ? ELSE website_status_at END,
      updated_at = ? WHERE id = ? AND owner_user_id = ?`)
      .bind(trackingUrl, platform.id, submittedAt, now, now, manualStatusDate ? null : statusAt,
        candidate?.normalizedStatus ?? null, manualStatusDate ? null : statusAt, now, submissionId, owner.id),
  ];
  if (candidate && changed && candidate.confidence !== "LOW") {
    statements.push(
      database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?, current_status_confidence = ?,
        current_status_since = CASE WHEN current_normalized_status <> ? THEN ? ELSE current_status_since END,
        website_status_at = COALESCE(?, website_status_at), updated_at = ? WHERE id = ? AND owner_user_id = ?`)
        .bind(candidate.rawStatus, candidate.normalizedStatus, candidate.confidence, candidate.normalizedStatus,
          statusAt ?? submittedAt ?? now, manualStatusDate ? null : statusAt, now, submissionId, owner.id),
      database.prepare("UPDATE manuscripts SET current_status = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
        .bind(candidate.normalizedStatus, now, current.manuscript_id, owner.id),
    );
  }
  await database.batch(statements);
  if (candidate) {
    await reconcileCandidateStatusEvents(database, submissionId, candidate, "SNAPP_ACCOUNT",
      "Read from the authenticated Springer Nature SNAPP manuscript page.", now, submittedAt ?? now,
      { rawStatus: current.current_raw_status, normalizedStatus: current.current_normalized_status });
  }
}

type SnappDirectCredential = { platform: "snapp"; url: string; connectedAt: string; submissionId: string | null };

export async function connectSnappDirectCredential(owner: Owner, input: { trackingUrl: string; submissionId?: string }) {
  const validatedUrl = validatePublicTrackingUrl(input.trackingUrl);
  const detection = detectPlatform(validatedUrl);
  if (detection.key !== "snapp") throw new Error("Use a Springer Nature Snapp direct submission URL.");
  let inspection: PublicTrackingInspection | null = null;
  try { inspection = await inspectPublicTrackingUrl(validatedUrl); } catch { /* A protected direct URL remains valid even when its login journey cannot be inspected server-side. */ }
  const loginRequired = inspection?.loginRequired ?? true;
  const database = db();
  let platform = await database.prepare("SELECT id FROM submission_platforms WHERE key = 'snapp'").first<{ id: string }>();
  if (!platform) {
    platform = { id: id("platform") };
    await database.prepare(`INSERT INTO submission_platforms (id, key, name, support_level, adapter_key, notes)
      VALUES (?, 'snapp', 'Springer Nature Snapp', 'EXPERIMENTAL', 'snapp-public-url', 'Direct submission URLs are checked without collecting a Springer Nature password.')`)
      .bind(platform.id).run();
  }
  let linkedSubmissionId = input.submissionId ?? null;
  if (linkedSubmissionId) await assertOwned("submissions", linkedSubmissionId, owner.id);
  if (!linkedSubmissionId) {
    const matched = await database.prepare("SELECT id FROM submissions WHERE owner_user_id = ? AND tracking_url = ? ORDER BY updated_at DESC LIMIT 1")
      .bind(owner.id, validatedUrl.toString()).first<{ id: string }>();
    linkedSubmissionId = matched?.id ?? null;
  }
  const connectionKey = (await shortHash(validatedUrl.toString())).slice(0, 8);
  const directSubmissionId = validatedUrl.pathname.match(/\/submission-details\/([a-z0-9-]{16,})/i)?.[1];
  const labelBase = loginRequired
    ? `Springer Nature Snapp · ${directSubmissionId?.slice(0, 8) ?? connectionKey}`
    : inspection?.pageTitle?.replace(/\s+/g, " ").trim().slice(0, 120) || "Springer Nature Snapp";
  const label = `${labelBase} · direct · ${connectionKey}`.slice(0, 200);
  const payload: SnappDirectCredential = { platform: "snapp", url: validatedUrl.toString(), connectedAt: new Date().toISOString(), submissionId: linkedSubmissionId };
  const encryptedPayload = await encryptSecret(payload, trackingCredentialKey());
  const existing = await database.prepare("SELECT id FROM tracking_credentials WHERE owner_user_id = ? AND label = ?")
    .bind(owner.id, label).first<{ id: string }>();
  const credentialId = existing?.id ?? id("credential");
  await database.batch([
    database.prepare(`INSERT INTO tracking_credentials (id, owner_user_id, submission_platform_id, kind, label, encrypted_payload, key_version, expires_at, last_used_at)
      VALUES (?, ?, ?, 'DIRECT_URL', ?, ?, 1, NULL, ?)
      ON CONFLICT(owner_user_id, label) DO UPDATE SET submission_platform_id = excluded.submission_platform_id,
      kind = excluded.kind, encrypted_payload = excluded.encrypted_payload, expires_at = NULL,
      last_used_at = excluded.last_used_at, updated_at = unixepoch()`)
      .bind(credentialId, owner.id, platform.id, label, encryptedPayload, unix()),
    authAudit(owner.id, existing ? "DIRECT_LINK_REFRESH" : "DIRECT_LINK_CONNECT", "TrackingCredential", credentialId, "SUCCESS", "snapp"),
  ]);
  if (linkedSubmissionId) {
    const source = await database.prepare("SELECT id FROM tracking_sources WHERE submission_id = ? ORDER BY created_at DESC LIMIT 1")
      .bind(linkedSubmissionId).first<{ id: string }>();
    const sourceId = source?.id ?? id("source");
    await database.batch([
      database.prepare(`INSERT INTO tracking_sources (id, submission_id, kind, url, adapter_key, credential_id, enabled, check_interval_minutes, next_check_at)
        VALUES (?, ?, 'PUBLIC_URL', ?, 'snapp-public-url', ?, ?, 1440, ?)
        ON CONFLICT(id) DO UPDATE SET kind = 'PUBLIC_URL', url = excluded.url, adapter_key = 'snapp-public-url',
        credential_id = excluded.credential_id, enabled = excluded.enabled, next_check_at = excluded.next_check_at, updated_at = unixepoch()`)
        .bind(sourceId, linkedSubmissionId, validatedUrl.toString(), credentialId, loginRequired ? 0 : 1,
          loginRequired ? null : unix() + 86400),
      database.prepare(`UPDATE submissions SET tracking_url = ?, submission_platform_id = ?, adapter_status = ?,
        last_error = ?, last_error_at = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
        .bind(validatedUrl.toString(), platform.id, loginRequired ? "AUTH_REQUIRED" : "ACTIVE",
          loginRequired ? "Springer Nature sign-in is required before the visible page can be scanned." : null,
          loginRequired ? unix() : null, linkedSubmissionId, owner.id),
    ]);
    if (loginRequired) {
      return {
        credentialId, label, linkedSubmissionId, inspection,
        message: "SNAPP link saved. Springer Nature requires sign-in; open the submission details page and use the browser scanner to import the visible status and website date.",
      };
    }
    const checked = await checkTrackingNow(owner, linkedSubmissionId);
    return { credentialId, label, linkedSubmissionId, inspection, message: `Snapp direct link connected to the submission. ${checked.message}` };
  }
  return {
    credentialId,
    label,
    linkedSubmissionId: null,
    inspection,
    message: loginRequired
      ? "SNAPP link saved. Sign in to Springer Nature, open this submission details page, and use the browser scanner to import it."
      : inspection?.rawStatus
      ? `Snapp direct link connected. It currently shows “${inspection.rawStatus}”. Link it to a submission to add changes to that timeline.`
      : "Snapp direct link connected. The page is reachable, but it does not expose a submission status yet; link it to an existing submission when ready.",
  };
}

export async function syncTrackingCredential(owner: Owner, credentialId: string) {
  const credential = await db().prepare(`SELECT c.kind, c.encrypted_payload, p.key AS platform_key
    FROM tracking_credentials c JOIN submission_platforms p ON p.id = c.submission_platform_id
    WHERE c.id = ? AND c.owner_user_id = ?`).bind(credentialId, owner.id)
    .first<{ kind: string; encrypted_payload: string; platform_key: string }>();
  if (!credential) throw new Error("Connected journal account or link not found.");
  if (credential.platform_key === "editorial-manager") return syncEditorialManagerCredential(owner, credentialId);
  if (credential.platform_key === "scholarone") return syncScholarOneCredential(owner, credentialId);
  if (credential.platform_key === "snapp" && credential.kind === "ACCOUNT_PASSWORD") {
    const sources = await db().prepare(`SELECT submission_id FROM tracking_sources
      WHERE credential_id = ? AND kind = 'ACCOUNT_SESSION' ORDER BY created_at`)
      .bind(credentialId).all<{ submission_id: string }>();
    if (!sources.results.length) return { message: "Springer Nature account is connected. Link it to a SNAPP submission to begin automatic checks." };
    let succeeded = 0;
    let failed = 0;
    for (const source of sources.results) {
      const result = await checkTrackingNow(owner, source.submission_id);
      if (result.ok) succeeded++; else failed++;
    }
    return { message: `SNAPP account sync finished: ${succeeded} submission${succeeded === 1 ? "" : "s"} checked${failed ? `, ${failed} needing attention` : ""}.` };
  }
  if (credential.platform_key === "snapp" && credential.kind === "DIRECT_URL") {
    const payload = await decryptSecret<SnappDirectCredential>(credential.encrypted_payload, trackingCredentialKey());
    if (payload.submissionId) return checkTrackingNow(owner, payload.submissionId);
    const inspection = await inspectPublicTrackingUrl(payload.url);
    await db().prepare("UPDATE tracking_credentials SET last_used_at = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
      .bind(unix(), unix(), credentialId, owner.id).run();
    return {
      message: inspection.loginRequired
        ? "SNAPP link is valid and reaches Springer Nature sign-in. Open the signed-in detail page and use the browser scanner to synchronize it."
        : inspection.rawStatus ? `Snapp link checked. Current status: ${inspection.rawStatus}.` : "Snapp link checked, but no explicit status is visible on the page.",
    };
  }
  throw new Error("This connection type cannot be synchronized automatically.");
}

export async function configureSubmissionTracking(owner: Owner, input: {
  submissionId: string;
  mode: "PUBLIC_URL" | "ACCOUNT_SESSION" | "MANUAL";
  intervalMinutes: number;
  credentialId?: string;
}) {
  if (![0, 720, 1440, 4320, 10080].includes(input.intervalMinutes)) throw new Error("Invalid tracking interval.");
  const database = db();
  const submission = await database.prepare("SELECT id, tracking_url FROM submissions WHERE id = ? AND owner_user_id = ?")
    .bind(input.submissionId, owner.id).first<{ id: string; tracking_url: string | null }>();
  if (!submission) throw new Error("Submission not found.");
  if (input.mode !== "MANUAL" && !submission.tracking_url) throw new Error("Add a tracking URL before enabling automatic checks.");

  let credentialId: string | null = null;
  if (input.mode === "ACCOUNT_SESSION") {
    if (!input.credentialId) throw new Error("Select a verified journal account.");
    const credential = await database.prepare(`SELECT c.id, c.encrypted_payload, p.key AS platform_key
      FROM tracking_credentials c JOIN submission_platforms p ON p.id = c.submission_platform_id
      WHERE c.id = ? AND c.owner_user_id = ?`).bind(input.credentialId, owner.id)
      .first<{ id: string; encrypted_payload: string; platform_key: string }>();
    if (!credential || !["editorial-manager", "scholarone", "snapp"].includes(credential.platform_key)) throw new Error("Verified journal account not found.");
    const trackingUrl = new URL(submission.tracking_url!);
    const journalCode = trackingUrl.pathname.split("/").filter(Boolean)[0]?.toLowerCase();
    if (credential.platform_key === "editorial-manager") {
      const session = await decryptSecret<EditorialManagerSession>(credential.encrypted_payload, trackingCredentialKey());
      if (trackingUrl.origin !== session.origin || journalCode !== session.journalCode) throw new Error("The selected account belongs to a different Editorial Manager publication.");
    } else if (credential.platform_key === "scholarone") {
      const session = await decryptSecret<ScholarOneSession>(credential.encrypted_payload, trackingCredentialKey());
      if (trackingUrl.origin !== session.origin || journalCode !== session.siteCode) throw new Error("The selected account belongs to a different ScholarOne journal.");
    } else {
      await decryptSecret<SnappAccountSession>(credential.encrypted_payload, trackingCredentialKey());
      if (detectPlatform(trackingUrl).key !== "snapp" || !isSingleSnappSubmissionUrl(trackingUrl.toString())) {
        throw new Error("The selected Springer Nature account requires a direct SNAPP submission-details URL.");
      }
    }
    credentialId = credential.id;
  }

  const existing = await database.prepare("SELECT id FROM tracking_sources WHERE submission_id = ? ORDER BY created_at DESC LIMIT 1")
    .bind(input.submissionId).first<{ id: string }>();
  const sourceId = existing?.id ?? id("source");
  const selectedCredentialPlatform = credentialId
    ? await database.prepare(`SELECT p.key FROM tracking_credentials c JOIN submission_platforms p ON p.id = c.submission_platform_id
        WHERE c.id = ? AND c.owner_user_id = ?`).bind(credentialId, owner.id).first<{ key: string }>()
    : null;
  const adapterKey = input.mode === "ACCOUNT_SESSION"
    ? selectedCredentialPlatform?.key === "snapp" ? "snapp-account" : selectedCredentialPlatform?.key ?? "manual"
    : input.mode === "PUBLIC_URL"
      ? publicTrackingAdapterKey(submission.tracking_url!)
      : "manual";
  const enabled = input.mode === "MANUAL" ? 0 : 1;
  const nextCheckAt = enabled && input.intervalMinutes > 0 ? unix() + input.intervalMinutes * 60 : null;
  await database.batch([
    database.prepare(`INSERT INTO tracking_sources (id, submission_id, kind, url, adapter_key, credential_id, enabled, check_interval_minutes, next_check_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, url = excluded.url, adapter_key = excluded.adapter_key,
      credential_id = excluded.credential_id, enabled = excluded.enabled, check_interval_minutes = excluded.check_interval_minutes,
      next_check_at = excluded.next_check_at, updated_at = unixepoch()`)
      .bind(sourceId, input.submissionId, input.mode, submission.tracking_url, adapterKey, credentialId, enabled, input.intervalMinutes, nextCheckAt),
    database.prepare("UPDATE submissions SET adapter_status = ?, last_error = NULL, last_error_at = NULL, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?")
      .bind(input.mode === "MANUAL" ? "MANUAL_ONLY" : "ACTIVE", input.submissionId, owner.id),
    audit(owner.id, "TRACKING_CONFIGURATION", "Submission", input.submissionId),
  ]);
  return { message: input.mode === "ACCOUNT_SESSION" ? "Verified account tracking is selected." : input.mode === "PUBLIC_URL" ? "Public URL tracking is selected." : "Automatic tracking is paused." };
}

export async function disconnectTrackingCredential(owner: Owner, credentialId: string) {
  const credential = await db().prepare("SELECT id FROM tracking_credentials WHERE id = ? AND owner_user_id = ?")
    .bind(credentialId, owner.id).first<{ id: string }>();
  if (!credential) throw new Error("Tracking account not found.");
  await db().batch([
    db().prepare(`UPDATE tracking_sources SET kind = 'MANUAL', adapter_key = 'manual', credential_id = NULL,
      enabled = 0, next_check_at = NULL, updated_at = unixepoch() WHERE credential_id = ?`).bind(credentialId),
    db().prepare("DELETE FROM tracking_credentials WHERE id = ? AND owner_user_id = ?").bind(credentialId, owner.id),
    authAudit(owner.id, "CREDENTIAL_DISCONNECT", "TrackingCredential", credentialId, "SUCCESS"),
  ]);
  return { message: "The journal session was deleted. Affected submissions now use manual tracking." };
}

export async function checkTrackingNow(owner: Owner, submissionId: string): Promise<TrackingCheckResult> {
  const database = db();
  const record = await database.prepare(`SELECT s.id, s.manuscript_id, s.tracking_url, s.external_submission_id, s.current_raw_status, s.current_normalized_status,
      source.id AS source_id, source.url AS source_url, source.check_interval_minutes,
      source.kind AS source_kind, source.adapter_key, source.credential_id
    FROM submissions s
    LEFT JOIN tracking_sources source ON source.id = (
      SELECT id FROM tracking_sources WHERE submission_id = s.id ORDER BY created_at DESC LIMIT 1
    )
    WHERE s.id = ? AND s.owner_user_id = ?`)
    .bind(submissionId, owner.id)
    .first<{ id: string; manuscript_id: string; tracking_url: string | null; external_submission_id: string | null; current_raw_status: string; current_normalized_status: string; source_id: string | null; source_url: string | null; check_interval_minutes: number | null; source_kind: string | null; adapter_key: string | null; credential_id: string | null }>();
  if (!record) throw new Error("Submission not found.");
  const trackingUrl = record.source_url ?? record.tracking_url;
  if (!trackingUrl) throw new Error("This submission has no tracking URL.");
  if (record.source_kind === "MANUAL") throw new Error("Automatic tracking is paused for this submission.");

  const sourceId = record.source_id ?? id("source");
  if (!record.source_id) {
    const publicAdapterKey = publicTrackingAdapterKey(trackingUrl);
    await database.prepare(`INSERT INTO tracking_sources (id, submission_id, kind, url, adapter_key, enabled)
      VALUES (?, ?, 'PUBLIC_URL', ?, ?, 1)`).bind(sourceId, submissionId, trackingUrl, publicAdapterKey).run();
  }
  const adapterKey = record.adapter_key === "editorial-manager" || record.adapter_key === "scholarone" || record.adapter_key === "snapp-account"
    ? record.adapter_key
    : publicTrackingAdapterKey(trackingUrl);
  const runId = id("run");
  const startedAt = unix();
  await database.prepare(`INSERT INTO tracking_runs (id, submission_id, tracking_source_id, adapter_key, started_at, outcome)
    VALUES (?, ?, ?, ?, ?, 'RUNNING')`).bind(runId, submissionId, sourceId, adapterKey, startedAt).run();

  if (adapterKey === "editorial-manager") {
    return checkEditorialManagerTracking(owner, submissionId, record, trackingUrl, sourceId, runId);
  }
  if (adapterKey === "scholarone") {
    return checkScholarOneTracking(owner, submissionId, record, trackingUrl, sourceId, runId);
  }
  if (adapterKey === "snapp-account") {
    return checkSnappAccountTracking(owner, submissionId, record, trackingUrl, sourceId, runId);
  }

  try {
    const inspection = await inspectPublicTrackingUrl(trackingUrl);
    const statusChanged = Boolean(
      inspection.rawStatus
      && inspection.normalizedStatus
      && inspection.normalizedStatus !== "UNKNOWN"
      && (inspection.rawStatus !== record.current_raw_status || inspection.normalizedStatus !== record.current_normalized_status),
    );
    const autoApplied = Boolean(
      !inspection.loginRequired
      && statusChanged
      && inspection.platform.key === "snapp"
      && isSingleSnappSubmissionUrl(inspection.finalUrl)
      && (inspection.statusConfidence === "EXACT" || inspection.statusConfidence === "HIGH"),
    );
    const changeDetected = statusChanged;
    const outcome = inspection.loginRequired
      ? "AUTH_REQUIRED"
      : autoApplied
        ? "CHANGE_APPLIED"
        : changeDetected
        ? "CHANGE_DETECTED"
        : inspection.rawStatus
          ? "UNCHANGED"
          : "SUCCESS_NO_STATUS";
    const finishedAt = unix();
    const intervalMinutes = record.check_interval_minutes ?? 1440;
    const nextCheckAt = intervalMinutes > 0 ? finishedAt + intervalMinutes * 60 : null;
    const message = trackingMessage(outcome, inspection);
    const websiteStatusAt = publisherDate(inspection.statusDate);
    const statusDateMatchesCurrent = Boolean(
      !inspection.loginRequired
      && !statusChanged
      && websiteStatusAt
      && inspection.normalizedStatus === record.current_normalized_status
      && (inspection.statusConfidence === "EXACT" || inspection.statusConfidence === "HIGH")
      && (inspection.platform.key === "snapp" || inspection.platform.key === "scholarone"),
    );
    const batch = [
      database.prepare(`UPDATE tracking_runs SET finished_at = ?, outcome = ?, http_status = ?, detected_raw_status = ?,
        detected_normalized_status = ?, confidence = ?, diagnostic_code = ?, error_message = ?, metadata_json = ? WHERE id = ?`)
        .bind(finishedAt, outcome, inspection.httpStatus, inspection.rawStatus, inspection.normalizedStatus,
          inspection.statusConfidence, inspection.loginRequired ? "LOGIN_PAGE" : null,
          inspection.loginRequired ? "The public URL resolved to a sign-in page." : null,
          JSON.stringify(inspection), runId),
      database.prepare(`UPDATE tracking_sources SET adapter_key = ?, enabled = ?, next_check_at = ?, updated_at = ? WHERE id = ?`)
        .bind(adapterKey, inspection.loginRequired ? 0 : 1, inspection.loginRequired ? null : nextCheckAt, finishedAt, sourceId),
      database.prepare(`UPDATE submissions SET status_last_checked_at = ?, last_successful_check_at = ?, adapter_status = ?,
        website_status_at = CASE WHEN ? THEN ? ELSE website_status_at END,
        last_error = ?, last_error_at = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?`)
        .bind(finishedAt, inspection.loginRequired ? null : finishedAt, inspection.loginRequired ? "AUTH_REQUIRED" : "EXPERIMENTAL",
          statusDateMatchesCurrent ? 1 : 0, statusDateMatchesCurrent ? websiteStatusAt : null,
          inspection.loginRequired ? "The tracking URL requires sign-in." : null, inspection.loginRequired ? finishedAt : null,
          finishedAt, submissionId, owner.id),
      audit(owner.id, "TRACKING_CHECK", "Submission", submissionId),
    ];
    if (autoApplied) {
      const occurredAt = websiteStatusAt ?? finishedAt;
      batch.push(
        database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?, current_status_confidence = ?,
          current_status_since = ?, website_status_at = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?`)
          .bind(inspection.rawStatus, inspection.normalizedStatus, inspection.statusConfidence,
            occurredAt, websiteStatusAt, finishedAt, submissionId, owner.id),
        database.prepare("UPDATE manuscripts SET current_status = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
          .bind(inspection.normalizedStatus, finishedAt, record.manuscript_id, owner.id),
        database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
          VALUES (?, ?, ?, 'STATUS_CHANGED', 'Snapp status updated', ?)`)
          .bind(id("notification"), owner.id, submissionId, `${record.current_raw_status} → ${inspection.rawStatus}`),
      );
    } else if (changeDetected) {
      batch.push(database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
        VALUES (?, ?, ?, 'TRACKING_CHANGE_DETECTED', 'Tracking status needs confirmation', ?)`)
        .bind(id("notification"), owner.id, submissionId,
          `Public tracking detected “${inspection.rawStatus}” (${inspection.normalizedStatus}). Review it before updating the authoritative status.`));
    } else if (inspection.loginRequired) {
      batch.push(database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
        VALUES (?, ?, ?, 'TRACKING_AUTH_REQUIRED', 'Tracking requires attention', 'The tracking URL now requires an authenticated journal session. Manual tracking remains available.')`)
        .bind(id("notification"), owner.id, submissionId));
    }
    await database.batch(batch);
    if (autoApplied && inspection.rawStatus && inspection.normalizedStatus && inspection.statusConfidence) {
      await upsertStatusObservation(database, {
        submissionId,
        rawStatus: inspection.rawStatus,
        normalizedStatus: inspection.normalizedStatus,
        source: "SNAPP",
        confidence: inspection.statusConfidence,
        statusAt: websiteStatusAt,
        detectedAt: finishedAt,
        fallbackOccurredAt: websiteStatusAt ?? finishedAt,
        notes: "Matched an explicit status on the saved single-submission Snapp URL.",
        previousRawStatus: record.current_raw_status,
        previousNormalizedStatus: record.current_normalized_status,
        detectedAutomatically: true,
        dateEvidence: websiteStatusAt === null ? "INFERRED" : "JOURNAL",
      });
    } else if (statusDateMatchesCurrent && inspection.rawStatus && inspection.normalizedStatus && inspection.statusConfidence) {
      await upsertStatusObservation(database, {
        submissionId,
        rawStatus: inspection.rawStatus,
        normalizedStatus: inspection.normalizedStatus,
        source: "SNAPP",
        confidence: inspection.statusConfidence,
        statusAt: websiteStatusAt,
        detectedAt: finishedAt,
        fallbackOccurredAt: websiteStatusAt ?? finishedAt,
        notes: "Journal-supplied date improved the existing current status event.",
        detectedAutomatically: true,
        dateEvidence: "JOURNAL",
      });
    }
    return {
      ok: !inspection.loginRequired, outcome, message, runId,
      platformName: inspection.platform.name,
      detectedRawStatus: inspection.rawStatus,
      detectedNormalizedStatus: inspection.normalizedStatus,
      changeDetected,
    };
  } catch (error) {
    const inspectionError = error instanceof TrackingInspectionError
      ? error
      : new TrackingInspectionError(error instanceof Error ? error.message : "Tracking failed.", "NETWORK_ERROR", true);
    const finishedAt = unix();
    const recentFailures = await database.prepare(`SELECT COUNT(*) AS total FROM (
      SELECT outcome FROM tracking_runs WHERE submission_id = ? AND outcome NOT IN ('RUNNING', 'UNCHANGED', 'SUCCESS_NO_STATUS', 'CHANGE_DETECTED')
      ORDER BY started_at DESC LIMIT 5
    )`).bind(submissionId).first<{ total: number }>();
    const failureCount = Math.max(1, recentFailures?.total ?? 1);
    const retryDelay = Math.min(86_400, 900 * 2 ** Math.min(failureCount - 1, 6));
    const permanent = !inspectionError.retryable;
    const platform = detectPlatform(new URL(trackingUrl));
    const metadata = { requestedUrl: trackingUrl, platform, observedAt: new Date(finishedAt * 1000).toISOString() };
    await database.batch([
      database.prepare(`UPDATE tracking_runs SET finished_at = ?, outcome = 'FAILED', http_status = ?, diagnostic_code = ?,
        error_message = ?, metadata_json = ? WHERE id = ?`)
        .bind(finishedAt, inspectionError.httpStatus ?? null, inspectionError.code, inspectionError.message, JSON.stringify(metadata), runId),
      database.prepare(`UPDATE tracking_sources SET enabled = ?, next_check_at = ?, updated_at = ? WHERE id = ?`)
        .bind(permanent ? 0 : 1, permanent ? null : finishedAt + retryDelay, finishedAt, sourceId),
      database.prepare(`UPDATE submissions SET status_last_checked_at = ?, adapter_status = ?, last_error = ?, last_error_at = ?, updated_at = ?
        WHERE id = ? AND owner_user_id = ?`)
        .bind(finishedAt, inspectionError.code === "AUTH_REQUIRED" ? "AUTH_REQUIRED" : permanent ? "MANUAL_ONLY" : "TEMPORARILY_UNAVAILABLE",
          inspectionError.message, finishedAt, finishedAt, submissionId, owner.id),
      database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
        VALUES (?, ?, ?, 'TRACKING_FAILED', 'Tracking check could not complete', ?)`)
        .bind(id("notification"), owner.id, submissionId, `${inspectionError.message} Manual tracking remains available.`),
      audit(owner.id, "TRACKING_CHECK_FAILED", "Submission", submissionId),
    ]);
    return {
      ok: false, outcome: "FAILED", message: inspectionError.message, runId,
      platformName: platform.name, detectedRawStatus: null, detectedNormalizedStatus: null, changeDetected: false,
    };
  }
}

type EditorialTrackingRecord = {
  manuscript_id: string;
  external_submission_id: string | null;
  current_raw_status: string;
  current_normalized_status: string;
  check_interval_minutes: number | null;
  credential_id: string | null;
};

async function checkSnappAccountTracking(
  owner: Owner,
  submissionId: string,
  record: EditorialTrackingRecord,
  trackingUrl: string,
  sourceId: string,
  runId: string,
): Promise<TrackingCheckResult> {
  const database = db();
  try {
    if (!record.credential_id) throw new TrackingUnavailableError("Select a connected Springer Nature account.", "AUTH_REQUIRED", false);
    const credential = await database.prepare(`SELECT encrypted_payload FROM tracking_credentials
      WHERE id = ? AND owner_user_id = ?`).bind(record.credential_id, owner.id)
      .first<{ encrypted_payload: string }>();
    if (!credential) throw new TrackingUnavailableError("The selected Springer Nature account is unavailable. Reconnect it.", "AUTH_REQUIRED", false);
    const session = await decryptSecret<SnappAccountSession>(credential.encrypted_payload, trackingCredentialKey());
    const inspection = await inspectSnappSubmissionWithAccount(session, trackingUrl);
    const candidate = inspection.candidate;
    const statusChanged = Boolean(candidate && candidate.normalizedStatus !== "UNKNOWN"
      && (candidate.rawStatus !== record.current_raw_status || candidate.normalizedStatus !== record.current_normalized_status));
    const finishedAt = unix();
    const nextCheckAt = record.check_interval_minutes && record.check_interval_minutes > 0
      ? finishedAt + record.check_interval_minutes * 60 : null;
    const encryptedSession = await encryptSecret(inspection.session, trackingCredentialKey());
    const outcome = statusChanged ? "CHANGE_APPLIED" : candidate ? "UNCHANGED" : "SUCCESS_NO_STATUS";
    const metadata = {
      platform: { key: "snapp", name: "Springer Nature SNAPP", confidence: "HIGH" },
      requestedUrl: trackingUrl,
      finalUrl: inspection.finalUrl,
      pageTitle: inspection.pageTitle,
      externalSubmissionId: candidate?.externalSubmissionId ?? record.external_submission_id,
      statusDate: candidate?.statusChangedAt ?? null,
      observedAt: new Date(finishedAt * 1000).toISOString(),
      authenticated: true,
      loginRequired: false,
      historyEvents: candidate?.statusHistory.length ?? 0,
    };
    await database.batch([
      database.prepare(`UPDATE tracking_runs SET finished_at = ?, outcome = ?, detected_raw_status = ?,
        detected_normalized_status = ?, confidence = ?, metadata_json = ? WHERE id = ?`)
        .bind(finishedAt, outcome, candidate?.rawStatus ?? null, candidate?.normalizedStatus ?? null,
          candidate?.confidence ?? null, JSON.stringify(metadata), runId),
      database.prepare("UPDATE tracking_sources SET enabled = 1, next_check_at = ?, updated_at = ? WHERE id = ?")
        .bind(nextCheckAt, finishedAt, sourceId),
      database.prepare(`UPDATE tracking_credentials SET encrypted_payload = ?, expires_at = ?, last_used_at = ?, updated_at = ?
        WHERE id = ? AND owner_user_id = ?`).bind(encryptedSession, unix(new Date(inspection.session.expiresAt)), finishedAt,
          finishedAt, record.credential_id, owner.id),
      audit(owner.id, "SNAPP_ACCOUNT_CHECK", "TrackingRun", runId),
    ]);
    await applySnappAccountInspection(owner, submissionId, record.credential_id, trackingUrl, inspection);
    await database.prepare("UPDATE tracking_sources SET check_interval_minutes = ?, next_check_at = ? WHERE id = ?")
      .bind(record.check_interval_minutes ?? 1440, nextCheckAt, sourceId).run();
    if (statusChanged && candidate) {
      await database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
        VALUES (?, ?, ?, 'STATUS_CHANGED', 'SNAPP status updated', ?)`)
        .bind(id("notification"), owner.id, submissionId, `${record.current_raw_status} → ${candidate.rawStatus}`).run();
    }
    return {
      ok: true,
      outcome,
      message: candidate
        ? statusChanged
          ? "SNAPP account check found a status change and reconciled the journal-dated history."
          : "SNAPP account check completed. Repeated observations were attached to the existing timeline event."
        : "SNAPP sign-in succeeded, but the server-rendered page did not expose status history. Open Show history and use the browser scan to supplement it.",
      runId,
      platformName: "Springer Nature SNAPP",
      detectedRawStatus: candidate?.rawStatus ?? null,
      detectedNormalizedStatus: candidate?.normalizedStatus ?? null,
      changeDetected: statusChanged,
    };
  } catch (error) {
    const failure = error instanceof TrackingUnavailableError
      ? error
      : new TrackingUnavailableError(error instanceof Error ? error.message : "SNAPP account tracking failed.", "TEMPORARY_FAILURE", true);
    const finishedAt = unix();
    const authRequired = failure.code === "AUTH_REQUIRED" || failure.code === "BLOCKED";
    await database.batch([
      database.prepare(`UPDATE tracking_runs SET finished_at = ?, outcome = ?, diagnostic_code = ?, error_message = ?, metadata_json = ? WHERE id = ?`)
        .bind(finishedAt, authRequired ? "AUTH_REQUIRED" : "FAILED", failure.code, failure.message,
          JSON.stringify({ platform: { key: "snapp", name: "Springer Nature SNAPP" }, requestedUrl: trackingUrl,
            observedAt: new Date(finishedAt * 1000).toISOString(), authenticated: false, loginRequired: authRequired }), runId),
      database.prepare("UPDATE tracking_sources SET enabled = ?, next_check_at = ?, updated_at = ? WHERE id = ?")
        .bind(authRequired ? 0 : 1, authRequired ? null : finishedAt + 3600, finishedAt, sourceId),
      database.prepare(`UPDATE submissions SET status_last_checked_at = ?, adapter_status = ?, last_error = ?, last_error_at = ?, updated_at = ?
        WHERE id = ? AND owner_user_id = ?`).bind(finishedAt, authRequired ? "AUTH_REQUIRED" : "TEMPORARILY_UNAVAILABLE",
          failure.message, finishedAt, finishedAt, submissionId, owner.id),
      database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
        VALUES (?, ?, ?, 'TRACKING_AUTH_REQUIRED', 'SNAPP connection needs attention', ?)`)
        .bind(id("notification"), owner.id, submissionId, `${failure.message} Existing history was preserved.`),
      audit(owner.id, "SNAPP_ACCOUNT_CHECK_FAILED", "TrackingRun", runId),
    ]);
    return { ok: false, outcome: authRequired ? "AUTH_REQUIRED" : "FAILED", message: failure.message, runId,
      platformName: "Springer Nature SNAPP", detectedRawStatus: null, detectedNormalizedStatus: null, changeDetected: false };
  }
}

async function checkEditorialManagerTracking(
  owner: Owner,
  submissionId: string,
  record: EditorialTrackingRecord,
  trackingUrl: string,
  sourceId: string,
  runId: string,
): Promise<TrackingCheckResult> {
  const database = db();
  try {
    if (!record.credential_id) throw new TrackingUnavailableError("Select a verified Editorial Manager account.", "AUTH_REQUIRED", false);
    const credential = await database.prepare(`SELECT encrypted_payload FROM tracking_credentials
      WHERE id = ? AND owner_user_id = ?`).bind(record.credential_id, owner.id)
      .first<{ encrypted_payload: string }>();
    if (!credential) throw new TrackingUnavailableError("The selected Editorial Manager account is unavailable. Reconnect it.", "AUTH_REQUIRED", false);
    const session = await decryptSecret<EditorialManagerSession>(credential.encrypted_payload, trackingCredentialKey());
    let inspection: EditorialManagerInspection;
    if (record.external_submission_id) {
      const discovery = await discoverEditorialManagerAccountSubmissions(session);
      const candidate = discovery.submissions.find((submission) => submission.externalSubmissionId.toLowerCase() === record.external_submission_id?.toLowerCase());
      if (candidate) {
        inspection = {
          rawStatus: candidate.rawStatus,
          normalizedStatus: candidate.normalizedStatus,
          confidence: candidate.confidence,
          observedAt: new Date().toISOString(),
          finalUrl: candidate.trackingUrl,
          pageTitle: candidate.folder,
          externalSubmissionId: candidate.externalSubmissionId,
          statusChangedAt: candidate.statusChangedAt,
          matchedSubmissionId: true,
          sessionRefreshed: true,
          session: discovery.session,
        };
      } else {
        inspection = await inspectEditorialManagerSubmission(discovery.session, trackingUrl, record.external_submission_id);
      }
    } else {
      inspection = await inspectEditorialManagerSubmission(session, trackingUrl, record.external_submission_id);
    }
    const statusChanged = Boolean(
      inspection.rawStatus
      && inspection.normalizedStatus
      && inspection.normalizedStatus !== "UNKNOWN"
      && (inspection.rawStatus !== record.current_raw_status || inspection.normalizedStatus !== record.current_normalized_status),
    );
    const autoApplied = shouldAutoApplyEditorialManagerStatus(inspection, record.current_raw_status, record.current_normalized_status);
    const changeDetected = statusChanged;
    const outcome = autoApplied ? "CHANGE_APPLIED" : changeDetected ? "CHANGE_DETECTED" : inspection.rawStatus ? "UNCHANGED" : "SUCCESS_NO_STATUS";
    const finishedAt = unix();
    const nextCheckAt = record.check_interval_minutes && record.check_interval_minutes > 0
      ? finishedAt + record.check_interval_minutes * 60
      : null;
    const encryptedSession = await encryptSecret(inspection.session, trackingCredentialKey());
    const metadata = {
      platform: { key: "editorial-manager", name: "Editorial Manager", confidence: "HIGH" },
      requestedUrl: trackingUrl,
      finalUrl: inspection.finalUrl,
      pageTitle: inspection.pageTitle,
      externalSubmissionId: inspection.externalSubmissionId,
      statusDate: inspection.statusChangedAt,
      matchedSubmissionId: inspection.matchedSubmissionId,
      observedAt: inspection.observedAt,
      authenticated: true,
      loginRequired: false,
    };
    const batch = [
      database.prepare(`UPDATE tracking_runs SET finished_at = ?, outcome = ?, detected_raw_status = ?,
        detected_normalized_status = ?, confidence = ?, metadata_json = ? WHERE id = ?`)
        .bind(finishedAt, outcome, inspection.rawStatus, inspection.normalizedStatus, inspection.confidence, JSON.stringify(metadata), runId),
      database.prepare(`UPDATE tracking_sources SET enabled = 1, next_check_at = ?, updated_at = ? WHERE id = ?`)
        .bind(nextCheckAt, finishedAt, sourceId),
      database.prepare(`UPDATE submissions SET status_last_checked_at = ?, last_successful_check_at = ?, adapter_status = 'ACTIVE',
        website_status_at = CASE WHEN ? IS NOT NULL AND current_normalized_status = ? THEN ? ELSE website_status_at END,
        last_error = NULL, last_error_at = NULL, updated_at = ? WHERE id = ? AND owner_user_id = ?`)
        .bind(finishedAt, finishedAt, publisherDate(inspection.statusChangedAt), inspection.normalizedStatus,
          publisherDate(inspection.statusChangedAt), finishedAt, submissionId, owner.id),
      database.prepare(`UPDATE tracking_credentials SET encrypted_payload = ?, expires_at = ?, last_used_at = ?, updated_at = ?
        WHERE id = ? AND owner_user_id = ?`).bind(encryptedSession, unix(new Date(inspection.session.expiresAt)), finishedAt, finishedAt, record.credential_id, owner.id),
      audit(owner.id, "EDITORIAL_MANAGER_CHECK", "TrackingRun", runId),
    ];
    if (autoApplied) {
      const occurredAt = publisherDate(inspection.statusChangedAt) ?? finishedAt;
      batch.push(
        database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?, current_status_confidence = ?,
          current_status_since = CASE WHEN current_normalized_status <> ? THEN ? ELSE current_status_since END,
          website_status_at = COALESCE(?, website_status_at), updated_at = ?
          WHERE id = ? AND owner_user_id = ?`)
          .bind(inspection.rawStatus, inspection.normalizedStatus, inspection.confidence,
            inspection.normalizedStatus, occurredAt, publisherDate(inspection.statusChangedAt), finishedAt, submissionId, owner.id),
        database.prepare("UPDATE manuscripts SET current_status = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
          .bind(inspection.normalizedStatus, finishedAt, record.manuscript_id, owner.id),
        database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
          VALUES (?, ?, ?, 'STATUS_CHANGED', 'Editorial Manager status updated', ?)`)
          .bind(id("notification"), owner.id, submissionId, `${record.current_raw_status} → ${inspection.rawStatus}`),
      );
    } else if (changeDetected) {
      batch.push(database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
        VALUES (?, ?, ?, 'TRACKING_CHANGE_DETECTED', 'Editorial Manager status needs confirmation', ?)`)
        .bind(id("notification"), owner.id, submissionId, `Editorial Manager detected “${inspection.rawStatus}”, but it could not be matched confidently to the saved submission ID.`));
    }
    await database.batch(batch);
    if (inspection.rawStatus && inspection.normalizedStatus && inspection.confidence && (autoApplied || (publisherDate(inspection.statusChangedAt) !== null && inspection.normalizedStatus === record.current_normalized_status))) {
      const websiteStatusAt = publisherDate(inspection.statusChangedAt);
      await upsertStatusObservation(database, {
        submissionId,
        rawStatus: inspection.rawStatus,
        normalizedStatus: inspection.normalizedStatus,
        source: "EDITORIAL_MANAGER",
        confidence: inspection.confidence,
        statusAt: websiteStatusAt,
        detectedAt: finishedAt,
        fallbackOccurredAt: websiteStatusAt ?? finishedAt,
        notes: autoApplied
          ? "Matched the saved platform ID or stable Author-folder identity in the connected journal account."
          : "Journal-supplied date improved the existing current status event.",
        previousRawStatus: autoApplied ? record.current_raw_status : null,
        previousNormalizedStatus: autoApplied ? record.current_normalized_status : null,
        detectedAutomatically: true,
        dateEvidence: websiteStatusAt === null ? "INFERRED" : "JOURNAL",
      });
    }
    return {
      ok: true,
      outcome,
      message: autoApplied
        ? "Editorial Manager found a status change and added it to the submission history."
        : changeDetected
        ? "Editorial Manager found a possible change, but the saved submission ID could not be matched confidently."
        : inspection.rawStatus
          ? "Editorial Manager account check completed. The normalized status is unchanged."
          : "Editorial Manager account check completed, but this page did not expose a status for the saved submission ID.",
      runId,
      platformName: "Editorial Manager",
      detectedRawStatus: inspection.rawStatus,
      detectedNormalizedStatus: inspection.normalizedStatus,
      changeDetected,
    };
  } catch (error) {
    const failure = error instanceof TrackingUnavailableError
      ? error
      : new TrackingUnavailableError(error instanceof Error ? error.message : "Editorial Manager tracking failed.", "TEMPORARY_FAILURE", true);
    const finishedAt = unix();
    const authRequired = failure.code === "AUTH_REQUIRED" || failure.code === "BLOCKED";
    const metadata = {
      platform: { key: "editorial-manager", name: "Editorial Manager", confidence: "HIGH" },
      requestedUrl: trackingUrl,
      observedAt: new Date(finishedAt * 1000).toISOString(),
      authenticated: false,
      loginRequired: authRequired,
    };
    await database.batch([
      database.prepare(`UPDATE tracking_runs SET finished_at = ?, outcome = ?, diagnostic_code = ?, error_message = ?, metadata_json = ? WHERE id = ?`)
        .bind(finishedAt, authRequired ? "AUTH_REQUIRED" : "FAILED", failure.code, failure.message, JSON.stringify(metadata), runId),
      database.prepare(`UPDATE tracking_sources SET enabled = ?, next_check_at = ?, updated_at = ? WHERE id = ?`)
        .bind(authRequired ? 0 : 1, authRequired ? null : finishedAt + 3600, finishedAt, sourceId),
      database.prepare(`UPDATE submissions SET status_last_checked_at = ?, adapter_status = ?, last_error = ?, last_error_at = ?, updated_at = ?
        WHERE id = ? AND owner_user_id = ?`).bind(finishedAt, authRequired ? "AUTH_REQUIRED" : "TEMPORARILY_UNAVAILABLE", failure.message, finishedAt, finishedAt, submissionId, owner.id),
      database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
        VALUES (?, ?, ?, 'TRACKING_AUTH_REQUIRED', 'Editorial Manager connection needs attention', ?)`)
        .bind(id("notification"), owner.id, submissionId, `${failure.message} Existing submission history was preserved.`),
      audit(owner.id, "EDITORIAL_MANAGER_CHECK_FAILED", "TrackingRun", runId),
    ]);
    return {
      ok: false,
      outcome: authRequired ? "AUTH_REQUIRED" : "FAILED",
      message: failure.message,
      runId,
      platformName: "Editorial Manager",
      detectedRawStatus: null,
      detectedNormalizedStatus: null,
      changeDetected: false,
    };
  }
}

async function checkScholarOneTracking(
  owner: Owner,
  submissionId: string,
  record: EditorialTrackingRecord,
  trackingUrl: string,
  sourceId: string,
  runId: string,
): Promise<TrackingCheckResult> {
  const database = db();
  try {
    if (!record.credential_id) throw new TrackingUnavailableError("Select a verified ScholarOne account.", "AUTH_REQUIRED", false);
    const credential = await database.prepare("SELECT encrypted_payload FROM tracking_credentials WHERE id = ? AND owner_user_id = ?")
      .bind(record.credential_id, owner.id).first<{ encrypted_payload: string }>();
    if (!credential) throw new TrackingUnavailableError("The selected ScholarOne account is unavailable. Reconnect it.", "AUTH_REQUIRED", false);
    const session = await decryptSecret<ScholarOneSession>(credential.encrypted_payload, trackingCredentialKey());
    const discovery = await discoverScholarOneAccountSubmissions(session);
    const candidate = record.external_submission_id
      ? discovery.submissions.find((submission) => submission.externalSubmissionId.toLowerCase() === record.external_submission_id?.toLowerCase())
      : undefined;
    const statusChanged = Boolean(candidate && candidate.normalizedStatus !== "UNKNOWN"
      && (candidate.rawStatus !== record.current_raw_status || candidate.normalizedStatus !== record.current_normalized_status));
    const autoApplied = Boolean(candidate && statusChanged && candidate.confidence === "HIGH");
    const outcome = autoApplied ? "CHANGE_APPLIED" : statusChanged ? "CHANGE_DETECTED" : candidate ? "UNCHANGED" : "SUCCESS_NO_STATUS";
    const finishedAt = unix();
    const nextCheckAt = record.check_interval_minutes && record.check_interval_minutes > 0 ? finishedAt + record.check_interval_minutes * 60 : null;
    const encryptedSession = await encryptSecret(discovery.session, trackingCredentialKey());
    const metadata = {
      platform: { key: "scholarone", name: "ScholarOne Manuscripts", confidence: "HIGH" },
      requestedUrl: trackingUrl,
      finalUrl: candidate?.trackingUrl ?? trackingUrl,
      pageTitle: candidate?.folder ?? "Submitted Manuscripts",
      externalSubmissionId: candidate?.externalSubmissionId ?? null,
      statusDate: candidate?.statusChangedAt ?? null,
      matchedSubmissionId: Boolean(candidate),
      observedAt: new Date(finishedAt * 1000).toISOString(),
      authenticated: true,
      loginRequired: false,
    };
    const websiteStatusAt = publisherDate(candidate?.statusChangedAt ?? null);
    const batch = [
      database.prepare(`UPDATE tracking_runs SET finished_at = ?, outcome = ?, detected_raw_status = ?, detected_normalized_status = ?,
        confidence = ?, metadata_json = ? WHERE id = ?`)
        .bind(finishedAt, outcome, candidate?.rawStatus ?? null, candidate?.normalizedStatus ?? null, candidate?.confidence ?? null, JSON.stringify(metadata), runId),
      database.prepare("UPDATE tracking_sources SET enabled = 1, next_check_at = ?, updated_at = ? WHERE id = ?")
        .bind(nextCheckAt, finishedAt, sourceId),
      database.prepare(`UPDATE submissions SET status_last_checked_at = ?, last_successful_check_at = ?, adapter_status = 'ACTIVE',
        website_status_at = CASE WHEN ? IS NOT NULL AND current_normalized_status = ? THEN ? ELSE website_status_at END,
        last_error = NULL, last_error_at = NULL, updated_at = ? WHERE id = ? AND owner_user_id = ?`)
        .bind(finishedAt, finishedAt, websiteStatusAt, candidate?.normalizedStatus ?? null, websiteStatusAt, finishedAt, submissionId, owner.id),
      database.prepare(`UPDATE tracking_credentials SET encrypted_payload = ?, expires_at = ?, last_used_at = ?, updated_at = ?
        WHERE id = ? AND owner_user_id = ?`)
        .bind(encryptedSession, unix(new Date(discovery.session.expiresAt)), finishedAt, finishedAt, record.credential_id, owner.id),
      audit(owner.id, "SCHOLARONE_CHECK", "TrackingRun", runId),
    ];
    if (autoApplied && candidate) {
      const occurredAt = websiteStatusAt ?? finishedAt;
      batch.push(
        database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?, current_status_confidence = ?,
          current_status_since = CASE WHEN current_normalized_status <> ? THEN ? ELSE current_status_since END,
          website_status_at = COALESCE(?, website_status_at), updated_at = ? WHERE id = ? AND owner_user_id = ?`)
          .bind(candidate.rawStatus, candidate.normalizedStatus, candidate.confidence, candidate.normalizedStatus, occurredAt,
            websiteStatusAt, finishedAt, submissionId, owner.id),
        database.prepare("UPDATE manuscripts SET current_status = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?")
          .bind(candidate.normalizedStatus, finishedAt, record.manuscript_id, owner.id),
        database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
          VALUES (?, ?, ?, 'STATUS_CHANGED', 'ScholarOne status updated', ?)`)
          .bind(id("notification"), owner.id, submissionId, `${record.current_raw_status} → ${candidate.rawStatus}`),
      );
    }
    await database.batch(batch);
    if (candidate && (autoApplied || (websiteStatusAt !== null && candidate.normalizedStatus === record.current_normalized_status))) {
      await upsertStatusObservation(database, {
        submissionId,
        rawStatus: candidate.rawStatus,
        normalizedStatus: candidate.normalizedStatus,
        source: "SCHOLARONE",
        confidence: candidate.confidence,
        statusAt: websiteStatusAt,
        detectedAt: finishedAt,
        fallbackOccurredAt: websiteStatusAt ?? finishedAt,
        notes: autoApplied
          ? "Matched the saved manuscript ID in the connected ScholarOne Author dashboard."
          : "Journal-supplied date improved the existing current status event.",
        previousRawStatus: autoApplied ? record.current_raw_status : null,
        previousNormalizedStatus: autoApplied ? record.current_normalized_status : null,
        detectedAutomatically: true,
        dateEvidence: websiteStatusAt === null ? "INFERRED" : "JOURNAL",
      });
    }
    return {
      ok: true,
      outcome,
      message: autoApplied
        ? "ScholarOne found a status change and added it to the submission history."
        : candidate
          ? "ScholarOne Author dashboard checked; the saved submission status is unchanged."
          : "ScholarOne Author dashboard checked, but the saved submission ID was not found in the scanned Author folders.",
      runId,
      platformName: "ScholarOne Manuscripts",
      detectedRawStatus: candidate?.rawStatus ?? null,
      detectedNormalizedStatus: candidate?.normalizedStatus ?? null,
      changeDetected: statusChanged,
    };
  } catch (error) {
    const failure = error instanceof TrackingUnavailableError
      ? error
      : new TrackingUnavailableError(error instanceof Error ? error.message : "ScholarOne tracking failed.", "TEMPORARY_FAILURE", true);
    const finishedAt = unix();
    const authRequired = failure.code === "AUTH_REQUIRED" || failure.code === "BLOCKED";
    const metadata = {
      platform: { key: "scholarone", name: "ScholarOne Manuscripts", confidence: "HIGH" },
      requestedUrl: trackingUrl,
      observedAt: new Date(finishedAt * 1000).toISOString(),
      authenticated: false,
      loginRequired: authRequired,
    };
    await database.batch([
      database.prepare(`UPDATE tracking_runs SET finished_at = ?, outcome = ?, diagnostic_code = ?, error_message = ?, metadata_json = ? WHERE id = ?`)
        .bind(finishedAt, authRequired ? "AUTH_REQUIRED" : "FAILED", failure.code, failure.message, JSON.stringify(metadata), runId),
      database.prepare("UPDATE tracking_sources SET enabled = ?, next_check_at = ?, updated_at = ? WHERE id = ?")
        .bind(authRequired ? 0 : 1, authRequired ? null : finishedAt + 3600, finishedAt, sourceId),
      database.prepare(`UPDATE submissions SET status_last_checked_at = ?, adapter_status = ?, last_error = ?, last_error_at = ?, updated_at = ?
        WHERE id = ? AND owner_user_id = ?`)
        .bind(finishedAt, authRequired ? "AUTH_REQUIRED" : "TEMPORARILY_UNAVAILABLE", failure.message, finishedAt, finishedAt, submissionId, owner.id),
      database.prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
        VALUES (?, ?, ?, 'TRACKING_AUTH_REQUIRED', 'ScholarOne connection needs attention', ?)`)
        .bind(id("notification"), owner.id, submissionId, `${failure.message} Existing submission history was preserved.`),
      audit(owner.id, "SCHOLARONE_CHECK_FAILED", "TrackingRun", runId),
    ]);
    return { ok: false, outcome: authRequired ? "AUTH_REQUIRED" : "FAILED", message: failure.message, runId,
      platformName: "ScholarOne Manuscripts", detectedRawStatus: null, detectedNormalizedStatus: null, changeDetected: false };
  }
}

function trackingMessage(outcome: string, inspection: PublicTrackingInspection): string {
  if (outcome === "CHANGE_APPLIED") return "Snapp reported a status change and it was added to the submission history.";
  if (outcome === "CHANGE_DETECTED") return "A possible status change was detected and needs your confirmation.";
  if (outcome === "UNCHANGED") return "The public status matches the current record.";
  if (outcome === "AUTH_REQUIRED") return "The URL resolves to a sign-in page, so automatic public tracking was paused.";
  return `The public page is reachable, but it does not expose an explicit manuscript status. ${inspection.platform.name} was detected.`;
}

type EditSubmissionInput = {
  submissionId: string;
  manuscriptId?: string;
  manuscriptTitle?: string;
  journalId?: string;
  externalId?: string;
  submittedAt?: string;
  trackingUrl?: string;
  rawStatus?: string;
  normalizedStatus?: NormalizedStatus;
  statusDate?: string;
  decisionType?: string;
  deadlineDate?: string;
  makeCurrent?: boolean;
};

async function setManualFieldOverride(
  database: D1Database,
  ownerUserId: string,
  entityType: "SUBMISSION" | "MANUSCRIPT" | "STATUS_EVENT",
  entityId: string,
  fieldName: string,
  manualValue: string | number | null,
  automaticValue: string | number | null,
): Promise<void> {
  await database.prepare(`INSERT INTO manual_field_overrides
      (id, owner_user_id, entity_type, entity_id, field_name, manual_value, automatic_value)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(owner_user_id, entity_type, entity_id, field_name) DO UPDATE SET
      manual_value = excluded.manual_value, updated_at = unixepoch()`)
    .bind(id("override"), ownerUserId, entityType, entityId, fieldName,
      manualValue === null ? null : String(manualValue), automaticValue === null ? null : String(automaticValue)).run();
}

export function parseStrictCalendarDate(value: string | undefined, timeOfDay: "noon" | "end" = "noon"): number | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const suffix = timeOfDay === "end" ? "T23:59:59.000Z" : "T12:00:00.000Z";
  const parsed = new Date(`${trimmed}${suffix}`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) return null;
  return unix(parsed);
}

function inputDate(value: string | undefined): number | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  const parsed = parseStrictCalendarDate(trimmed, "noon");
  if (parsed === null) throw new Error(`Invalid calendar date: ${trimmed}`);
  return parsed;
}

function sameUtcDate(left: number | null, right: number | null): boolean {
  if (left === null || right === null) return left === right;
  return new Date(left * 1000).toISOString().slice(0, 10) === new Date(right * 1000).toISOString().slice(0, 10);
}

export async function editSubmission(owner: Owner, input: EditSubmissionInput) {
  const database = db();
  const record = await database.prepare(`SELECT s.*, m.title AS manuscript_title, j.submission_url AS journal_submission_url,
      m.current_submission_id AS manuscript_current_submission_id,
      m.current_submission_manually_selected AS manuscript_current_submission_manually_selected,
      (SELECT due_at FROM deadlines d WHERE d.submission_id = s.id AND d.status = 'OPEN' ORDER BY d.due_at LIMIT 1) AS current_deadline_at,
      p.key AS platform_key FROM submissions s JOIN manuscripts m ON m.id = s.manuscript_id
      JOIN journals j ON j.id = s.journal_id LEFT JOIN submission_platforms p ON p.id = s.submission_platform_id
      WHERE s.id = ? AND s.owner_user_id = ?`).bind(input.submissionId, owner.id).first<D1Row>();
  if (!record) throw new Error("Submission not found.");
  const previousRaw = String(record.current_raw_status);
  const previousNormalized = String(record.current_normalized_status);
  const originalManuscriptId = String(record.manuscript_id);
  let manuscriptId = originalManuscriptId;
  if (input.manuscriptId?.trim() && input.manuscriptId !== manuscriptId) {
    await assertOwned("manuscripts", input.manuscriptId, owner.id);
    await database.prepare("UPDATE submissions SET manuscript_id = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?")
      .bind(input.manuscriptId, input.submissionId, owner.id).run();
    manuscriptId = input.manuscriptId;
  }
  if (input.manuscriptTitle?.trim() && input.manuscriptTitle.trim() !== String(record.manuscript_title)) {
    await setManualFieldOverride(database, owner.id, "MANUSCRIPT", manuscriptId, "title", input.manuscriptTitle.trim(), String(record.manuscript_title));
    await database.prepare("UPDATE manuscripts SET title = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?")
      .bind(input.manuscriptTitle.trim(), manuscriptId, owner.id).run();
  }
  if (input.journalId?.trim() && input.journalId !== String(record.journal_id)) {
    await assertOwned("journals", input.journalId, owner.id);
    await setManualFieldOverride(database, owner.id, "SUBMISSION", input.submissionId, "journalId", input.journalId, String(record.journal_id));
    await database.prepare("UPDATE submissions SET journal_id = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?")
      .bind(input.journalId, input.submissionId, owner.id).run();
    const platformKey = nullableString(record.platform_key);
    const sourceUrl = input.trackingUrl?.trim() || nullableString(record.tracking_url) || nullableString(record.journal_submission_url);
    if (platformKey && sourceUrl) {
      const siteKey = submissionSiteKey(platformKey, sourceUrl, sourceUrl, input.journalId);
      await database.prepare(`INSERT INTO journal_site_mappings
          (id, owner_user_id, platform_key, site_key, journal_id, source, manually_confirmed)
        VALUES (?, ?, ?, ?, ?, 'MANUAL', 1)
        ON CONFLICT(owner_user_id, platform_key, site_key) DO UPDATE SET journal_id = excluded.journal_id,
          source = 'MANUAL', manually_confirmed = 1, updated_at = unixepoch()`)
        .bind(id("site_mapping"), owner.id, platformKey, siteKey.split("/").pop() ?? siteKey, input.journalId).run();
    }
  }
  const fieldUpdates: Array<{ field: string; column: string; value: string | number; automatic: unknown }> = [];
  if (input.externalId?.trim() && input.externalId.trim() !== nullableString(record.external_submission_id)) {
    fieldUpdates.push({ field: "externalSubmissionId", column: "external_submission_id", value: input.externalId.trim(), automatic: record.external_submission_id });
  }
  const submittedAt = inputDate(input.submittedAt);
  if (submittedAt !== null && !sameUtcDate(submittedAt, nullableNumber(record.submitted_at))) {
    fieldUpdates.push({ field: "submittedAt", column: "submitted_at", value: submittedAt, automatic: record.submitted_at });
  }
  if (input.trackingUrl?.trim() && input.trackingUrl.trim() !== nullableString(record.tracking_url)) {
    fieldUpdates.push({ field: "trackingUrl", column: "tracking_url", value: input.trackingUrl.trim(), automatic: record.tracking_url });
  }
  if (input.rawStatus?.trim() && input.rawStatus.trim() !== previousRaw) {
    fieldUpdates.push({ field: "rawStatus", column: "current_raw_status", value: input.rawStatus.trim(), automatic: record.current_raw_status });
  }
  if (input.normalizedStatus && input.normalizedStatus !== previousNormalized) {
    fieldUpdates.push({ field: "normalizedStatus", column: "current_normalized_status", value: input.normalizedStatus, automatic: record.current_normalized_status });
  }
  const statusDate = inputDate(input.statusDate);
  const effectiveExistingStatusDate = nullableNumber(record.website_status_at)
    ?? nullableNumber(record.submitted_at) ?? nullableNumber(record.current_status_since);
  const statusDateChanged = statusDate !== null && !sameUtcDate(statusDate, effectiveExistingStatusDate);
  if (statusDateChanged) fieldUpdates.push({ field: "statusDate", column: "website_status_at", value: statusDate!, automatic: record.website_status_at });
  if (input.decisionType?.trim() && input.decisionType.trim() !== nullableString(record.decision_type)) {
    fieldUpdates.push({ field: "decisionType", column: "decision_type", value: input.decisionType.trim(), automatic: record.decision_type });
  }
  for (const update of fieldUpdates) {
    await setManualFieldOverride(database, owner.id, "SUBMISSION", input.submissionId, update.field, update.value, nullableString(update.automatic));
    await database.prepare(`UPDATE submissions SET ${update.column} = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
      .bind(update.value, input.submissionId, owner.id).run();
  }
  const nextRaw = input.rawStatus?.trim() || previousRaw;
  const nextNormalized = input.normalizedStatus ?? previousNormalized as NormalizedStatus;
  if (nextRaw !== previousRaw || nextNormalized !== previousNormalized || statusDateChanged) {
    const eventAt = statusDate ?? submittedAt ?? nullableNumber(record.website_status_at) ?? nullableNumber(record.submitted_at) ?? unix();
    await database.prepare(`INSERT INTO status_events (id, submission_id, occurred_at, status_at, status_date_source, detected_at, last_detected_at,
        raw_status, normalized_status, source, confidence, notes, previous_raw_status, previous_normalized_status,
        detected_automatically, confirmed_by_user_at, created_by_user_id, manually_edited)
      VALUES (?, ?, ?, ?, 'MANUAL', unixepoch(), unixepoch(), ?, ?, 'MANUAL_CORRECTION', 'MANUAL', 'Researcher-corrected submission record.',
        ?, ?, 0, unixepoch(), ?, 1)`)
      .bind(id("status"), input.submissionId, eventAt, eventAt, nextRaw, nextNormalized, previousRaw, previousNormalized, owner.id).run();
    await database.prepare(`UPDATE submissions SET current_status_confidence = 'MANUAL', current_status_since = ?,
      status_last_checked_at = unixepoch(), last_successful_check_at = unixepoch(), updated_at = unixepoch()
      WHERE id = ? AND owner_user_id = ?`).bind(eventAt, input.submissionId, owner.id).run();
  }
  if (input.deadlineDate?.trim()) {
    const dueAt = unix(new Date(`${input.deadlineDate.trim()}T23:59:59.000Z`));
    if (!sameUtcDate(dueAt, nullableNumber(record.current_deadline_at))) {
      const deadline = await database.prepare("SELECT id FROM deadlines WHERE submission_id = ? AND status = 'OPEN' ORDER BY due_at LIMIT 1")
        .bind(input.submissionId).first<{ id: string }>();
      if (deadline) await database.prepare("UPDATE deadlines SET due_at = ?, source = 'MANUAL', confidence = 'MANUAL', updated_at = unixepoch() WHERE id = ?")
        .bind(dueAt, deadline.id).run();
      else await database.prepare(`INSERT INTO deadlines (id, submission_id, due_at, source, confidence, status)
        VALUES (?, ?, ?, 'MANUAL', 'MANUAL', 'OPEN')`).bind(id("deadline"), input.submissionId, dueAt).run();
    }
  }
  if (input.makeCurrent) {
    await database.prepare(`UPDATE manuscripts SET current_submission_id = ?, current_submission_manually_selected = 1,
      current_status = (SELECT current_normalized_status FROM submissions WHERE id = ?), updated_at = unixepoch()
      WHERE id = ? AND owner_user_id = ?`).bind(input.submissionId, input.submissionId, manuscriptId, owner.id).run();
  } else if (Boolean(record.manuscript_current_submission_manually_selected)
      && nullableString(record.manuscript_current_submission_id) === input.submissionId) {
    await database.prepare(`UPDATE manuscripts SET current_submission_id = NULL,
      current_submission_manually_selected = 0, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
      .bind(originalManuscriptId, owner.id).run();
    await refreshPaperProjections(database, owner.id);
  } else {
    await refreshPaperProjections(database, owner.id);
  }
  await audit(owner.id, "MANUAL_CORRECTION", "Submission", input.submissionId).run();
  return { message: "The existing submission was updated. Manual corrections will remain in place during future refreshes." };
}

export async function setCurrentSubmission(owner: Owner, submissionId: string) {
  const record = await db().prepare("SELECT manuscript_id FROM submissions WHERE id = ? AND owner_user_id = ?")
    .bind(submissionId, owner.id).first<{ manuscript_id: string }>();
  if (!record) throw new Error("Submission not found.");
  await db().prepare(`UPDATE manuscripts SET current_submission_id = ?, current_submission_manually_selected = 1,
    current_status = (SELECT current_normalized_status FROM submissions WHERE id = ?), updated_at = unixepoch()
    WHERE id = ? AND owner_user_id = ?`).bind(submissionId, submissionId, record.manuscript_id, owner.id).run();
  return { message: "This journal submission now determines the paper's current state." };
}

export async function resetSubmissionField(owner: Owner, submissionId: string, fieldName: string) {
  const record = await db().prepare("SELECT manuscript_id FROM submissions WHERE id = ? AND owner_user_id = ?")
    .bind(submissionId, owner.id).first<{ manuscript_id: string }>();
  if (!record) throw new Error("Submission not found.");
  const titleField = fieldName === "title";
  const entityType = titleField ? "MANUSCRIPT" : "SUBMISSION";
  const entityId = titleField ? record.manuscript_id : submissionId;
  const allowed = ({
    title: ["manuscripts", "title", "TEXT"],
    externalSubmissionId: ["submissions", "external_submission_id", "TEXT"],
    submittedAt: ["submissions", "submitted_at", "INTEGER"],
    journalId: ["submissions", "journal_id", "TEXT"],
    trackingUrl: ["submissions", "tracking_url", "TEXT"],
    rawStatus: ["submissions", "current_raw_status", "TEXT"],
    normalizedStatus: ["submissions", "current_normalized_status", "TEXT"],
    statusDate: ["submissions", "website_status_at", "INTEGER"],
    decisionType: ["submissions", "decision_type", "TEXT"],
  } as const)[fieldName];
  if (!allowed) throw new Error("That field cannot be reset.");
  const override = await db().prepare(`SELECT automatic_value FROM manual_field_overrides
    WHERE owner_user_id = ? AND entity_type = ? AND entity_id = ? AND field_name = ?`)
    .bind(owner.id, entityType, entityId, fieldName).first<{ automatic_value: string | null }>();
  if (!override) return { message: "This field is already using the imported value." };
  await db().batch([
    db().prepare(`DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = ? AND entity_id = ? AND field_name = ?`)
      .bind(owner.id, entityType, entityId, fieldName),
    db().prepare(`UPDATE ${allowed[0]} SET ${allowed[1]} = CAST(? AS ${allowed[2]}), updated_at = unixepoch() WHERE id = ?`)
      .bind(override.automatic_value, entityId),
  ]);
  await refreshPaperProjections(db(), owner.id);
  return { message: "The latest automatically imported value has been restored." };
}

export async function editStatusEvent(owner: Owner, input: { eventId: string; rawStatus?: string; normalizedStatus?: NormalizedStatus; statusDate?: string; notes?: string }) {
  const database = db();
  const event = await database.prepare(`SELECT e.*, s.owner_user_id, s.manuscript_id, s.submitted_at FROM status_events e
    JOIN submissions s ON s.id = e.submission_id WHERE e.id = ? AND s.owner_user_id = ?`)
    .bind(input.eventId, owner.id).first<D1Row>();
  if (!event) throw new Error("Timeline event not found.");
  const rawStatus = input.rawStatus?.trim() && input.rawStatus.trim() !== String(event.raw_status) ? input.rawStatus.trim() : null;
  const normalizedStatus = input.normalizedStatus && input.normalizedStatus !== String(event.normalized_status) ? input.normalizedStatus : null;
  const statusDate = inputDate(input.statusDate);
  const effectiveExistingStatusDate = nullableNumber(event.status_at)
    ?? nullableNumber(event.submitted_at) ?? nullableNumber(event.occurred_at);
  const statusDateChanged = statusDate !== null && !sameUtcDate(statusDate, effectiveExistingStatusDate);
  if (rawStatus) {
    await setManualFieldOverride(database, owner.id, "STATUS_EVENT", input.eventId, "rawStatus", rawStatus, nullableString(event.raw_status));
    await database.prepare("UPDATE status_events SET raw_status = ?, manually_edited = 1 WHERE id = ?").bind(rawStatus, input.eventId).run();
  }
  if (normalizedStatus) {
    await setManualFieldOverride(database, owner.id, "STATUS_EVENT", input.eventId, "normalizedStatus", normalizedStatus, nullableString(event.normalized_status));
    await database.prepare("UPDATE status_events SET normalized_status = ?, manually_edited = 1 WHERE id = ?").bind(normalizedStatus, input.eventId).run();
  }
  if (statusDateChanged) {
    await setManualFieldOverride(database, owner.id, "STATUS_EVENT", input.eventId, "statusDate", statusDate, nullableString(event.status_at));
    await database.prepare("UPDATE status_events SET status_at = ?, occurred_at = ?, manually_edited = 1 WHERE id = ?")
      .bind(statusDate, statusDate, input.eventId).run();
  }
  if (input.notes?.trim()) await database.prepare("UPDATE status_events SET notes = ? WHERE id = ?").bind(input.notes.trim(), input.eventId).run();
  const latest = await database.prepare(`SELECT id FROM status_events WHERE submission_id = ?
    ORDER BY COALESCE(status_at, occurred_at) DESC, detected_at DESC LIMIT 1`).bind(String(event.submission_id)).first<{ id: string }>();
  if (latest?.id === input.eventId && (rawStatus || normalizedStatus || statusDateChanged)) {
    const submission = await database.prepare("SELECT current_raw_status, current_normalized_status, website_status_at FROM submissions WHERE id = ?")
      .bind(String(event.submission_id)).first<{ current_raw_status: string; current_normalized_status: string; website_status_at: number | null }>();
    const nextRaw = rawStatus || String(event.raw_status);
    const nextNormalized = normalizedStatus ?? String(event.normalized_status) as NormalizedStatus;
    if (rawStatus) await setManualFieldOverride(database, owner.id, "SUBMISSION", String(event.submission_id), "rawStatus", nextRaw, submission?.current_raw_status ?? null);
    if (normalizedStatus) await setManualFieldOverride(database, owner.id, "SUBMISSION", String(event.submission_id), "normalizedStatus", nextNormalized, submission?.current_normalized_status ?? null);
    if (statusDateChanged) await setManualFieldOverride(database, owner.id, "SUBMISSION", String(event.submission_id), "statusDate", statusDate, submission?.website_status_at ?? null);
    await database.prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?,
      current_status_confidence = 'MANUAL', current_status_since = COALESCE(?, current_status_since),
      website_status_at = COALESCE(?, website_status_at), updated_at = unixepoch() WHERE id = ?`)
      .bind(nextRaw, nextNormalized, statusDateChanged ? statusDate : null, statusDateChanged ? statusDate : null, String(event.submission_id)).run();
    await refreshPaperProjections(database, owner.id);
  }
  return { message: "Timeline event corrected. Its imported values remain available for reset." };
}

export async function resetStatusEventField(owner: Owner, eventId: string, fieldName: string) {
  const database = db();
  const event = await database.prepare(`SELECT e.id, e.submission_id FROM status_events e
    JOIN submissions s ON s.id = e.submission_id WHERE e.id = ? AND s.owner_user_id = ?`)
    .bind(eventId, owner.id).first<{ id: string; submission_id: string }>();
  if (!event) throw new Error("Timeline event not found.");
  const allowed = ({
    rawStatus: ["raw_status", "TEXT"],
    normalizedStatus: ["normalized_status", "TEXT"],
    statusDate: ["status_at", "INTEGER"],
  } as const)[fieldName];
  if (!allowed) throw new Error("That timeline field cannot be reset.");
  const override = await database.prepare(`SELECT automatic_value FROM manual_field_overrides
    WHERE owner_user_id = ? AND entity_type = 'STATUS_EVENT' AND entity_id = ? AND field_name = ?`)
    .bind(owner.id, eventId, fieldName).first<{ automatic_value: string | null }>();
  if (!override) return { message: "This timeline field is already using the imported value." };
  await database.prepare(`DELETE FROM manual_field_overrides
    WHERE owner_user_id = ? AND entity_type = 'STATUS_EVENT' AND entity_id = ? AND field_name = ?`)
    .bind(owner.id, eventId, fieldName).run();
  if (fieldName === "statusDate") {
    await database.prepare(`UPDATE status_events SET status_at = CAST(? AS INTEGER),
      occurred_at = COALESCE(CAST(? AS INTEGER), occurred_at) WHERE id = ?`)
      .bind(override.automatic_value, override.automatic_value, eventId).run();
  } else {
    await database.prepare(`UPDATE status_events SET ${allowed[0]} = CAST(? AS ${allowed[1]}) WHERE id = ?`)
      .bind(override.automatic_value, eventId).run();
  }
  await database.prepare(`UPDATE status_events SET manually_edited = CASE WHEN EXISTS (
      SELECT 1 FROM manual_field_overrides o WHERE o.entity_type = 'STATUS_EVENT' AND o.entity_id = status_events.id
    ) THEN 1 ELSE 0 END WHERE id = ?`).bind(eventId).run();
  const latest = await database.prepare(`SELECT id FROM status_events WHERE submission_id = ?
    ORDER BY COALESCE(status_at, occurred_at) DESC, detected_at DESC LIMIT 1`)
    .bind(event.submission_id).first<{ id: string }>();
  if (latest?.id === eventId) {
    await resetSubmissionField(owner, event.submission_id, fieldName);
  }
  await refreshPaperProjections(database, owner.id);
  return { message: "The latest automatically imported timeline value has been restored." };
}

export async function updateStatus(owner: Owner, input: { submissionId: string; rawStatus: string; normalizedStatus: NormalizedStatus; statusDate?: string; notes?: string }) {
  const current = await db().prepare(`SELECT id, manuscript_id, current_raw_status, current_normalized_status, website_status_at, submitted_at
    FROM submissions WHERE id = ? AND owner_user_id = ?`).bind(input.submissionId, owner.id)
    .first<{ id: string; manuscript_id: string; current_raw_status: string; current_normalized_status: string; website_status_at: number | null; submitted_at: number | null }>();
  if (!current) throw new Error("Submission not found.");
  const now = unix();
  const explicitStatusAt = inputDate(input.statusDate);
  const statusAt = explicitStatusAt ?? current.website_status_at ?? current.submitted_at ?? now;
  await setManualFieldOverride(db(), owner.id, "SUBMISSION", input.submissionId, "rawStatus", input.rawStatus, current.current_raw_status);
  await setManualFieldOverride(db(), owner.id, "SUBMISSION", input.submissionId, "normalizedStatus", input.normalizedStatus, current.current_normalized_status);
  if (input.statusDate) await setManualFieldOverride(db(), owner.id, "SUBMISSION", input.submissionId, "statusDate", statusAt, null);
  await db().batch([
    db().prepare(`INSERT INTO status_events (id, submission_id, occurred_at, status_at, status_date_source, detected_at, last_detected_at, raw_status, normalized_status, source, confidence, notes,
      previous_raw_status, previous_normalized_status, detected_automatically, confirmed_by_user_at, created_by_user_id)
      VALUES (?, ?, ?, ?, 'MANUAL', ?, ?, ?, ?, 'MANUAL', 'MANUAL', ?, ?, ?, 0, ?, ?)`).bind(
      id("status"), input.submissionId, statusAt, statusAt, now, now, input.rawStatus, input.normalizedStatus, input.notes ?? null,
      current.current_raw_status, current.current_normalized_status, now, owner.id,
    ),
    db().prepare(`UPDATE submissions SET current_raw_status = ?, current_normalized_status = ?, current_status_confidence = 'MANUAL',
      current_status_since = ?, website_status_at = COALESCE(?, website_status_at), status_last_checked_at = ?, last_successful_check_at = ?, updated_at = ?
      WHERE id = ? AND owner_user_id = ?`).bind(input.rawStatus, input.normalizedStatus, statusAt, explicitStatusAt, now, now, now, input.submissionId, owner.id),
    db().prepare(`UPDATE manuscripts SET current_status = ?, current_submission_id = ?,
      updated_at = ? WHERE id = ? AND owner_user_id = ?`).bind(input.normalizedStatus, input.submissionId, now, current.manuscript_id, owner.id),
    db().prepare(`INSERT INTO notifications (id, owner_user_id, submission_id, type, title, body)
      VALUES (?, ?, ?, 'STATUS_CHANGED', 'Submission status changed', ?)`).bind(
      id("notification"), owner.id, input.submissionId,
      `${current.current_raw_status} → ${input.rawStatus}`,
    ),
    audit(owner.id, "STATUS_CHANGE", "Submission", input.submissionId),
  ]);
}

export async function createDeadline(owner: Owner, input: { submissionId: string; dueDate: string; revisionType?: string; notes?: string }) {
  await assertOwned("submissions", input.submissionId, owner.id);
  const dueAt = parseStrictCalendarDate(input.dueDate, "end");
  if (dueAt === null) throw new Error(`Invalid deadline date: ${input.dueDate}`);
  const deadlineId = id("deadline");
  await db().batch([
    db().prepare(`INSERT INTO deadlines (id, submission_id, revision_type, due_at, source, confidence, status, notes)
      VALUES (?, ?, ?, ?, 'MANUAL', 'MANUAL', 'OPEN', ?)`).bind(deadlineId, input.submissionId, input.revisionType ?? null, dueAt, input.notes ?? null),
    audit(owner.id, "CREATE", "Deadline", deadlineId),
  ]);
  return deadlineId;
}

export async function addCorrespondence(owner: Owner, input: { submissionId: string; type: string; subject?: string; sender?: string; body: string }) {
  await assertOwned("submissions", input.submissionId, owner.id);
  const messageId = id("message");
  await db().batch([
    db().prepare(`INSERT INTO editorial_messages (id, submission_id, type, subject, sender, received_at, original_content)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(messageId, input.submissionId, input.type, input.subject ?? null, input.sender ?? null, unix(), input.body),
    audit(owner.id, "CREATE", "EditorialMessage", messageId),
  ]);
  return messageId;
}

export async function recordFollowUp(owner: Owner, input: FollowUpInput) {
  return saveSubmissionFollowUp(db(), owner.id, input);
}

export async function markNotificationsRead(owner: Owner, notificationId?: string) {
  const database = db();
  if (notificationId) {
    await database.prepare("UPDATE notifications SET read_at = unixepoch() WHERE id = ? AND owner_user_id = ?")
      .bind(notificationId, owner.id).run();
  } else {
    await database.prepare("UPDATE notifications SET read_at = unixepoch() WHERE owner_user_id = ? AND read_at IS NULL")
      .bind(owner.id).run();
  }
  return { message: notificationId ? "Notification marked as read." : "All notifications marked as read." };
}

export async function archiveSubmission(owner: Owner, submissionId: string) {
  return setSubmissionArchived(owner, submissionId, true);
}

export async function setSubmissionArchived(owner: Owner, submissionId: string, archived: boolean) {
  const database = db();
  const submission = await database.prepare("SELECT id FROM submissions WHERE id = ? AND owner_user_id = ?")
    .bind(submissionId, owner.id).first<{ id: string }>();
  if (!submission) throw new Error("Submission not found.");
  await database.batch([
    database.prepare("UPDATE submissions SET archived = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?")
      .bind(archived ? 1 : 0, submissionId, owner.id),
    audit(owner.id, archived ? "ARCHIVE" : "RESTORE", "Submission", submissionId),
  ]);
  return { message: archived ? "Submission archived. Its complete history is still available." : "Submission restored." };
}

export async function deleteSubmission(owner: Owner, submissionId: string) {
  const database = db();
  const submission = await database.prepare("SELECT id, manuscript_id FROM submissions WHERE id = ? AND owner_user_id = ?")
    .bind(submissionId, owner.id).first<{ id: string; manuscript_id: string }>();
  if (!submission) throw new Error("Submission not found.");
  const linked = await database.prepare("SELECT COUNT(*) AS total FROM submissions WHERE manuscript_id = ?")
    .bind(submission.manuscript_id).first<{ total: number }>();
  const deletesPaper = Number(linked?.total ?? 0) === 1;
  await database.batch([
    database.prepare(`DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = 'STATUS_EVENT'
      AND entity_id IN (SELECT id FROM status_events WHERE submission_id = ?)`).bind(owner.id, submissionId),
    database.prepare(`DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = 'SUBMISSION' AND entity_id = ?`)
      .bind(owner.id, submissionId),
    database.prepare("DELETE FROM manuscript_events WHERE submission_id = ?").bind(submissionId),
    database.prepare("DELETE FROM submissions WHERE id = ? AND owner_user_id = ?").bind(submissionId, owner.id),
    database.prepare(`UPDATE manuscripts SET current_submission_id = (
        SELECT id FROM submissions WHERE manuscript_id = ?
        ORDER BY COALESCE(submitted_at, 0) DESC, COALESCE(website_status_at, current_status_since) DESC, updated_at DESC LIMIT 1
      ), current_status = COALESCE((
        SELECT current_normalized_status FROM submissions WHERE manuscript_id = ?
        ORDER BY COALESCE(submitted_at, 0) DESC, COALESCE(website_status_at, current_status_since) DESC, updated_at DESC LIMIT 1
      ), current_status), current_submission_manually_selected = 0, updated_at = unixepoch()
      WHERE id = ? AND owner_user_id = ? AND EXISTS (SELECT 1 FROM submissions WHERE manuscript_id = ?)`)
      .bind(submission.manuscript_id, submission.manuscript_id, submission.manuscript_id, owner.id, submission.manuscript_id),
    database.prepare(`DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = 'MANUSCRIPT' AND entity_id = ?
      AND NOT EXISTS (SELECT 1 FROM submissions WHERE manuscript_id = ?)`).bind(owner.id, submission.manuscript_id, submission.manuscript_id),
    database.prepare(`DELETE FROM manuscripts WHERE id = ? AND owner_user_id = ?
      AND NOT EXISTS (SELECT 1 FROM submissions WHERE manuscript_id = ?)`)
      .bind(submission.manuscript_id, owner.id, submission.manuscript_id),
    audit(owner.id, "DELETE", "Submission", submissionId),
  ]);
  return {
    message: deletesPaper
      ? "Submission, linked history, and the now-empty paper record were permanently deleted. No Draft record was retained."
      : "Submission and its linked history were permanently deleted. The paper remains linked to its other journal submissions.",
  };
}

export async function setManuscriptArchived(owner: Owner, manuscriptId: string, archived: boolean) {
  const result = await db().prepare("UPDATE manuscripts SET archived = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?")
    .bind(archived ? 1 : 0, manuscriptId, owner.id).run();
  if (!result.meta.changes) throw new Error("Manuscript not found.");
  await audit(owner.id, archived ? "ARCHIVE" : "RESTORE", "Manuscript", manuscriptId).run();
  return { message: archived ? "Manuscript archived." : "Manuscript restored." };
}

async function mergeManuscriptRecordsInternal(
  database: D1Database,
  ownerUserId: string,
  targetManuscriptId: string,
  sourceManuscriptId: string,
  reason: string,
): Promise<number> {
  if (targetManuscriptId === sourceManuscriptId) return 0;
  const records = await database.prepare(`SELECT id, title, notes, doi, preprint_doi FROM manuscripts
    WHERE owner_user_id = ? AND id IN (?, ?)`)
    .bind(ownerUserId, targetManuscriptId, sourceManuscriptId)
    .all<{ id: string; title: string; notes: string | null; doi: string | null; preprint_doi: string | null }>();
  if (records.results.length !== 2) throw new Error("One or more selected papers no longer exist.");
  const target = records.results.find((record) => record.id === targetManuscriptId)!;
  const source = records.results.find((record) => record.id === sourceManuscriptId)!;
  // The desktop runtime intentionally carries a smaller local schema than the
  // hosted product. Never let a planned/optional relation abort the core
  // Paper -> Submissions merge and roll the whole operation back.
  const optionalTableRows = await database.prepare(`SELECT name FROM sqlite_master
    WHERE type = 'table' AND name IN ('manuscript_authors', 'manuscript_tags', 'attachments', 'external_source_records')`)
    .all<{ name: string }>();
  const optionalTables = new Set(optionalTableRows.results.map(({ name }) => name));
  const statements: D1PreparedStatement[] = [];
  if (optionalTables.has("manuscript_authors")) {
    statements.push(
      database.prepare(`INSERT OR IGNORE INTO manuscript_authors (manuscript_id, author_id, author_order, role)
        SELECT ?, author_id, author_order, role FROM manuscript_authors WHERE manuscript_id = ?`).bind(targetManuscriptId, sourceManuscriptId),
      database.prepare("DELETE FROM manuscript_authors WHERE manuscript_id = ?").bind(sourceManuscriptId),
    );
  }
  if (optionalTables.has("manuscript_tags")) {
    statements.push(
      database.prepare(`INSERT OR IGNORE INTO manuscript_tags (manuscript_id, tag_id)
        SELECT ?, tag_id FROM manuscript_tags WHERE manuscript_id = ?`).bind(targetManuscriptId, sourceManuscriptId),
      database.prepare("DELETE FROM manuscript_tags WHERE manuscript_id = ?").bind(sourceManuscriptId),
    );
  }
  statements.push(
    database.prepare("UPDATE submissions SET manuscript_id = ?, updated_at = unixepoch() WHERE manuscript_id = ?").bind(targetManuscriptId, sourceManuscriptId),
    database.prepare("UPDATE manuscript_events SET manuscript_id = ? WHERE manuscript_id = ?").bind(targetManuscriptId, sourceManuscriptId),
    database.prepare("DELETE FROM manuscript_duplicate_reviews WHERE manuscript_a_id = ? OR manuscript_b_id = ?").bind(sourceManuscriptId, sourceManuscriptId),
    database.prepare("DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = 'MANUSCRIPT' AND entity_id = ?")
      .bind(ownerUserId, sourceManuscriptId),
    database.prepare(`UPDATE manuscripts SET doi = COALESCE(doi, ?), preprint_doi = COALESCE(preprint_doi, ?),
      notes = CASE WHEN ? IS NULL OR trim(?) = '' THEN notes
        WHEN trim(COALESCE(notes, '')) = trim(?) THEN notes
        WHEN notes IS NULL OR trim(notes) = '' THEN ? ELSE notes || '\n\nMerged record notes:\n' || ? END,
      updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
      .bind(source.doi, source.preprint_doi, source.notes, source.notes, source.notes, source.notes, source.notes,
        targetManuscriptId, ownerUserId),
    database.prepare("DELETE FROM manuscripts WHERE id = ? AND owner_user_id = ?").bind(sourceManuscriptId, ownerUserId),
    database.prepare(`INSERT INTO manuscript_events (id, manuscript_id, occurred_at, type, title, notes, source)
      VALUES (?, ?, unixepoch(), 'MERGED', 'Duplicate paper records merged', ?, 'MANUAL_REVIEW')`)
      .bind(id("event"), targetManuscriptId, `${source.title} was merged into ${target.title}. ${reason}`),
  );
  if (optionalTables.has("attachments")) {
    statements.splice(2, 0, database.prepare("UPDATE attachments SET manuscript_id = ? WHERE manuscript_id = ?")
      .bind(targetManuscriptId, sourceManuscriptId));
  }
  if (optionalTables.has("external_source_records")) {
    statements.splice(2, 0, database.prepare("UPDATE external_source_records SET manuscript_id = ? WHERE manuscript_id = ?")
      .bind(targetManuscriptId, sourceManuscriptId));
  }
  await database.batch(statements);
  const current = await database.prepare(`SELECT id, current_normalized_status FROM submissions WHERE manuscript_id = ?
    ORDER BY CASE WHEN current_normalized_status IN ('REJECTED', 'WITHDRAWN') THEN 1
        WHEN current_normalized_status = 'DRAFT' THEN 2 ELSE 3 END DESC,
      COALESCE(submitted_at, 0) DESC, COALESCE(website_status_at, current_status_since) DESC, updated_at DESC LIMIT 1`)
    .bind(targetManuscriptId).first<{ id: string; current_normalized_status: string }>();
  await database.prepare(`UPDATE manuscripts SET current_submission_id = ?, current_submission_manually_selected = 0,
    current_status = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
    .bind(current?.id ?? null, current?.current_normalized_status ?? "DRAFT", targetManuscriptId, ownerUserId).run();
  const sourceStillExists = await database.prepare("SELECT COUNT(*) AS total FROM manuscripts WHERE id = ? AND owner_user_id = ?")
    .bind(sourceManuscriptId, ownerUserId).first<{ total: number }>();
  if ((sourceStillExists?.total ?? 0) !== 0) throw new Error("The source paper could not be removed after its submission history was moved.");
  const linked = await database.prepare("SELECT COUNT(*) AS total FROM submissions WHERE manuscript_id = ?")
    .bind(targetManuscriptId).first<{ total: number }>();
  return linked?.total ?? 0;
}

async function reconsolidateOwnerSubmissionIdentities(database: D1Database, ownerUserId: string): Promise<void> {
  const result = await database.prepare(`SELECT s.id, s.owner_user_id, s.manuscript_id, s.journal_id,
      p.key AS platform_key, s.external_submission_id, s.external_submission_aliases_json,
      s.tracking_url, j.submission_url AS journal_submission_url, s.submitted_at,
      s.current_raw_status, s.current_normalized_status, s.current_status_confidence,
      s.current_status_since, s.website_status_at, s.status_last_checked_at,
      s.last_successful_check_at, s.updated_at
    FROM submissions s LEFT JOIN submission_platforms p ON p.id = s.submission_platform_id
    JOIN journals j ON j.id = s.journal_id
    WHERE s.owner_user_id = ? AND s.platform_identity_key IS NOT NULL`)
    .bind(ownerUserId).all<IdentityMigrationRow>();
  const groups = new Map<string, IdentityMigrationRow[]>();
  for (const row of result.results) {
    const key = row.platform_key && row.external_submission_id
      ? platformSubmissionIdentity(row.platform_key, submissionSiteKey(row.platform_key, row.tracking_url, row.journal_submission_url, row.journal_id), row.external_submission_id)
      : null;
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  for (const rows of groups.values()) if (rows.length > 1) await consolidateSubmissionIdentityGroup(database, rows);
}

export async function mergeManuscripts(owner: Owner, targetManuscriptId: string, sourceManuscriptIds: string[]) {
  const sources = [...new Set(sourceManuscriptIds)].filter((sourceId) => sourceId !== targetManuscriptId);
  if (!sources.length) throw new Error("Select at least two different paper records to merge.");
  if (sources.length > 20) throw new Error("Merge no more than 20 paper records at once.");
  const database = db();
  await assertOwned("manuscripts", targetManuscriptId, owner.id);
  let linkedSubmissions = 0;
  for (const sourceId of sources) {
    await assertOwned("manuscripts", sourceId, owner.id);
    linkedSubmissions = await mergeManuscriptRecordsInternal(database, owner.id, targetManuscriptId, sourceId, "Confirmed by the researcher.");
  }
  await reconsolidateOwnerSubmissionIdentities(database, owner.id);
  await refreshPaperProjections(database, owner.id);
  await audit(owner.id, "MERGE", "Manuscript", targetManuscriptId).run();
  return { message: `${sources.length + 1} paper records merged into one paper with ${linkedSubmissions} chronological journal submissions. Every status event was preserved.` };
}

export async function dismissDuplicateSuggestion(owner: Owner, leftManuscriptId: string, rightManuscriptId: string) {
  await assertOwned("manuscripts", leftManuscriptId, owner.id);
  await assertOwned("manuscripts", rightManuscriptId, owner.id);
  if (leftManuscriptId === rightManuscriptId) throw new Error("Choose two different papers.");
  const [manuscriptAId, manuscriptBId] = orderedManuscriptPair(leftManuscriptId, rightManuscriptId);
  await db().prepare(`INSERT INTO manuscript_duplicate_reviews
      (id, owner_user_id, manuscript_a_id, manuscript_b_id, status, reason)
    VALUES (?, ?, ?, ?, 'DISMISSED', 'Researcher confirmed these are separate papers.')
    ON CONFLICT(owner_user_id, manuscript_a_id, manuscript_b_id)
    DO UPDATE SET status = 'DISMISSED', reason = excluded.reason, updated_at = unixepoch()`)
    .bind(id("duplicate_review"), owner.id, manuscriptAId, manuscriptBId).run();
  return { message: "The two records will remain separate and this suggestion is dismissed." };
}

export async function deleteManuscript(owner: Owner, manuscriptId: string) {
  const database = db();
  await assertOwned("manuscripts", manuscriptId, owner.id);
  const linked = await database.prepare("SELECT COUNT(*) AS total FROM submissions WHERE manuscript_id = ?")
    .bind(manuscriptId).first<{ total: number }>();
  await database.batch([
    database.prepare(`DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = 'STATUS_EVENT'
      AND entity_id IN (SELECT e.id FROM status_events e JOIN submissions s ON s.id = e.submission_id WHERE s.manuscript_id = ?)`)
      .bind(owner.id, manuscriptId),
    database.prepare(`DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = 'SUBMISSION'
      AND entity_id IN (SELECT id FROM submissions WHERE manuscript_id = ?)`).bind(owner.id, manuscriptId),
    database.prepare(`DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = 'MANUSCRIPT' AND entity_id = ?`)
      .bind(owner.id, manuscriptId),
    database.prepare("DELETE FROM manuscript_events WHERE manuscript_id = ?").bind(manuscriptId),
    database.prepare("DELETE FROM submissions WHERE manuscript_id = ? AND owner_user_id = ?").bind(manuscriptId, owner.id),
    database.prepare("DELETE FROM manuscripts WHERE id = ? AND owner_user_id = ?").bind(manuscriptId, owner.id),
    audit(owner.id, "DELETE", "Manuscript", manuscriptId),
  ]);
  return { message: `Paper and ${Number(linked?.total ?? 0)} linked submission record${Number(linked?.total ?? 0) === 1 ? "" : "s"} permanently deleted. No Draft record was retained.` };
}

export async function setJournalArchived(owner: Owner, journalId: string, archived: boolean) {
  const result = await db().prepare("UPDATE journals SET archived = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?")
    .bind(archived ? 1 : 0, journalId, owner.id).run();
  if (!result.meta.changes) throw new Error("Journal not found.");
  await audit(owner.id, archived ? "ARCHIVE" : "RESTORE", "Journal", journalId).run();
  return { message: archived ? "Journal archived." : "Journal restored." };
}

export async function deleteJournal(owner: Owner, journalId: string) {
  const database = db();
  await assertOwned("journals", journalId, owner.id);
  const linked = await database.prepare("SELECT COUNT(*) AS total FROM submissions WHERE journal_id = ?")
    .bind(journalId).first<{ total: number }>();
  if ((linked?.total ?? 0) > 0) throw new Error("This journal has submission history. Archive it instead, or delete its submissions first.");
  await database.batch([
    database.prepare("DELETE FROM journals WHERE id = ? AND owner_user_id = ?").bind(journalId, owner.id),
    audit(owner.id, "DELETE", "Journal", journalId),
  ]);
  return { message: "Journal permanently deleted." };
}

export async function runDueTrackingChecks(owner: Owner, limit = 1): Promise<void> {
  const database = db();
  const now = unix();
  const due = await database.prepare(`SELECT source.id, source.submission_id
    FROM tracking_sources source JOIN submissions s ON s.id = source.submission_id
    WHERE s.owner_user_id = ? AND s.archived = 0 AND source.enabled = 1
      AND source.next_check_at IS NOT NULL AND source.next_check_at <= ?
    ORDER BY source.next_check_at LIMIT ?`).bind(owner.id, now, limit).all<{ id: string; submission_id: string }>();
  for (const source of due.results) {
    const claimed = await database.prepare(`UPDATE tracking_sources SET next_check_at = ?, updated_at = ?
      WHERE id = ? AND enabled = 1 AND next_check_at IS NOT NULL AND next_check_at <= ?`)
      .bind(now + 300, now, source.id, now).run();
    if (!claimed.meta.changes) continue;
    try { await checkTrackingNow(owner, source.submission_id); }
    catch { /* The tracking run records failures without blocking the dashboard. */ }
  }
}

export async function exportData(owner: Owner) {
  const database = db();
  const queries: Record<string, string> = {
    orcid_profiles: "SELECT id, user_id, orcid, display_name, scope, token_expires_at, profile_last_synced_at, created_at, updated_at FROM orcid_profiles WHERE user_id = ?",
    publishers: "SELECT DISTINCT p.* FROM publishers p JOIN journals j ON j.publisher_id = p.id WHERE j.owner_user_id = ?",
    submission_platforms: "SELECT DISTINCT p.* FROM submission_platforms p JOIN journals j ON j.submission_platform_id = p.id WHERE j.owner_user_id = ?",
    manuscripts: "SELECT * FROM manuscripts WHERE owner_user_id = ?",
    journals: "SELECT * FROM journals WHERE owner_user_id = ?",
    submissions: "SELECT * FROM submissions WHERE owner_user_id = ?",
    status_events: "SELECT child.* FROM status_events child JOIN submissions s ON s.id = child.submission_id WHERE s.owner_user_id = ?",
    deadlines: "SELECT child.* FROM deadlines child JOIN submissions s ON s.id = child.submission_id WHERE s.owner_user_id = ?",
    editorial_messages: "SELECT child.* FROM editorial_messages child JOIN submissions s ON s.id = child.submission_id WHERE s.owner_user_id = ?",
    tracking_sources: `SELECT child.id, child.submission_id,
      CASE WHEN child.kind = 'ACCOUNT_SESSION' THEN 'MANUAL' ELSE child.kind END AS kind,
      child.url,
      CASE WHEN child.kind = 'ACCOUNT_SESSION' THEN 'manual' ELSE child.adapter_key END AS adapter_key,
      CASE WHEN child.kind = 'ACCOUNT_SESSION' THEN 0 ELSE child.enabled END AS enabled,
      child.check_interval_minutes,
      CASE WHEN child.kind = 'ACCOUNT_SESSION' THEN NULL ELSE child.next_check_at END AS next_check_at,
      child.created_at, child.updated_at
      FROM tracking_sources child JOIN submissions s ON s.id = child.submission_id WHERE s.owner_user_id = ?`,
    notifications: "SELECT * FROM notifications WHERE owner_user_id = ?",
    manuscript_events: "SELECT child.* FROM manuscript_events child JOIN manuscripts m ON m.id = child.manuscript_id WHERE m.owner_user_id = ?",
    manuscript_duplicate_reviews: "SELECT * FROM manuscript_duplicate_reviews WHERE owner_user_id = ?",
    journal_site_mappings: "SELECT * FROM journal_site_mappings WHERE owner_user_id = ?",
    manual_field_overrides: "SELECT * FROM manual_field_overrides WHERE owner_user_id = ?",
    external_source_connections: "SELECT * FROM external_source_connections WHERE owner_user_id = ?",
    external_source_records: "SELECT * FROM external_source_records WHERE owner_user_id = ?",
    audit_events: "SELECT * FROM audit_events WHERE owner_user_id = ?",
  };
  const output: Record<string, unknown[]> = {};
  for (const [table, query] of Object.entries(queries)) {
    output[table] = (await database.prepare(query).bind(owner.id).all()).results;
  }
  return {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    securityNote: "OAuth and journal credential ciphertext is intentionally excluded.",
    owner: { id: owner.id, email: owner.email, displayName: owner.displayName },
    data: output,
  };
}

export async function importData(owner: Owner, backup: unknown) {
  if (!backup || typeof backup !== "object") throw new Error("Invalid backup document.");
  const document = backup as { formatVersion?: unknown; owner?: { id?: unknown }; data?: unknown };
  if (document.formatVersion !== 1 || !document.data || typeof document.data !== "object") {
    throw new Error("Invalid or unsupported backup format.");
  }
  const data = document.data as Record<string, unknown>;
  const sourceOwnerId = typeof document.owner?.id === "string" ? document.owner.id : null;
  const database = db();
  let imported = 0;
  let skipped = 0;
  const publisherIds = new Map<string, string>();
  const platformIds = new Map<string, string>();
  const connectionIds = new Map<string, string>();
  const journalIds = new Map<string, string>();
  const manuscriptIds = new Map<string, string>();
  const submissionIds = new Map<string, string>();

  for (const row of rows(data.publishers)) {
    const values = pick(row, ["id", "name", "website_url", "notes", "created_at", "updated_at"]);
    if (!values.id || !values.name) { skipped++; continue; }
    const sourceId = String(values.id);
    const existing = await database.prepare(`SELECT id FROM publishers
      WHERE id = ? OR lower(name) = lower(?) ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1`)
      .bind(sourceId, values.name, sourceId).first<{ id: string }>();
    if (!existing) imported += await insertIgnore("publishers", values);
    publisherIds.set(sourceId, existing?.id ?? sourceId);
  }
  for (const row of rows(data.submission_platforms)) {
    const values = pick(row, ["id", "key", "name", "support_level", "adapter_key", "notes", "created_at", "updated_at"]);
    if (!values.id || !values.key || !values.name) { skipped++; continue; }
    const sourceId = String(values.id);
    const existing = await database.prepare(`SELECT id FROM submission_platforms
      WHERE id = ? OR key = ? ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1`)
      .bind(sourceId, values.key, sourceId).first<{ id: string }>();
    if (!existing) imported += await insertIgnore("submission_platforms", values);
    platformIds.set(sourceId, existing?.id ?? sourceId);
  }
  for (const row of rows(data.external_source_connections)) {
    const values = pick(row, ["id", "platform_key", "label", "dashboard_url", "enabled", "last_scanned_at", "last_error", "metadata_json", "created_at", "updated_at"]);
    values.owner_user_id = owner.id;
    if (!values.id || !values.platform_key || !values.label) { skipped++; continue; }
    const sourceId = String(values.id);
    const existing = await database.prepare(`SELECT id FROM external_source_connections
      WHERE id = ? OR (owner_user_id = ? AND platform_key = ? AND label = ?)
      ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1`)
      .bind(sourceId, owner.id, values.platform_key, values.label, sourceId).first<{ id: string }>();
    if (!existing) imported += await insertIgnore("external_source_connections", values);
    connectionIds.set(sourceId, existing?.id ?? sourceId);
  }
  const journalCandidates = (await database.prepare(`SELECT id, name, short_name, issn, eissn
    FROM journals WHERE owner_user_id = ?`).bind(owner.id)
    .all<{ id: string; name: string; short_name: string | null; issn: string | null; eissn: string | null }>()).results;
  for (const row of rows(data.journals)) {
    const values = pick(row, ["id", "name", "short_name", "publisher_id", "submission_platform_id", "issn", "eissn", "homepage_url", "submission_url", "tracking_url_pattern", "category", "indexing_json", "ranking_json", "average_review_days", "apc_minor_units", "apc_currency", "open_access_model", "notes", "last_verified_at", "archived", "created_at", "updated_at"]);
    values.owner_user_id = owner.id;
    if (!values.id || !values.name) { skipped++; continue; }
    const sourceId = String(values.id);
    const sourceNames = [values.name, values.short_name]
      .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
      .map(normalizePaperTitle);
    const direct = journalCandidates.find((candidate) => candidate.id === sourceId);
    const nameMatch = journalCandidates.find((candidate) => normalizePaperTitle(candidate.name) === sourceNames[0]);
    const aliasMatches = journalCandidates.filter((candidate) => {
      const candidateNames = [candidate.name, candidate.short_name].filter(Boolean).map((value) => normalizePaperTitle(String(value)));
      const sameName = sourceNames.some((name) => candidateNames.includes(name));
      const sourceIssns = [values.issn, values.eissn].filter((value): value is string => typeof value === "string" && Boolean(value));
      const candidateIssns = [candidate.issn, candidate.eissn].filter((value): value is string => Boolean(value));
      return sameName || sourceIssns.some((issn) => candidateIssns.includes(issn));
    });
    const existing = direct ?? nameMatch ?? (aliasMatches.length === 1 ? aliasMatches[0] : null);
    if (existing) {
      journalIds.set(sourceId, existing.id);
      continue;
    }
    if (typeof values.publisher_id === "string") values.publisher_id = publisherIds.get(values.publisher_id) ?? null;
    if (typeof values.submission_platform_id === "string") values.submission_platform_id = platformIds.get(values.submission_platform_id) ?? null;
    imported += await insertIgnore("journals", values);
    journalIds.set(sourceId, sourceId);
    journalCandidates.push({
      id: sourceId,
      name: String(values.name),
      short_name: typeof values.short_name === "string" ? values.short_name : null,
      issn: typeof values.issn === "string" ? values.issn : null,
      eissn: typeof values.eissn === "string" ? values.eissn : null,
    });
  }
  for (const row of rows(data.manuscripts)) {
    const values = pick(row, ["id", "internal_reference", "title", "short_title", "manuscript_type", "abstract", "keywords_json", "project", "research_area", "doi", "preprint_doi", "version", "completed_at", "current_status", "current_submission_manually_selected", "notes", "archived", "created_at", "updated_at"]);
    values.owner_user_id = owner.id;
    if (!values.id || !values.internal_reference || !values.title) { skipped++; continue; }
    const sourceId = String(values.id);
    const direct = await database.prepare("SELECT id FROM manuscripts WHERE id = ? AND owner_user_id = ?")
      .bind(sourceId, owner.id).first<{ id: string }>();
    const referenceMatch = direct ?? await database.prepare("SELECT id FROM manuscripts WHERE owner_user_id = ? AND internal_reference = ?")
      .bind(owner.id, values.internal_reference).first<{ id: string }>();
    const existing = referenceMatch ?? await findExistingManuscriptForImport(database, owner.id, String(values.title));
    if (!existing) imported += await insertIgnore("manuscripts", values);
    else await updateImportedRecord("manuscripts", existing.id, values, ["id", "owner_user_id"]);
    manuscriptIds.set(sourceId, existing?.id ?? sourceId);
  }
  for (const row of rows(data.submissions)) {
    const values = pick(row, ["id", "manuscript_id", "journal_id", "publisher_id", "submission_platform_id", "external_submission_id", "platform_identity_key", "external_submission_aliases_json", "submission_url", "tracking_url", "submitted_at", "current_raw_status", "current_normalized_status", "current_status_confidence", "current_status_since", "website_status_at", "status_last_checked_at", "last_successful_check_at", "adapter_status", "last_error", "last_error_at", "editorial_office", "handling_editor", "decision_at", "decision_type", "notes", "archived", "created_at", "updated_at"]);
    values.owner_user_id = owner.id;
    if (!values.id || typeof values.manuscript_id !== "string" || typeof values.journal_id !== "string") { skipped++; continue; }
    const sourceId = String(values.id);
    values.manuscript_id = manuscriptIds.get(values.manuscript_id) ?? values.manuscript_id;
    values.journal_id = journalIds.get(values.journal_id) ?? values.journal_id;
    if (typeof values.publisher_id === "string") values.publisher_id = publisherIds.get(values.publisher_id) ?? null;
    if (typeof values.submission_platform_id === "string") values.submission_platform_id = platformIds.get(values.submission_platform_id) ?? null;
    if (!(await ownedParent("manuscripts", values.manuscript_id, owner.id)) || !(await ownedParent("journals", values.journal_id, owner.id))) { skipped++; continue; }
    let existing = await database.prepare("SELECT id, manuscript_id FROM submissions WHERE id = ? AND owner_user_id = ?")
      .bind(sourceId, owner.id).first<{ id: string; manuscript_id: string }>();
    if (!existing && typeof values.external_submission_id === "string" && values.external_submission_id.trim()) {
      const matches = await database.prepare(`SELECT id, manuscript_id FROM submissions WHERE owner_user_id = ? AND journal_id = ?
        AND lower(external_submission_id) = lower(?) LIMIT 2`)
        .bind(owner.id, values.journal_id, values.external_submission_id).all<{ id: string; manuscript_id: string }>();
      if (matches.results.length === 1) existing = matches.results[0];
    }
    if (!existing && typeof values.platform_identity_key === "string" && values.platform_identity_key.trim()) {
      const matches = await database.prepare(`SELECT id, manuscript_id FROM submissions WHERE owner_user_id = ?
        AND platform_identity_key = ? LIMIT 2`).bind(owner.id, values.platform_identity_key).all<{ id: string; manuscript_id: string }>();
      if (matches.results.length === 1) existing = matches.results[0];
    }
    if (existing && existing.manuscript_id !== values.manuscript_id) {
      const sourceManuscriptId = existing.manuscript_id;
      const targetManuscriptId = String(values.manuscript_id);
      await mergeManuscriptRecordsInternal(database, owner.id, targetManuscriptId, sourceManuscriptId,
        "The imported App backup linked both paper records to the same journal submission identity.");
      for (const [sourceBackupId, mappedId] of manuscriptIds) {
        if (mappedId === sourceManuscriptId) manuscriptIds.set(sourceBackupId, targetManuscriptId);
      }
      existing = { ...existing, manuscript_id: targetManuscriptId };
    }
    if (!existing) imported += await insertIgnore("submissions", values);
    else await updateImportedRecord("submissions", existing.id, values, ["id", "owner_user_id"]);
    submissionIds.set(sourceId, existing?.id ?? sourceId);
  }
  for (const row of rows(data.submissions)) {
    if (typeof row.id !== "string") continue;
    const destinationId = submissionIds.get(row.id);
    if (!destinationId) continue;
    const previousId = typeof row.previous_submission_id === "string" ? submissionIds.get(row.previous_submission_id) ?? null : null;
    const nextId = typeof row.next_submission_id === "string" ? submissionIds.get(row.next_submission_id) ?? null : null;
    await database.prepare(`UPDATE submissions SET previous_submission_id = COALESCE(?, previous_submission_id),
      next_submission_id = COALESCE(?, next_submission_id) WHERE id = ? AND owner_user_id = ?`)
      .bind(previousId, nextId, destinationId, owner.id).run();
  }
  for (const row of rows(data.manuscripts)) {
    if (typeof row.id !== "string" || typeof row.current_submission_id !== "string") continue;
    const destinationManuscriptId = manuscriptIds.get(row.id);
    const destinationSubmissionId = submissionIds.get(row.current_submission_id);
    if (!destinationManuscriptId || !destinationSubmissionId) continue;
    const linked = await database.prepare("SELECT id FROM submissions WHERE id = ? AND manuscript_id = ? AND owner_user_id = ?")
      .bind(destinationSubmissionId, destinationManuscriptId, owner.id).first<{ id: string }>();
    if (!linked) continue;
    await database.prepare(`UPDATE manuscripts SET current_submission_id = ?,
      current_submission_manually_selected = ? WHERE id = ? AND owner_user_id = ?`)
      .bind(destinationSubmissionId, row.current_submission_manually_selected ? 1 : 0, destinationManuscriptId, owner.id).run();
  }

  const childDefinitions: Array<[string, string[], string]> = [
    ["status_events", ["id", "submission_id", "occurred_at", "status_at", "status_date_source", "detected_at", "last_detected_at", "observation_count", "raw_status", "normalized_status", "source", "confidence", "notes", "previous_raw_status", "previous_normalized_status", "detected_automatically", "confirmed_by_user_at", "created_by_user_id", "import_fingerprint", "manually_edited", "created_at"], "submission_id"],
    ["deadlines", ["id", "submission_id", "type", "revision_type", "due_at", "source", "confidence", "status", "reminder_offsets_json", "completed_at", "notes", "created_at", "updated_at"], "submission_id"],
    ["editorial_messages", ["id", "submission_id", "type", "subject", "sender", "received_at", "original_content", "sanitized_html", "extracted_json", "extraction_confirmed_at", "created_at", "updated_at"], "submission_id"],
    ["tracking_sources", ["id", "submission_id", "kind", "url", "adapter_key", "enabled", "check_interval_minutes", "next_check_at", "created_at", "updated_at"], "submission_id"],
  ];
  for (const [table, columns, parentKey] of childDefinitions) {
    for (const row of rows(data[table])) {
      const values = pick(row, columns);
      if (!values.id || typeof values[parentKey] !== "string") { skipped++; continue; }
      values[parentKey] = submissionIds.get(values[parentKey] as string) ?? values[parentKey];
      if (!(await ownedParent("submissions", values[parentKey], owner.id))) { skipped++; continue; }
      if (table === "status_events" && "created_by_user_id" in values) {
        values.created_by_user_id = remapImportedUserReference(values.created_by_user_id, sourceOwnerId, owner.id);
      }
      imported += await insertIgnore(table, values);
    }
  }
  for (const submissionId of new Set(submissionIds.values())) await removeExactDuplicateStatusEvents(database, submissionId);
  for (const row of rows(data.manuscript_events)) {
    const values = pick(row, ["id", "manuscript_id", "submission_id", "occurred_at", "type", "title", "notes", "source", "created_at"]);
    if (!values.id || typeof values.manuscript_id !== "string") { skipped++; continue; }
    values.manuscript_id = manuscriptIds.get(values.manuscript_id) ?? values.manuscript_id;
    if (typeof values.submission_id === "string") values.submission_id = submissionIds.get(values.submission_id) ?? null;
    if (!(await ownedParent("manuscripts", values.manuscript_id, owner.id))) { skipped++; continue; }
    imported += await insertIgnore("manuscript_events", values);
  }
  for (const manuscriptId of new Set(manuscriptIds.values())) await removeExactDuplicateManuscriptEvents(database, manuscriptId);
  for (const row of rows(data.external_source_records)) {
    const values = pick(row, ["id", "connection_id", "platform_key", "external_key", "manuscript_id", "submission_id", "title", "journal_name", "detail_url", "current_raw_status", "current_normalized_status", "latest_progress", "match_confidence", "match_method", "metadata_json", "first_seen_at", "last_seen_at", "last_scanned_at", "created_at", "updated_at"]);
    values.owner_user_id = owner.id;
    if (!values.id || !values.platform_key || !values.external_key || !values.title || !values.detail_url) { skipped++; continue; }
    if (typeof values.connection_id === "string") values.connection_id = connectionIds.get(values.connection_id) ?? null;
    if (typeof values.manuscript_id === "string") values.manuscript_id = manuscriptIds.get(values.manuscript_id) ?? values.manuscript_id;
    if (typeof values.submission_id === "string") values.submission_id = submissionIds.get(values.submission_id) ?? values.submission_id;
    if (values.manuscript_id && !(await ownedParent("manuscripts", values.manuscript_id, owner.id))) values.manuscript_id = null;
    if (values.submission_id && !(await ownedParent("submissions", values.submission_id, owner.id))) values.submission_id = null;
    imported += await insertIgnore("external_source_records", values);
  }
  for (const row of rows(data.manuscript_duplicate_reviews)) {
    const values = pick(row, ["id", "manuscript_a_id", "manuscript_b_id", "status", "reason", "created_at", "updated_at"]);
    values.owner_user_id = owner.id;
    if (typeof values.manuscript_a_id === "string") values.manuscript_a_id = manuscriptIds.get(values.manuscript_a_id) ?? values.manuscript_a_id;
    if (typeof values.manuscript_b_id === "string") values.manuscript_b_id = manuscriptIds.get(values.manuscript_b_id) ?? values.manuscript_b_id;
    if (!values.id || !values.manuscript_a_id || !values.manuscript_b_id
      || values.manuscript_a_id === values.manuscript_b_id
      || !(await ownedParent("manuscripts", values.manuscript_a_id, owner.id))
      || !(await ownedParent("manuscripts", values.manuscript_b_id, owner.id))) { skipped++; continue; }
    imported += await insertIgnore("manuscript_duplicate_reviews", values);
  }
  for (const row of rows(data.journal_site_mappings)) {
    const values = pick(row, ["id", "platform_key", "site_key", "journal_id", "source", "manually_confirmed", "created_at", "updated_at"]);
    values.owner_user_id = owner.id;
    if (typeof values.journal_id === "string") values.journal_id = journalIds.get(values.journal_id) ?? values.journal_id;
    if (!values.id || !values.journal_id || !(await ownedParent("journals", values.journal_id, owner.id))) { skipped++; continue; }
    imported += await insertIgnore("journal_site_mappings", values);
  }
  for (const row of rows(data.manual_field_overrides)) {
    const values = pick(row, ["id", "entity_type", "entity_id", "field_name", "manual_value", "automatic_value", "created_at", "updated_at"]);
    values.owner_user_id = owner.id;
    if (!values.id || typeof values.entity_type !== "string" || typeof values.entity_id !== "string") { skipped++; continue; }
    values.entity_id = values.entity_type === "MANUSCRIPT" ? manuscriptIds.get(values.entity_id) ?? values.entity_id
      : values.entity_type === "SUBMISSION" ? submissionIds.get(values.entity_id) ?? values.entity_id
        : values.entity_id;
    const table = values.entity_type === "MANUSCRIPT" ? "manuscripts"
      : values.entity_type === "SUBMISSION" ? "submissions"
        : values.entity_type === "STATUS_EVENT" ? "status_events" : null;
    if (!table || !(await database.prepare(`SELECT id FROM ${table} WHERE id = ?`).bind(values.entity_id).first())) { skipped++; continue; }
    imported += await insertIgnore("manual_field_overrides", values);
  }
  await consolidateDerivedEditorialManagerDuplicates(database, owner.id, new Set(submissionIds.values()));
  await refreshPaperProjections(database, owner.id);
  await database.prepare(`INSERT INTO audit_events (id, owner_user_id, category, action, entity_type, outcome, metadata_json)
    VALUES (?, ?, 'DATA', 'IMPORT_BACKUP', 'Backup', 'SUCCESS', ?)`)
    .bind(id("audit"), owner.id, JSON.stringify({ imported, skipped })).run();
  return { imported, skipped };

  async function insertIgnore(table: string, values: Record<string, unknown>) {
    const entries = Object.entries(values).filter(([, value]) => value !== undefined);
    const statement = `INSERT OR IGNORE INTO ${table} (${entries.map(([column]) => column).join(", ")}) VALUES (${entries.map(() => "?").join(", ")})`;
    try {
      const result = await database.prepare(statement).bind(...entries.map(([, value]) => value)).run();
      return result.meta.changes ?? 0;
    } catch (error) {
      const recordId = typeof values.id === "string" ? values.id : "unknown";
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Backup import failed for ${table} record ${recordId}: ${message}`);
    }
  }

  async function updateImportedRecord(table: "manuscripts" | "submissions", recordId: string,
    values: Record<string, unknown>, excludedColumns: string[]) {
    const excluded = new Set(excludedColumns);
    const entries = Object.entries(values).filter(([column, value]) => !excluded.has(column) && value !== undefined);
    if (!entries.length) return;
    await database.prepare(`UPDATE ${table} SET ${entries.map(([column]) => `${column} = ?`).join(", ")}
      WHERE id = ? AND owner_user_id = ?`).bind(...entries.map(([, value]) => value), recordId, owner.id).run();
  }
}

function rows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  if (value.length > 100_000) throw new Error("Backup contains too many records.");
  return value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object" && !Array.isArray(row));
}

function pick(row: Record<string, unknown>, columns: string[]): Record<string, unknown> {
  return Object.fromEntries(columns.filter((column) => column in row).map((column) => [column, row[column]]));
}

async function ownedParent(table: "manuscripts" | "journals" | "submissions", value: unknown, ownerId: string) {
  if (typeof value !== "string") return false;
  return Boolean(await db().prepare(`SELECT id FROM ${table} WHERE id = ? AND owner_user_id = ?`).bind(value, ownerId).first());
}

async function assertOwned(table: "manuscripts" | "journals" | "submissions", recordId: string, ownerId: string) {
  const row = await db().prepare(`SELECT id FROM ${table} WHERE id = ? AND owner_user_id = ?`).bind(recordId, ownerId).first();
  if (!row) throw new Error(`${table.slice(0, -1)} not found.`);
}

function audit(ownerId: string, action: string, entityType: string, entityId: string) {
  return db().prepare(`INSERT INTO audit_events (id, owner_user_id, category, action, entity_type, entity_id, outcome)
    VALUES (?, ?, 'DATA', ?, ?, ?, 'SUCCESS')`).bind(id("audit"), ownerId, action, entityType, entityId);
}

function authAudit(ownerId: string, action: string, entityType: string, entityId: string | null, outcome: "SUCCESS" | "FAILURE", platform = "editorial-manager") {
  return db().prepare(`INSERT INTO audit_events (id, owner_user_id, category, action, entity_type, entity_id, outcome, metadata_json)
    VALUES (?, ?, 'AUTHENTICATION', ?, ?, ?, ?, ?)`)
    .bind(id("audit"), ownerId, action, entityType, entityId, outcome, JSON.stringify({ platform }));
}
