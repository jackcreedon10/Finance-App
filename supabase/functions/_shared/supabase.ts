import { createClient, type SupabaseClient, type User } from "npm:@supabase/supabase-js@2";
import { requireEnv } from "./env.ts";

let admin: SupabaseClient | null = null;

/** Service-role client. Server only. Bypasses RLS, so every query must filter by user_id itself. */
export function adminClient(): SupabaseClient {
  admin ??= createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return admin;
}

/** Resolve the signed-in user from the request's bearer token, or null. */
export async function getUser(req: Request): Promise<User | null> {
  const auth = req.headers.get("Authorization") ?? "";
  const token = auth.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await adminClient().auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}
