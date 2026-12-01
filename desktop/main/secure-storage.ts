import { safeStorage } from "electron";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { APP_NAME } from "../../lib/branding";

export type CredentialKeyResult =
  | { status: "ready"; key: string }
  | { status: "locked" | "unavailable"; key: null; detail: string };

/**
 * Load the key that encrypts saved journal credentials, creating it on first
 * run. A Keychain refusal returns a non-ready result instead of throwing, so the
 * app can still open the local database; only saved credentials are affected.
 *
 * macOS asks again for Keychain access whenever the app's code signature
 * changes (every ad-hoc signed build). Choosing "Deny" makes decryption fail.
 * The encrypted key file is left untouched in that case, so a later launch
 * that is granted access decrypts it and every saved credential still works.
 */
export async function loadOrCreateCredentialKey(dataDirectory: string): Promise<CredentialKeyResult> {
  const secretsDirectory = path.join(dataDirectory, "secrets");
  const secretPath = path.join(secretsDirectory, "tracking-key.bin");
  await mkdir(secretsDirectory, { recursive: true, mode: 0o700 });
  let encrypted: Buffer | null = null;
  try {
    encrypted = await readFile(secretPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") throw error;
  }
  if (encrypted) {
    let decrypted: { shouldReEncrypt: boolean; result: string };
    try {
      decrypted = await safeStorage.decryptStringAsync(encrypted);
    } catch (error) {
      return { status: "locked", key: null, detail: error instanceof Error ? error.message : String(error) };
    }
    if (decrypted.shouldReEncrypt) {
      try {
        const refreshed = await safeStorage.encryptStringAsync(decrypted.result);
        await writeFile(secretPath, refreshed, { mode: 0o600 });
      } catch {
        // Keep the existing encrypted key file intact if refresh fails.
      }
    }
    return { status: "ready", key: decrypted.result };
  }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    return { status: "unavailable", key: null, detail: `macOS Keychain encryption is unavailable. ${APP_NAME} will not create local secrets without it.` };
  }
  const key = randomBytes(32).toString("base64");
  let freshEncrypted: Buffer;
  try {
    freshEncrypted = await safeStorage.encryptStringAsync(key);
  } catch (error) {
    return { status: "locked", key: null, detail: error instanceof Error ? error.message : String(error) };
  }
  await writeFile(secretPath, freshEncrypted, { mode: 0o600 });
  return { status: "ready", key };
}

export async function encryptPlatformCredentials(username: string, password: string): Promise<Buffer> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error("macOS Keychain encryption is unavailable.");
  return safeStorage.encryptStringAsync(JSON.stringify({ username, password }));
}

export async function decryptPlatformCredentials(ciphertext: Buffer): Promise<{ username: string; password: string }> {
  const decrypted = await safeStorage.decryptStringAsync(ciphertext);
  const parsed = JSON.parse(decrypted.result) as { username?: unknown; password?: unknown };
  if (typeof parsed.username !== "string" || typeof parsed.password !== "string") throw new Error("The saved account credentials are invalid.");
  return { username: parsed.username, password: parsed.password };
}
