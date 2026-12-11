// Verifies Plaid webhooks: the Plaid-Verification header is an ES256 JWT whose payload carries
// the SHA-256 of the raw body. See https://plaid.com/docs/api/webhooks/webhook-verification/
import { decodeProtectedHeader, importJWK, jwtVerify, type JWK } from "npm:jose@5";
import { plaidPost } from "./plaid.ts";

const keyCache = new Map<string, JWK>();

async function getKey(kid: string): Promise<JWK | null> {
  const cached = keyCache.get(kid);
  if (cached) return cached;
  const res = await plaidPost<{ key: JWK & { expired_at: number | null } }>("/webhook_verification_key/get", { key_id: kid });
  if (res.key.expired_at) return null;
  keyCache.set(kid, res.key);
  return res.key;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyPlaidWebhook(rawBody: string, jwt: string | null): Promise<boolean> {
  if (!jwt) return false;
  try {
    const header = decodeProtectedHeader(jwt);
    if (header.alg !== "ES256" || !header.kid) return false;
    const jwk = await getKey(header.kid);
    if (!jwk) return false;
    const key = await importJWK(jwk, "ES256");
    const { payload } = await jwtVerify(jwt, key, { algorithms: ["ES256"], maxTokenAge: "5 min" });
    const claimed = payload.request_body_sha256;
    return typeof claimed === "string" && safeEqual(claimed, await sha256Hex(rawBody));
  } catch {
    return false;
  }
}
