const VERSION = "v1";

export async function encryptSecret(value: unknown, base64Key: string): Promise<string> {
  const keyBytes = decodeKey(base64Key);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", keyBytes, "AES-GCM", false, ["encrypt"]);
  const plaintext = new TextEncoder().encode(JSON.stringify(value));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
  return `${VERSION}.${base64Url(iv)}.${base64Url(new Uint8Array(encrypted))}`;
}

export async function decryptSecret<T>(ciphertext: string, base64Key: string): Promise<T> {
  const [version, ivValue, encryptedValue] = ciphertext.split(".");
  if (version !== VERSION || !ivValue || !encryptedValue) throw new Error("Encrypted credential format is invalid.");
  const key = await crypto.subtle.importKey("raw", decodeKey(base64Key), "AES-GCM", false, ["decrypt"]);
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64UrlDecode(ivValue) },
      key,
      base64UrlDecode(encryptedValue),
    );
    return JSON.parse(new TextDecoder().decode(plaintext)) as T;
  } catch {
    throw new Error("The saved journal session could not be decrypted. Reconnect the account.");
  }
}

function decodeKey(value: string): Uint8Array<ArrayBuffer> {
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = decodeBase64(atob(value)); }
  catch { throw new Error("Credential encryption key is invalid."); }
  if (bytes.length !== 32) throw new Error("Credential encryption key must contain 32 bytes.");
  return bytes;
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return decodeBase64(atob(normalized));
}

function decodeBase64(binary: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
