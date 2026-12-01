import { isNormalizedStatus } from "../../../lib/statuses";
import type { NormalizedStatus } from "../../../db/schema";
import {
  addCorrespondence,
  recordFollowUp,
  archiveSubmission,
  checkTrackingNow,
  configureSubmissionTracking,
  connectEditorialManagerCredential,
  connectScholarOneCredential,
  connectSnappAccountCredential,
  connectSnappDirectCredential,
  createDeadline,
  createJournal,
  createManuscript,
  createSubmission,
  deleteJournal,
  deleteManuscript,
  deleteSubmission,
  disconnectTrackingCredential,
  dismissDuplicateSuggestion,
  editStatusEvent,
  editSubmission,
  ensureRuntimeSchema,
  importBrowserScan,
  linkExternalSourceRecord,
  mergeManuscripts,
  markNotificationsRead,
  resetStatusEventField,
  resetSubmissionField,
  resolveOwner,
  setJournalArchived,
  setCurrentSubmission,
  setManuscriptArchived,
  setSubmissionArchived,
  syncEditorialManagerCredential,
  syncTrackingCredential,
  updateStatus,
} from "../../../lib/server/store";
import {
  assertSameOrigin,
  jsonError,
  optionalString,
  requiredString,
  requiredSecret,
  safeHttpUrl,
} from "../../../lib/server/http";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    await ensureRuntimeSchema();
    const owner = await resolveOwner(request);
    const body = (await request.json()) as Record<string, unknown>;
    const action = requiredString(body.action, "Action", 40);
    let id: string | undefined;
    let result: unknown;

    switch (action) {
      case "createManuscript":
        id = await createManuscript(owner, {
          title: requiredString(body.title, "Title"),
          reference: requiredString(body.reference, "Internal reference", 100),
          type: optionalString(body.type, 120),
          notes: optionalString(body.notes),
        });
        break;
      case "createJournal":
        id = await createJournal(owner, {
          journalId: optionalString(body.journalId, 100),
          name: requiredString(body.name, "Journal name"),
          shortName: optionalString(body.shortName, 80),
          publisher: optionalString(body.publisher, 200),
          platform: optionalString(body.platform, 80),
          submissionUrl: safeHttpUrl(body.submissionUrl),
        });
        break;
      case "createSubmission": {
        const normalizedStatus = requiredString(body.normalizedStatus, "Normalized status", 40);
        if (!isNormalizedStatus(normalizedStatus)) throw new Error("Invalid normalized status.");
        let manuscriptId = requiredString(body.manuscriptId, "Manuscript", 100);
        if (manuscriptId === "__new__") {
          const title = requiredString(body.newManuscriptTitle, "New manuscript title");
          manuscriptId = await createManuscript(owner, {
            title,
            reference: `MAN-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          });
        }
        id = await createSubmission(owner, {
          manuscriptId,
          journalId: requiredString(body.journalId, "Journal", 100),
          externalId: optionalString(body.externalId, 200),
          submittedAt: optionalString(body.submittedAt, 10),
          trackingUrl: safeHttpUrl(body.trackingUrl),
          rawStatus: requiredString(body.rawStatus, "Raw status", 300),
          normalizedStatus,
        });
        break;
      }
      case "updateStatus": {
        const normalizedStatus = requiredString(body.normalizedStatus, "Normalized status", 40);
        if (!isNormalizedStatus(normalizedStatus)) throw new Error("Invalid normalized status.");
        await updateStatus(owner, {
          submissionId: requiredString(body.submissionId, "Submission", 100),
          rawStatus: requiredString(body.rawStatus, "Raw status", 300),
          normalizedStatus,
          statusDate: optionalString(body.statusDate, 10),
          notes: optionalString(body.notes),
        });
        break;
      }
      case "editSubmission": {
        const normalizedStatus = optionalString(body.normalizedStatus, 40);
        if (normalizedStatus && !isNormalizedStatus(normalizedStatus)) throw new Error("Invalid normalized status.");
        result = await editSubmission(owner, {
          submissionId: requiredString(body.submissionId, "Submission", 100),
          manuscriptId: optionalString(body.manuscriptId, 100),
          manuscriptTitle: optionalString(body.manuscriptTitle),
          journalId: optionalString(body.journalId, 100),
          externalId: optionalString(body.externalId, 200),
          submittedAt: optionalString(body.submittedAt, 10),
          trackingUrl: safeHttpUrl(body.trackingUrl),
          rawStatus: optionalString(body.rawStatus, 300),
          normalizedStatus: normalizedStatus ? normalizedStatus as NormalizedStatus : undefined,
          statusDate: optionalString(body.statusDate, 10),
          decisionType: optionalString(body.decisionType, 120),
          deadlineDate: optionalString(body.deadlineDate, 10),
          makeCurrent: body.makeCurrent === true || body.makeCurrent === "on",
        });
        break;
      }
      case "setCurrentSubmission":
        result = await setCurrentSubmission(owner, requiredString(body.submissionId, "Submission", 100));
        break;
      case "resetSubmissionField":
        result = await resetSubmissionField(
          owner,
          requiredString(body.submissionId, "Submission", 100),
          requiredString(body.fieldName, "Field", 80),
        );
        break;
      case "editStatusEvent": {
        const normalizedStatus = optionalString(body.normalizedStatus, 40);
        if (normalizedStatus && !isNormalizedStatus(normalizedStatus)) throw new Error("Invalid normalized status.");
        result = await editStatusEvent(owner, {
          eventId: requiredString(body.eventId, "Timeline event", 100),
          rawStatus: optionalString(body.rawStatus, 300),
          normalizedStatus: normalizedStatus ? normalizedStatus as NormalizedStatus : undefined,
          statusDate: optionalString(body.statusDate, 10),
          notes: optionalString(body.notes),
        });
        break;
      }
      case "resetStatusEventField":
        result = await resetStatusEventField(
          owner,
          requiredString(body.eventId, "Timeline event", 100),
          requiredString(body.fieldName, "Field", 80),
        );
        break;
      case "markNotificationsRead":
        result = await markNotificationsRead(owner, optionalString(body.notificationId, 100));
        break;
      case "createDeadline":
        id = await createDeadline(owner, {
          submissionId: requiredString(body.submissionId, "Submission", 100),
          dueDate: requiredString(body.dueDate, "Due date", 10),
          revisionType: optionalString(body.revisionType, 100),
          notes: optionalString(body.notes),
        });
        break;
      case "addCorrespondence":
        id = await addCorrespondence(owner, {
          submissionId: requiredString(body.submissionId, "Submission", 100),
          type: requiredString(body.type, "Message type", 80),
          subject: optionalString(body.subject, 300),
          sender: optionalString(body.sender, 300),
          body: requiredString(body.body, "Original message", 50_000),
        });
        break;
      case "recordFollowUp":
        result = await recordFollowUp(owner, {
          submissionId: requiredString(body.submissionId, "Submission", 100),
          sentDate: requiredString(body.sentDate, "Sent date", 10),
          eventId: optionalString(body.eventId, 160),
        });
        break;
      case "archiveSubmission":
        result = await archiveSubmission(owner, requiredString(body.submissionId, "Submission", 100));
        break;
      case "restoreSubmission":
        result = await setSubmissionArchived(owner, requiredString(body.submissionId, "Submission", 100), false);
        break;
      case "deleteSubmission":
        result = await deleteSubmission(owner, requiredString(body.submissionId, "Submission", 100));
        break;
      case "archiveManuscript":
        result = await setManuscriptArchived(owner, requiredString(body.manuscriptId, "Manuscript", 100), true);
        break;
      case "restoreManuscript":
        result = await setManuscriptArchived(owner, requiredString(body.manuscriptId, "Manuscript", 100), false);
        break;
      case "deleteManuscript":
        result = await deleteManuscript(owner, requiredString(body.manuscriptId, "Manuscript", 100));
        break;
      case "mergeManuscripts": {
        if (!Array.isArray(body.sourceManuscriptIds)) throw new Error("Select at least one source paper to merge.");
        const sourceManuscriptIds = body.sourceManuscriptIds.map((value) => requiredString(value, "Source paper", 100));
        result = await mergeManuscripts(
          owner,
          requiredString(body.targetManuscriptId, "Paper to keep", 100),
          sourceManuscriptIds,
        );
        break;
      }
      case "dismissDuplicateSuggestion":
        result = await dismissDuplicateSuggestion(
          owner,
          requiredString(body.manuscriptAId, "First paper", 100),
          requiredString(body.manuscriptBId, "Second paper", 100),
        );
        break;
      case "archiveJournal":
        result = await setJournalArchived(owner, requiredString(body.journalId, "Journal", 100), true);
        break;
      case "restoreJournal":
        result = await setJournalArchived(owner, requiredString(body.journalId, "Journal", 100), false);
        break;
      case "deleteJournal":
        result = await deleteJournal(owner, requiredString(body.journalId, "Journal", 100));
        break;
      case "checkTracking":
        result = await checkTrackingNow(owner, requiredString(body.submissionId, "Submission", 100));
        break;
      case "connectEditorialManager":
        result = await connectEditorialManagerCredential(owner, {
          loginUrl: requiredString(body.loginUrl, "Editorial Manager login URL", 2_048),
          username: requiredString(body.username, "Editorial Manager username", 200),
          password: requiredSecret(body.password, "Editorial Manager password", 500),
        });
        break;
      case "connectJournalPlatform": {
        const platform = requiredString(body.platform, "Journal platform", 40);
        if (platform === "editorial-manager") {
          result = await connectEditorialManagerCredential(owner, {
            loginUrl: requiredString(body.loginUrl, "Editorial Manager login URL", 2_048),
            username: requiredString(body.username, "Editorial Manager username", 200),
            password: requiredSecret(body.password, "Editorial Manager password", 500),
          });
        } else if (platform === "scholarone") {
          result = await connectScholarOneCredential(owner, {
            loginUrl: requiredString(body.loginUrl, "ScholarOne journal URL", 2_048),
            username: requiredString(body.username, "ScholarOne username", 200),
            password: requiredSecret(body.password, "ScholarOne password", 500),
          });
        } else if (platform === "snapp") {
          result = await connectSnappAccountCredential(owner, {
            trackingUrl: requiredString(body.trackingUrl, "Snapp direct URL", 2_048),
            email: requiredString(body.email, "Springer Nature account email", 320),
            password: requiredSecret(body.password, "Springer Nature password", 500),
            submissionId: optionalString(body.submissionId, 100),
          });
        } else {
          throw new Error("Unsupported journal connection platform.");
        }
        break;
      }
      case "configureTracking": {
        const mode = requiredString(body.mode, "Tracking mode", 40);
        if (mode !== "PUBLIC_URL" && mode !== "ACCOUNT_SESSION" && mode !== "MANUAL") throw new Error("Invalid tracking mode.");
        const intervalMinutes = Number(body.intervalMinutes);
        if (!Number.isInteger(intervalMinutes)) throw new Error("Invalid tracking interval.");
        result = await configureSubmissionTracking(owner, {
          submissionId: requiredString(body.submissionId, "Submission", 100),
          mode,
          intervalMinutes,
          credentialId: optionalString(body.credentialId, 100),
        });
        break;
      }
      case "saveSnappDirect":
        result = await connectSnappDirectCredential(owner, {
          trackingUrl: requiredString(body.trackingUrl, "Snapp direct URL", 2_048),
          submissionId: optionalString(body.submissionId, 100),
        });
        break;
      case "linkExternalSourceRecord":
        result = await linkExternalSourceRecord(owner,
          requiredString(body.recordId, "External record", 100),
          requiredString(body.manuscriptId, "Paper", 100),
          optionalString(body.submissionId, 100));
        break;
      case "disconnectTrackingCredential":
        result = await disconnectTrackingCredential(owner, requiredString(body.credentialId, "Tracking account", 100));
        break;
      case "syncEditorialManagerCredential":
        result = await syncEditorialManagerCredential(owner, requiredString(body.credentialId, "Tracking account", 100));
        break;
      case "syncTrackingCredential":
        result = await syncTrackingCredential(owner, requiredString(body.credentialId, "Tracking account or link", 100));
        break;
      case "importBrowserScan":
        result = await importBrowserScan(owner, body.scan);
        break;
      default:
        throw new Error("Invalid action.");
    }

    return Response.json({ ok: true, id, result });
  } catch (error) {
    return jsonError(error);
  }
}
