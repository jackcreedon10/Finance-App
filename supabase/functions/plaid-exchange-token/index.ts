// POST /plaid-exchange-token
// Body, one of:
//   Web (Plaid Link onSuccess):
//     { publicToken: string, consentId: string, institution: { id, name } | null, accounts: { mask }[] }
//   iPhone (Hosted Link, after the in-app browser closes):
//     { linkToken: string, consentId: string }
//     The server reads the result with /link/token/get, so the phone never handles a public token.
// Exchanges the public token, encrypts and stores the access token, saves accounts, and
// starts the first transactions sync in the background.
// Returns: { itemId, institutionName, accounts: [...] }  -- never the access token.
//          Hosted Link not finished yet: 202 { pending: true }
import { corsHeaders, fail, json } from "../_shared/cors.ts";
import { adminClient, getUser } from "../_shared/supabase.ts";
import { PlaidError } from "../_shared/plaid.ts";
import { DuplicateItemError, getHostedLinkResult, linkItem, runInBackground, sha256Hex, type LinkInput } from "../_shared/link-item.ts";

const CONSENT_MAX_AGE_MS = 60 * 60 * 1000; // Link tokens live 4h; consent must be from this session.

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "Use POST.");

  const user = await getUser(req);
  if (!user) return fail(req, 401, "unauthorized", "Please sign in again.");

  let body: {
    publicToken?: string;
    linkToken?: string;
    consentId?: string;
    institution?: { id?: string; name?: string } | null;
    accounts?: { mask?: string | null }[];
  };
  try {
    body = await req.json();
  } catch {
    return fail(req, 400, "bad_request", "Something went wrong. Please try again.");
  }
  if ((!body.publicToken && !body.linkToken) || !body.consentId) {
    return fail(req, 400, "bad_request", "Something went wrong. Please try again.");
  }

  const db = adminClient();
  const { data: consent } = await db
    .from("linking_consents")
    .select("id, consented_at, link_token_sha256")
    .eq("id", body.consentId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!consent || Date.now() - new Date(consent.consented_at).getTime() > CONSENT_MAX_AGE_MS) {
    return fail(req, 400, "consent_required", "Please review and agree to how we use your data before linking.");
  }

  try {
    let input: LinkInput;
    if (body.linkToken) {
      // The link token must be the one we issued to this user with this consent.
      if (!consent.link_token_sha256 || consent.link_token_sha256 !== (await sha256Hex(body.linkToken))) {
        return fail(req, 400, "bad_request", "Something went wrong. Please try again.");
      }
      const result = await getHostedLinkResult(body.linkToken);
      if (!result) return json(req, { pending: true }, 202);
      input = { userId: user.id, consentId: consent.id, ...result };
    } else {
      input = {
        userId: user.id,
        consentId: consent.id,
        publicToken: body.publicToken!,
        institution: body.institution ? { id: body.institution.id ?? null, name: body.institution.name ?? null } : null,
        accounts: (body.accounts ?? []).map((a) => ({ mask: a.mask ?? null })),
      };
    }

    const linked = await linkItem(input);
    await runInBackground(linked.firstSync);
    return json(req, { itemId: linked.itemId, institutionName: linked.institutionName, accounts: linked.accounts });
  } catch (e) {
    if (e instanceof DuplicateItemError) return fail(req, 409, "duplicate_item", `You've already linked ${e.message}. You're all set.`);
    if (e instanceof PlaidError) return fail(req, 502, "plaid_error", "We couldn't finish linking your bank. Please try again.");
    console.error("plaid-exchange-token", e instanceof Error ? e.message : e);
    return fail(req, 500, "server_error", "Something went wrong. Please try again.");
  }
});
