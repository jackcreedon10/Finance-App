// Browser-side client for the ai-chat Edge Function. It streams server-sent events.
// supabase.functions.invoke() buffers the whole response, so this uses fetch directly with the
// user's session token. The Anthropic key never reaches the browser.
import { createClient } from "@/lib/supabase/client";

export type Citation = { type: "transaction" | "account" | "recurring_item" | "goal" | "budget"; id: string };

export type AskEvent =
  | { type: "conversation"; id: string }
  | { type: "status"; text: string }
  | { type: "text"; delta: string }
  | { type: "final"; messageId: string; text: string; citations: Citation[] }
  | { type: "notice"; code: string; text: string }
  | { type: "error"; code: string; message: string };

export class AskError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export async function ask(args: {
  question: string;
  conversationId?: string;
  onEvent: (e: AskEvent) => void;
  signal?: AbortSignal;
}): Promise<void> {
  const supabase = createClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new AskError("unauthorized", "Please sign in again.");

  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/ai-chat`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ question: args.question, conversationId: args.conversationId }),
    signal: args.signal,
  });

  if (!res.ok || !res.body) {
    const payload = await res.json().catch(() => null);
    throw new AskError(payload?.error?.code ?? "unknown", payload?.error?.message ?? "Something went wrong. Please try again.");
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let sep: number;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const chunk = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      for (const line of chunk.split("\n")) {
        if (!line.startsWith("data: ")) continue;
        try {
          args.onEvent(JSON.parse(line.slice(6)) as AskEvent);
        } catch {
          // Ignore a malformed line rather than breaking the whole answer.
        }
      }
    }
  }
}
