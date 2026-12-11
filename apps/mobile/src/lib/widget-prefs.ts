import { supabase } from "./supabase";
import { normalizePrefs, type WidgetPrefs } from "./widgets";

// Widget order and visibility live on the person's own profile row (Row Level Security applies).

// Home listens here so it updates the moment a change is made in the edit sheet (a modal over
// the tabs doesn't refocus Home when it closes).
type Listener = (prefs: WidgetPrefs) => void;
const listeners = new Set<Listener>();
export function onWidgetPrefsChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function announceWidgetPrefs(prefs: WidgetPrefs): void {
  const clean = normalizePrefs(prefs);
  listeners.forEach((fn) => fn(clean));
}

export async function loadWidgetPrefs(): Promise<WidgetPrefs> {
  const { data: auth } = await supabase.auth.getUser();
  const { data, error } = await supabase.from("profiles").select("home_widgets").eq("id", auth.user?.id ?? "").maybeSingle();
  if (error) throw new Error(error.message);
  return normalizePrefs(data?.home_widgets);
}

export async function saveWidgetPrefs(prefs: WidgetPrefs): Promise<void> {
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase
    .from("profiles")
    .update({ home_widgets: normalizePrefs(prefs) })
    .eq("id", auth.user?.id ?? "");
  if (error) throw new Error(error.message);
}
