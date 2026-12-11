import { AppState } from "react-native";
import { createClient } from "@supabase/supabase-js";
import { secureStorage } from "./secure-storage";

// Browser-safe values only: the project URL and the publishable (anon) key. Row Level Security
// decides what each signed-in user can read. Secrets (Plaid, Anthropic) stay in Edge Functions.
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY ?? "";

export const isConfigured = SUPABASE_URL !== "" && SUPABASE_KEY !== "";

export const supabase = createClient(SUPABASE_URL || "http://localhost", SUPABASE_KEY || "missing", {
  auth: {
    storage: secureStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Only refresh the session while the app is on screen.
AppState.addEventListener("change", (state) => {
  if (state === "active") supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});
