// Client for the ai-chat Edge Function, which streams server-sent events. Same contract as
// apps/web/lib/ask-api.ts. expo/fetch is used because it can stream a response body on iOS.
// The Anthropic key lives only in the Edge Function; the phone sends the user's session token.
import { fetch } from "expo/fetch";
import { askCopy } from "@finance/copy";
import { supabase, SUPABASE_KEY, SUPABASE_URL } from "./supabase";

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
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new AskError("unauthorized", askCopy.signedOut);

  let res: Awaited<ReturnType<typeof fetch>>;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/ai-chat`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_KEY,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({ question: args.question, conversationId: args.conversationId }),
      signal: args.signal,
    });
  } catch (e) {
    if (args.signal?.aborted) throw e;
    throw new AskError("network", askCopy.errorGeneric);
  }

  if (!res.ok || !res.body) {
    const payload = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new AskError(payload?.error?.code ?? "unknown", payload?.error?.message ?? askCopy.errorGeneric);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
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
