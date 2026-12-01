import assert from "node:assert/strict";
import test from "node:test";
import { remapImportedUserReference } from "../lib/server/import-identity";

test("backup user references follow the owner across App and website identities", () => {
  assert.equal(remapImportedUserReference("local-owner", "local-owner", "site-owner"), "site-owner");
  assert.equal(remapImportedUserReference("another-user", "local-owner", "site-owner"), null);
  assert.equal(remapImportedUserReference(null, "local-owner", "site-owner"), null);
});
