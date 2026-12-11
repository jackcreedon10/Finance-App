import { assert, assertEquals, assertNotEquals, assertRejects } from "jsr:@std/assert@1";
import { b64encode, openToken, sealToken, type KeyLookup } from "../_shared/crypto.ts";

const k1 = b64encode(crypto.getRandomValues(new Uint8Array(32)));
const k2 = b64encode(crypto.getRandomValues(new Uint8Array(32)));
const keys: KeyLookup = (v) => ({ 1: k1, 2: k2 } as Record<number, string>)[v];
const token = "access-sandbox-00000000-0000-0000-0000-000000000000"; // fixture, not a real token
const itemA = "11111111-1111-1111-1111-111111111111";
const itemB = "22222222-2222-2222-2222-222222222222";

Deno.test("round trip", async () => {
  const sealed = await sealToken(token, itemA, 1, keys);
  assertEquals(await openToken(sealed, itemA, keys), token);
  assert(!sealed.ciphertextB64.includes("access-sandbox"));
});

Deno.test("fresh IV every time", async () => {
  const a = await sealToken(token, itemA, 1, keys);
  const b = await sealToken(token, itemA, 1, keys);
  assertNotEquals(a.ivB64, b.ivB64);
  assertNotEquals(a.ciphertextB64, b.ciphertextB64);
});

Deno.test("ciphertext moved to another item does not decrypt", async () => {
  const sealed = await sealToken(token, itemA, 1, keys);
  await assertRejects(() => openToken(sealed, itemB, keys));
});

Deno.test("tampered ciphertext does not decrypt", async () => {
  const sealed = await sealToken(token, itemA, 1, keys);
  const bytes = Uint8Array.from(atob(sealed.ciphertextB64), (c) => c.charCodeAt(0));
  bytes[0] ^= 1;
  await assertRejects(() => openToken({ ...sealed, ciphertextB64: b64encode(bytes) }, itemA, keys));
});

Deno.test("key rotation: old version still opens, wrong version fails", async () => {
  const old = await sealToken(token, itemA, 1, keys);
  const fresh = await sealToken(token, itemA, 2, keys);
  assertEquals(await openToken(old, itemA, keys), token);
  assertEquals(await openToken(fresh, itemA, keys), token);
  await assertRejects(() => openToken({ ...old, keyVersion: 2 }, itemA, keys));
  await assertRejects(() => openToken({ ...old, keyVersion: 3 }, itemA, keys), Error, "not configured");
});

Deno.test("rejects short keys", async () => {
  const bad: KeyLookup = () => b64encode(new Uint8Array(16));
  await assertRejects(() => sealToken(token, itemA, 1, bad), Error, "32 bytes");
});

Deno.test("mask is trimmed to the last 4 letters or digits", async () => {
  Deno.env.set("SUPABASE_URL", "http://localhost:54321");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test");
  const { cleanMask } = await import("../_shared/accounts.ts");
  assertEquals(cleanMask("0000"), "0000");
  assertEquals(cleanMask("x-12345"), "2345");
  assertEquals(cleanMask("--"), null);
  assertEquals(cleanMask(null), null);
});
