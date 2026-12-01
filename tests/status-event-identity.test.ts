import assert from "node:assert/strict";
import test from "node:test";
import { sameJournalWorkflowEvent } from "../lib/status-event-identity";

const jul20 = Date.parse("2026-07-20T12:00:00Z") / 1000;
const jul21 = Date.parse("2026-07-21T12:00:00Z") / 1000;

test("repeated detection metadata does not define a new workflow event", () => {
  assert.equal(sameJournalWorkflowEvent(
    { rawStatus: "In Review", normalizedStatus: "UNDER_REVIEW", statusAt: jul20, manualDate: false },
    { rawStatus: "  in review ", normalizedStatus: "UNDER_REVIEW", statusAt: jul20 + 3600, manualDate: false },
  ), true);
});

test("journal dates can upgrade an undated automatic observation", () => {
  assert.equal(sameJournalWorkflowEvent(
    { rawStatus: "In Review", normalizedStatus: "UNDER_REVIEW", statusAt: null, manualDate: false },
    { rawStatus: "In Review", normalizedStatus: "UNDER_REVIEW", statusAt: jul20, manualDate: false },
  ), true);
});

test("distinct explicit dates and distinct raw workflow stages remain separate", () => {
  assert.equal(sameJournalWorkflowEvent(
    { rawStatus: "In Review", normalizedStatus: "UNDER_REVIEW", statusAt: jul20, manualDate: false },
    { rawStatus: "In Review", normalizedStatus: "UNDER_REVIEW", statusAt: jul21, manualDate: false },
  ), false);
  assert.equal(sameJournalWorkflowEvent(
    { rawStatus: "Major Revision", normalizedStatus: "MAJOR_REVISION", statusAt: jul20, manualDate: false },
    { rawStatus: "Re-review after Major Revision", normalizedStatus: "UNDER_REVIEW", statusAt: jul20, manualDate: false },
  ), false);
});

test("an undated manual event is not silently assigned an automatic date", () => {
  assert.equal(sameJournalWorkflowEvent(
    { rawStatus: "In Review", normalizedStatus: "UNDER_REVIEW", statusAt: null, manualDate: true },
    { rawStatus: "In Review", normalizedStatus: "UNDER_REVIEW", statusAt: jul20, manualDate: false },
  ), false);
});

test("Research Square aliases reconcile with the same dated journal event", () => {
  assert.equal(sameJournalWorkflowEvent(
    { rawStatus: "First reviewer(s) invited", normalizedStatus: "REVIEWER_INVITATION", statusAt: jul20, manualDate: false, source: "SNAPP_ACCOUNT" },
    { rawStatus: "Reviewers invited", normalizedStatus: "REVIEWER_INVITATION", statusAt: jul20, manualDate: false, source: "RESEARCH_SQUARE" },
  ), true);
});

test("a manually corrected event absorbs later observations without losing the correction", () => {
  assert.equal(sameJournalWorkflowEvent(
    { rawStatus: "User-corrected review wording", normalizedStatus: "UNDER_REVIEW", statusAt: jul20, manualDate: true, manualCorrection: true },
    { rawStatus: "In Review", normalizedStatus: "UNDER_REVIEW", statusAt: jul20, manualDate: false, source: "SCHOLARONE_IMPORT" },
  ), true);
});
