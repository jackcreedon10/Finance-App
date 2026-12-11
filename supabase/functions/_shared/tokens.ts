import { adminClient } from "./supabase.ts";
import { openToken, sealToken } from "./crypto.ts";

export async function storeAccessToken(itemId: string, accessToken: string): Promise<void> {
  const sealed = await sealToken(accessToken, itemId);
  const { error } = await adminClient().rpc("put_plaid_secret", {
    p_item_id: itemId,
    p_ciphertext_b64: sealed.ciphertextB64,
    p_iv_b64: sealed.ivB64,
    p_key_version: sealed.keyVersion,
  });
  if (error) throw error;
}

/** Decrypt an item's access token. Call only inside Edge Functions; never return it to a client. */
export async function loadAccessToken(itemId: string): Promise<string> {
  const { data, error } = await adminClient().rpc("get_plaid_secret", { p_item_id: itemId });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) throw new Error("No access token stored for this item");
  return openToken({ ciphertextB64: row.ciphertext_b64, ivB64: row.iv_b64, keyVersion: row.key_version }, itemId);
}
