import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildSync } from "esbuild";

type FakeSafeStorage = {
  isAsyncEncryptionAvailable: () => Promise<boolean>;
  encryptStringAsync: (value: string) => Promise<Buffer>;
  decryptStringAsync: (value: Buffer) => Promise<{ shouldReEncrypt: boolean; result: string }>;
};

const fakeHolder = globalThis as typeof globalThis & { __fakeSafeStorage?: FakeSafeStorage };

// Reversible stand-in for macOS Keychain encryption.
const workingStorage = (shouldReEncrypt = false): FakeSafeStorage => ({
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value) => Buffer.from(`enc:${value}`, "utf8"),
  decryptStringAsync: async (value) => {
    const text = value.toString("utf8");
    if (!text.startsWith("enc:")) throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString.");
    return { shouldReEncrypt, result: text.slice(4) };
  },
});

function loadSecureStorage(tempDir: string): typeof import("../main/secure-storage") {
  const electronStub = path.join(tempDir, "electron-stub.cjs");
  writeFileSync(electronStub, "module.exports = { safeStorage: new Proxy({}, { get: (_t, key) => globalThis.__fakeSafeStorage[key] }) };", "utf8");
  const outfile = path.join(tempDir, "secure-storage.cjs");
  buildSync({
    entryPoints: [path.resolve("desktop/main/secure-storage.ts")],
    outfile,
    bundle: true,
    platform: "node",
    format: "cjs",
    alias: { electron: electronStub },
    logLevel: "silent",
  });
  return createRequire(import.meta.url)(outfile);
}

test("a Keychain refusal leaves the encrypted key file untouched and lets startup continue without the key", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "iso-credential-key-"));
  try {
    const { loadOrCreateCredentialKey } = loadSecureStorage(tempDir);
    const dataDirectory = path.join(tempDir, "data");

    fakeHolder.__fakeSafeStorage = workingStorage();
    const created = await loadOrCreateCredentialKey(dataDirectory);
    assert.equal(created.status, "ready");
    const keyFile = path.join(dataDirectory, "secrets", "tracking-key.bin");
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);
    const original = readFileSync(keyFile);

    // The user chooses "Deny" on the Keychain prompt after an app update.
    fakeHolder.__fakeSafeStorage = {
      ...workingStorage(),
      decryptStringAsync: async () => { throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString."); },
    };
    const denied = await loadOrCreateCredentialKey(dataDirectory);
    assert.equal(denied.status, "locked");
    assert.equal(denied.key, null);
    assert.match(denied.status === "locked" ? denied.detail : "", /decrypting/);
    assert.deepEqual(readFileSync(keyFile), original, "the encrypted key must not be replaced while locked");

    // The next launch is granted access and recovers the same key.
    fakeHolder.__fakeSafeStorage = workingStorage();
    const recovered = await loadOrCreateCredentialKey(dataDirectory);
    assert.deepEqual(recovered, created);
  } finally {
    delete fakeHolder.__fakeSafeStorage;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("unavailable Keychain encryption on first run creates no key file and does not throw", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "iso-credential-key-"));
  try {
    const { loadOrCreateCredentialKey } = loadSecureStorage(tempDir);
    const dataDirectory = path.join(tempDir, "data");
    fakeHolder.__fakeSafeStorage = { ...workingStorage(), isAsyncEncryptionAvailable: async () => false };
    const result = await loadOrCreateCredentialKey(dataDirectory);
    assert.equal(result.status, "unavailable");
    assert.equal(result.key, null);
    assert.equal(existsSync(path.join(dataDirectory, "secrets", "tracking-key.bin")), false);
  } finally {
    delete fakeHolder.__fakeSafeStorage;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("a key flagged for re-encryption is rewritten and still returned", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "iso-credential-key-"));
  try {
    const { loadOrCreateCredentialKey } = loadSecureStorage(tempDir);
    const dataDirectory = path.join(tempDir, "data");
    mkdirSync(path.join(dataDirectory, "secrets"), { recursive: true });
    const keyFile = path.join(dataDirectory, "secrets", "tracking-key.bin");
    writeFileSync(keyFile, Buffer.from("enc:existing-key", "utf8"));
    let encryptCalls = 0;
    const storage = workingStorage(true);
    fakeHolder.__fakeSafeStorage = { ...storage, encryptStringAsync: async (value) => { encryptCalls += 1; return storage.encryptStringAsync(value); } };
    const result = await loadOrCreateCredentialKey(dataDirectory);
    assert.deepEqual(result, { status: "ready", key: "existing-key" });
    assert.equal(encryptCalls, 1);
  } finally {
    delete fakeHolder.__fakeSafeStorage;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Keychain refusal during first-run key encryption returns locked without writing a key file", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "iso-credential-key-"));
  try {
    const { loadOrCreateCredentialKey } = loadSecureStorage(tempDir);
    const dataDirectory = path.join(tempDir, "data");
    fakeHolder.__fakeSafeStorage = {
      ...workingStorage(),
      encryptStringAsync: async () => { throw new Error("User canceled Keychain access."); },
    };
    const result = await loadOrCreateCredentialKey(dataDirectory);
    assert.equal(result.status, "locked");
    assert.equal(result.key, null);
    assert.match(result.status === "locked" ? result.detail : "", /Keychain/i);
    assert.equal(existsSync(path.join(dataDirectory, "secrets", "tracking-key.bin")), false);
  } finally {
    delete fakeHolder.__fakeSafeStorage;
    rmSync(tempDir, { recursive: true, force: true });
  }
});
