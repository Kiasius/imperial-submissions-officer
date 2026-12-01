export type FollowUpInput = { submissionId: string; sentDate: string; eventId?: string };

/** Persist an already-sent inquiry. This records correspondence; it never sends email. */
export async function saveSubmissionFollowUp(database: D1Database, ownerId: string, input: FollowUpInput, now = Date.now() / 1000) {
  const sentAt = Date.parse(`${input.sentDate}T12:00:00Z`) / 1000;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.sentDate) || !Number.isFinite(sentAt)
    || new Date(sentAt * 1000).toISOString().slice(0, 10) !== input.sentDate) throw new Error("Enter a valid sent date.");
  const todayDate = new Date(now * 1000).toISOString().slice(0, 10);
  if (input.sentDate > todayDate) throw new Error("A sent follow-up cannot be dated in the future.");
  const submission = await database.prepare("SELECT id, manuscript_id FROM submissions WHERE id = ? AND owner_user_id = ?")
    .bind(input.submissionId, ownerId).first<{ id: string; manuscript_id: string }>();
  if (!submission) throw new Error("Submission not found.");
  if (input.eventId) {
    const existing = await database.prepare("SELECT id FROM manuscript_events WHERE id = ? AND submission_id = ? AND type = 'FOLLOW_UP_SENT' AND source = 'MANUAL'")
      .bind(input.eventId, submission.id).first<{ id: string }>();
    if (!existing) throw new Error("Follow-up record not found.");
  }
  const duplicate = await database.prepare("SELECT id FROM manuscript_events WHERE submission_id = ? AND type = 'FOLLOW_UP_SENT' AND occurred_at = ?")
    .bind(submission.id, sentAt).first<{ id: string }>();
  if (duplicate) {
    if (input.eventId && input.eventId !== duplicate.id) throw new Error("A follow-up is already recorded on that date.");
    return { id: duplicate.id, message: "Follow-up already recorded on that date." };
  }
  const eventId = input.eventId ?? `follow_up_${submission.id}_${input.sentDate}`;
  const statement = input.eventId
    ? database.prepare("UPDATE manuscript_events SET occurred_at = ? WHERE id = ? AND submission_id = ? AND type = 'FOLLOW_UP_SENT' AND source = 'MANUAL'").bind(sentAt, eventId, submission.id)
    : database.prepare(`INSERT OR IGNORE INTO manuscript_events (id, manuscript_id, submission_id, occurred_at, type, title, notes, source)
      VALUES (?, ?, ?, ?, 'FOLLOW_UP_SENT', 'Status inquiry sent', 'User-confirmed follow-up; recorded date can be corrected in the submission details.', 'MANUAL')`)
      .bind(eventId, submission.manuscript_id, submission.id, sentAt);
  await database.batch([statement, database.prepare(`INSERT INTO audit_events (id, owner_user_id, category, action, entity_type, entity_id, outcome)
    VALUES (?, ?, 'DATA', ?, 'ManuscriptEvent', ?, 'SUCCESS')`)
    .bind(`audit_${crypto.randomUUID()}`, ownerId, input.eventId ? "CORRECT_FOLLOW_UP_DATE" : "RECORD_FOLLOW_UP", eventId)]);
  return { id: eventId, message: "Follow-up recorded. A two-calendar-month grace period applies from its sent date." };
}
