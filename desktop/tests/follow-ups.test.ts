import assert from "node:assert/strict";
import test from "node:test";
import { runtimeSchemaStatements } from "../../lib/server/runtime-schema";
import { saveSubmissionFollowUp } from "../../lib/server/follow-ups";
import { LocalD1Database } from "../main/local-database";

const now = Date.parse("2026-10-18T12:00:00Z") / 1000;
async function fixture() {
  const local = new LocalD1Database(":memory:");
  for (const sql of runtimeSchemaStatements) await local.prepare(sql).run();
  local.raw.exec(`INSERT INTO users (id, host_user_id, email, display_name) VALUES ('owner','host','local@example.test','Researcher'), ('other','other-host','other@example.test','Other');
    INSERT INTO manuscripts (id,owner_user_id,internal_reference,title) VALUES ('paper','owner','P1','Paper');
    INSERT INTO journals (id,owner_user_id,name) VALUES ('journal','owner','Journal');
    INSERT INTO submissions (id,owner_user_id,manuscript_id,journal_id,current_raw_status,current_normalized_status)
      VALUES ('submission','owner','paper','journal','In review','UNDER_REVIEW');`);
  return { local, database: local as unknown as D1Database };
}

test("sent inquiries persist separately from journal statuses and repeated clicks are idempotent", async () => {
  const { local, database } = await fixture();
  try {
    const first = await saveSubmissionFollowUp(database, "owner", { submissionId: "submission", sentDate: "2026-10-18" }, now);
    const second = await saveSubmissionFollowUp(database, "owner", { submissionId: "submission", sentDate: "2026-10-18" }, now);
    assert.equal(first.id, second.id);
    const events = local.raw.prepare("SELECT * FROM manuscript_events").all() as Array<{ occurred_at: number; type: string; source: string }>;
    assert.equal(events.length, 1);
    assert.equal(events[0].occurred_at, now);
    assert.equal(events[0].type, "FOLLOW_UP_SENT");
    assert.equal(events[0].source, "MANUAL");
    assert.equal(local.raw.prepare<[], { n: number }>("SELECT COUNT(*) AS n FROM audit_events").get()!.n, 1);
    assert.equal(local.raw.prepare<[], { n: number }>("SELECT COUNT(*) AS n FROM status_events").get()!.n, 0);
    assert.equal(local.raw.prepare<[], { current_normalized_status: string }>("SELECT current_normalized_status FROM submissions").get()!.current_normalized_status, "UNDER_REVIEW");
  } finally { local.close(); }
});

test("follow-up date corrections preserve the record and reject another owner's changes", async () => {
  const { local, database } = await fixture();
  try {
    const first = await saveSubmissionFollowUp(database, "owner", { submissionId: "submission", sentDate: "2026-10-18" }, now);
    await saveSubmissionFollowUp(database, "owner", { submissionId: "submission", eventId: first.id, sentDate: "2026-10-16" }, now);
    assert.equal(local.raw.prepare<[], { n: number }>("SELECT COUNT(*) AS n FROM manuscript_events").get()!.n, 1);
    assert.equal(local.raw.prepare<[], { occurred_at: number }>("SELECT occurred_at FROM manuscript_events").get()!.occurred_at, now - 2 * 86400);
    await assert.rejects(saveSubmissionFollowUp(database, "other", { submissionId: "submission", sentDate: "2026-10-18" }, now), /Submission not found/);
    await assert.rejects(saveSubmissionFollowUp(database, "other", { submissionId: "submission", eventId: first.id, sentDate: "2026-10-17" }, now), /Submission not found/);
    await assert.rejects(saveSubmissionFollowUp(database, "owner", { submissionId: "submission", eventId: "unrelated-event", sentDate: "2026-10-17" }, now), /record not found/);
  } finally { local.close(); }
});

test("future, invalid and duplicate corrected dates cannot create false grace periods", async () => {
  const { local, database } = await fixture();
  try {
    for (const sentDate of ["2026-10-19", "2026-02-30", "invalid"]) {
      await assert.rejects(saveSubmissionFollowUp(database, "owner", { submissionId: "submission", sentDate }, now), /date/);
    }
    const first = await saveSubmissionFollowUp(database, "owner", { submissionId: "submission", sentDate: "2026-10-16" }, now);
    await saveSubmissionFollowUp(database, "owner", { submissionId: "submission", sentDate: "2026-10-18" }, now);
    await assert.rejects(saveSubmissionFollowUp(database, "owner", { submissionId: "submission", eventId: first.id, sentDate: "2026-10-18" }, now), /already recorded/);
    assert.equal(local.raw.prepare<[], { n: number }>("SELECT COUNT(*) AS n FROM manuscript_events").get()!.n, 2);
    assert.deepEqual(local.raw.pragma("foreign_key_check"), []);
  } finally { local.close(); }
});
