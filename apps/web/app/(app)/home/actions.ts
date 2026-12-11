"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Hide an alert. RLS and column grants only let users set dismissed_at on their own alerts. */
export async function dismissAlert(formData: FormData): Promise<void> {
  const id = formData.get("alertId");
  if (typeof id !== "string" || !UUID.test(id)) return;
  const supabase = await createClient();
  await supabase.from("alerts").update({ dismissed_at: new Date().toISOString() }).eq("id", id);
  revalidatePath("/home");
}
