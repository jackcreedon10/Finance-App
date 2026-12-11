// AES-256-GCM encryption for Plaid access tokens.
//
// Keys live in Edge Function secrets as base64-encoded 32-byte values:
//   PLAID_TOKEN_KEY_V1, PLAID_TOKEN_KEY_V2, ...  and  PLAID_TOKEN_KEY_CURRENT=1
// Each ciphertext records its key_version so keys can be rotated without downtime.
// The plaid_items.id is bound as additional authenticated data, so a ciphertext copied
// onto another row will not decrypt.
//
// GUESS: the context doc asks for a key management service. Env-held keys are the v1;
// moving the key to AWS KMS / GCP KMS (envelope encryption) only changes loadKey().

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64encode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function b64decode(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export type KeyLookup = (version: number) => string | undefined;

const envLookup: KeyLookup = (v) => Deno.env.get(`PLAID_TOKEN_KEY_V${v}`);

async function loadKey(version: number, lookup: KeyLookup): Promise<CryptoKey> {
  const raw = lookup(version);
  if (!raw) throw new Error(`Token key version ${version} is not configured`);
  const bytes = b64decode(raw);
  if (bytes.length !== 32) throw new Error(`Token key version ${version} must be 32 bytes`);
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export function currentKeyVersion(): number {
  const v = Number(Deno.env.get("PLAID_TOKEN_KEY_CURRENT") ?? "1");
  if (!Number.isInteger(v) || v < 1) throw new Error("PLAID_TOKEN_KEY_CURRENT must be a positive integer");
  return v;
}

export interface Sealed {
  ciphertextB64: string;
  ivB64: string;
  keyVersion: number;
}

export async function sealToken(
  plaintext: string,
  itemId: string,
  keyVersion = currentKeyVersion(),
  lookup: KeyLookup = envLookup,
): Promise<Sealed> {
  const key = await loadKey(keyVersion, lookup);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(itemId) },
    key,
    enc.encode(plaintext),
  );
  return { ciphertextB64: b64encode(new Uint8Array(ct)), ivB64: b64encode(iv), keyVersion };
}

export async function openToken(sealed: Sealed, itemId: string, lookup: KeyLookup = envLookup): Promise<string> {
  const key = await loadKey(sealed.keyVersion, lookup);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64decode(sealed.ivB64), additionalData: enc.encode(itemId) },
    key,
    b64decode(sealed.ciphertextB64),
  );
  return dec.decode(pt);
}
