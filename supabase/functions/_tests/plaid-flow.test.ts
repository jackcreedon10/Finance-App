// Tests with a stubbed fetch: no network, no real Plaid credentials. All ids are fixtures.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { exportJWK, generateKeyPair, SignJWT } from "npm:jose@5";

Deno.env.set("PLAID_CLIENT_ID", "test-client");
Deno.env.set("PLAID_SECRET", "test-secret");
Deno.env.set("PLAID_ENV", "sandbox");
Deno.env.set("SUPABASE_URL", "http://localhost:54321");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test");

const { pullAll } = await import("../_shared/sync.ts");
const { verifyPlaidWebhook } = await import("../_shared/webhook-verify.ts");

type Handler = (path: string, body: Record<string, unknown>) => { status?: number; json: unknown };
function stubFetch(handler: Handler) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url);
    const r = handler(url.pathname, JSON.parse(String(init?.body ?? "{}")));
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as typeof fetch;
  return () => (globalThis.fetch = original);
}

const txn = (id: string) => ({
  transaction_id: id, account_id: "acc_1", amount: 12.5, iso_currency_code: "USD", unofficial_currency_code: null,
  date: "2026-12-01", authorized_date: null, name: "Coffee", merchant_name: "Cafe", pending: false,
  pending_transaction_id: null, personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_COFFEE" },
});
const page = (added: string[], next: string, has_more: boolean) => ({
  added: added.map(txn), modified: [], removed: [], accounts: [], next_cursor: next, has_more,
});

Deno.test("sync pages until has_more is false and keeps the last cursor", async () => {
  const seen: (string | undefined)[] = [];
  const restore = stubFetch((_p, body) => {
    seen.push(body.cursor as string | undefined);
    return { json: body.cursor === "c1" ? page(["t2"], "c2", false) : page(["t1"], "c1", true) };
  });
  try {
    const out = await pullAll("access-fixture", undefined);
    assertEquals(out.added.map((t) => t.transaction_id), ["t1", "t2"]);
    assertEquals(out.nextCursor, "c2");
    assertEquals(seen, [undefined, "c1"]);
  } finally {
    restore();
  }
});

Deno.test("sync restarts from the starting cursor after a mutation-during-pagination error", async () => {
  let calls = 0;
  const seen: (string | undefined)[] = [];
  const restore = stubFetch((_p, body) => {
    calls++;
    seen.push(body.cursor as string | undefined);
    if (calls === 2) {
      return { status: 400, json: { error_type: "TRANSACTIONS_ERROR", error_code: "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION", error_message: "x" } };
    }
    return { json: body.cursor === "c1" ? page(["t2"], "c2", false) : page(["t1"], "c1", true) };
  });
  try {
    const out = await pullAll("access-fixture", "start");
    assertEquals(seen, ["start", "c1", "start", "c1"]);
    assertEquals(out.added.map((t) => t.transaction_id), ["t1", "t2"]); // no duplicates from the failed pass
  } finally {
    restore();
  }
});

Deno.test("sync reports not ready with an empty cursor", async () => {
  const restore = stubFetch(() => ({ json: page([], "", false) }));
  try {
    assertEquals((await pullAll("access-fixture", undefined)).nextCursor, "");
  } finally {
    restore();
  }
});

Deno.test("sync surfaces item errors", async () => {
  const restore = stubFetch(() => ({ status: 400, json: { error_type: "ITEM_ERROR", error_code: "ITEM_LOGIN_REQUIRED", error_message: "x" } }));
  try {
    await assertRejects(() => pullAll("access-fixture", undefined));
  } finally {
    restore();
  }
});

// ---- Webhook signature ----
const { publicKey, privateKey } = await generateKeyPair("ES256");
const jwk = { ...(await exportJWK(publicKey)), kid: "kid-1", alg: "ES256", use: "sig", expired_at: null };
async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sign(body: string, iatOffset = 0) {
  return await new SignJWT({ request_body_sha256: await sha256Hex(body) })
    .setProtectedHeader({ alg: "ES256", kid: "kid-1", typ: "JWT" })
    .setIssuedAt(Math.floor(Date.now() / 1000) + iatOffset)
    .sign(privateKey);
}

Deno.test("webhook signature: valid, tampered, stale, missing", async () => {
  const restore = stubFetch(() => ({ json: { key: jwk } }));
  try {
    const body = JSON.stringify({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: "item-fixture" });
    assert(await verifyPlaidWebhook(body, await sign(body)));
    assert(!(await verifyPlaidWebhook(body.replace("item-fixture", "item-other"), await sign(body))));
    assert(!(await verifyPlaidWebhook(body, await sign(body, -600))));
    assert(!(await verifyPlaidWebhook(body, null)));
  } finally {
    restore();
  }
});

Deno.test("hosted link: reads the newest finished session, falls back to on_success, null while pending", async () => {
  const { parseHostedLinkResult } = await import("../_shared/link-item.ts");
  assertEquals(parseHostedLinkResult({ link_sessions: [{ finished_at: null, results: null }] }), null);
  assertEquals(parseHostedLinkResult({}), null);

  const out = parseHostedLinkResult({
    link_sessions: [
      { results: { item_add_results: [{ public_token: "public-old", accounts: [], institution: null }] } },
      {
        results: {
          item_add_results: [{
            public_token: "public-new",
            accounts: [{ mask: "0000" }, { mask: null }],
            institution: { name: "First Platypus Bank", institution_id: "ins_109508" },
          }],
        },
      },
    ],
  });
  assertEquals(out, {
    publicToken: "public-new",
    institution: { id: "ins_109508", name: "First Platypus Bank" },
    accounts: [{ mask: "0000" }, { mask: null }],
  });

  const legacy = parseHostedLinkResult({
    link_sessions: [{ on_success: { public_token: "public-legacy", metadata: { accounts: [{ mask: "1111" }] } } }],
  });
  assertEquals(legacy, { publicToken: "public-legacy", institution: null, accounts: [{ mask: "1111" }] });
});

Deno.test("hosted link: link token hash is stable hex", async () => {
  const { sha256Hex } = await import("../_shared/link-item.ts");
  const h = await sha256Hex("link-sandbox-fixture");
  assert(/^[0-9a-f]{64}$/.test(h));
  assertEquals(h, await sha256Hex("link-sandbox-fixture"));
});
