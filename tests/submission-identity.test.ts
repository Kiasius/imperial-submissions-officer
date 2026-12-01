import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalPlatformManuscriptId,
  paperTitleSimilarity,
  normalizePaperTitle,
  platformSubmissionIdentity,
  samePlatformSubmissionId,
  scholarOneRevisionNumber,
} from "../lib/submission-identity";

test("ScholarOne revision suffixes retain one platform manuscript identity", () => {
  assert.equal(canonicalPlatformManuscriptId("scholarone", "DEMO-26-1001.R1"), "DEMO-26-1001");
  assert.equal(canonicalPlatformManuscriptId("scholarone", "DEMO-26-1001-R2"), "DEMO-26-1001");
  assert.equal(scholarOneRevisionNumber("DEMO-26-1001.R3"), 3);
  assert.equal(platformSubmissionIdentity("scholarone", "demo_s1", "DEMO-26-1001.R1"), "scholarone:demo_s1:demo-26-1001");
});

test("a forced ScholarOne scan target matches only its own revision family", () => {
  assert.equal(samePlatformSubmissionId("scholarone", "DEMO-26-1001.R1", "DEMO-26-1001"), true);
  assert.equal(samePlatformSubmissionId("scholarone", "DEMO-26-1002", "DEMO-26-1001"), false);
});

test("zero-width layout characters do not split a paper identity", () => {
  assert.equal(normalizePaperTitle("as an\u200BInstitutional Package"), normalizePaperTitle("as anInstitutional Package"));
  assert.equal(paperTitleSimilarity(
    "Institutional Review Cycles as an\u200BOrganizational Framework in Academic Research",
    "Institutional Review Cycles as anOrganizational Framework in Academic Research",
  ), 1);
});

test("cross-journal similarity is evidence for a suggestion, not a submission key", () => {
  assert.equal(paperTitleSimilarity("Signal Filtering in Scholarly Communication", "Signal Filtering in Scholarly Communication"), 1);
  assert.ok(paperTitleSimilarity("Signal Filtering in Scholarly Communication", "Signal Filtering in Scholarly Communication: A Study") > 0.7);
  assert.notEqual(platformSubmissionIdentity("scholarone", "journal-a", "A-123"), platformSubmissionIdentity("scholarone", "journal-b", "A-123"));
});

test("centralized publisher accounts keep separate submission identities", () => {
  const first = platformSubmissionIdentity("taylor-francis", "rp.tandfonline.com/submission-portal/account-a", "TF-1001");
  const second = platformSubmissionIdentity("taylor-francis", "rp.tandfonline.com/submission-portal/account-b", "TF-1001");
  assert.notEqual(first, second);
});
