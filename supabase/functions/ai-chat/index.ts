// POST /ai-chat
// Body: { question: string, conversationId?: string }
// Returns a text/event-stream. Each event is one JSON line `data: {...}` (see ChatEvent in
// _shared/ai/chat.ts), plus `{ "type": "error", "code", "message" }` if something fails.
//
// The assistant is read-only. Reads use the user's own JWT, so Row Level Security applies to
// every tool. Messages are written with the service role, scoped by user_id, because the browser
// is not allowed to write assistant or tool turns.
import Anthropic from "npm:@anthropic-ai/sdk@1";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, fail } from "../_shared/cors.ts";
import { adminClient, getUser } from "../_shared/supabase.ts";
import { requireEnv } from "../_shared/env.ts";
import { type ChatEvent, type ChatStore, DEFAULT_MODEL, type MessagesStreamer, runChat } from "../_shared/ai/chat.ts";
import { supabaseRepo } from "../_shared/ai/repo.ts";
import { safeErrorForLog } from "../_shared/ai/privacy.ts";

const MAX_QUESTION_CHARS = 2000;
// GUESS: limits until pricing tiers exist. The doc's free tier is 20 questions a month, but
// payments are post-MVP, so this is a cost guard, not a paywall. Tune with env vars.
const MONTHLY_LIMIT = Number(Deno.env.get("AI_MONTHLY_QUESTION_LIMIT") ?? "200");
const PER_CONVERSATION_LIMIT = Number(Deno.env.get("AI_CONVERSATION_QUESTION_LIMIT") ?? "40");
const MODEL = Deno.env.get("AI_MODEL") ?? DEFAULT_MODEL;
const EFFORT = (Deno.env.get("AI_EFFORT") ?? "medium") as "low" | "medium" | "high";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function todayIn(timeZone: string): { today: string; weekday: string } {
  const now = new Date();
  const safeTz = (() => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
      return timeZone;
    } catch {
      return "America/New_York";
    }
  })();
  return {
    today: new Intl.DateTimeFormat("en-CA", { timeZone: safeTz }).format(now), // YYYY-MM-DD
    weekday: new Intl.DateTimeFormat("en-US", { timeZone: safeTz, weekday: "long" }).format(now),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return fail(req, 405, "method_not_allowed", "Use POST.");

  const user = await getUser(req);
  if (!user) return fail(req, 401, "unauthorized", "Please sign in again.");

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return fail(req, 503, "not_configured", "The assistant isn't available yet. Please try again later.");

  let body: { question?: unknown; conversationId?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail(req, 400, "bad_request", "Something went wrong. Please try again.");
  }
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) return fail(req, 400, "empty_question", "Type a question to get started.");
  if (question.length > MAX_QUESTION_CHARS) {
    return fail(req, 400, "question_too_long", "That's a long one. Try a shorter question.");
  }
  const requestedId = typeof body.conversationId === "string" ? body.conversationId : undefined;
  if (requestedId && !UUID_RE.test(requestedId)) return fail(req, 400, "bad_request", "That chat couldn't be found.");

  const admin = adminClient();

  // Monthly cap (user turns only; tool results are stored with role 'tool').
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const { count: monthCount, error: countErr } = await admin
    .from("ai_messages")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .eq("role", "user")
    .gte("created_at", monthStart.toISOString());
  if (countErr) return fail(req, 500, "server_error", "Something went wrong. Please try again.");
  if (MONTHLY_LIMIT > 0 && (monthCount ?? 0) >= MONTHLY_LIMIT) {
    return fail(req, 429, "monthly_limit", "You've reached this month's question limit. It resets on the 1st.");
  }

  // Conversation: reuse one the user owns, or start a new one.
  let conversationId: string;
  if (requestedId) {
    const { data: convo } = await admin
      .from("ai_conversations")
      .select("id")
      .eq("id", requestedId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!convo) return fail(req, 404, "not_found", "That chat couldn't be found.");
    const { count } = await admin
      .from("ai_messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", requestedId)
      .eq("user_id", user.id)
      .eq("role", "user");
    if (PER_CONVERSATION_LIMIT > 0 && (count ?? 0) >= PER_CONVERSATION_LIMIT) {
      return fail(req, 409, "conversation_full", "This chat is full. Start a new chat to keep going.");
    }
    conversationId = requestedId;
  } else {
    const { data: convo, error } = await admin
      .from("ai_conversations")
      .insert({ user_id: user.id, title: question.replace(/\s+/g, " ").slice(0, 80) })
      .select("id")
      .single();
    if (error || !convo) return fail(req, 500, "server_error", "Something went wrong. Please try again.");
    conversationId = convo.id;
  }

  const { data: profile } = await admin.from("profiles").select("timezone").eq("id", user.id).maybeSingle();
  const { today, weekday } = todayIn(profile?.timezone ?? "America/New_York");

  // Reads go through a client that carries the user's JWT, so RLS applies.
  const userDb = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: req.headers.get("Authorization")! } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const store: ChatStore = {
    async history() {
      const { data, error } = await admin
        .from("ai_messages")
        .select("role, content")
        .eq("conversation_id", conversationId)
        .eq("user_id", user.id)
        .order("created_at")
        .order("id");
      if (error) throw new Error("history read failed");
      return data ?? [];
    },
    async append(m) {
      const { data, error } = await admin
        .from("ai_messages")
        .insert({
          user_id: user.id,
          conversation_id: conversationId,
          role: m.role,
          content: m.content,
          citations: m.citations ?? [],
          model: m.model ?? null,
          input_tokens: m.inputTokens ?? null,
          output_tokens: m.outputTokens ?? null,
        })
        .select("id")
        .single();
      if (error || !data) throw new Error("message write failed");
      return data.id as string;
    },
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (e: ChatEvent | { type: "error"; code: string; message: string }) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          open = false; // client went away; keep running so the turn is saved
        }
      };
      send({ type: "conversation", id: conversationId });
      try {
        await runChat({
          anthropic: new Anthropic({ apiKey }) as unknown as MessagesStreamer,
          repo: supabaseRepo(userDb),
          store,
          question,
          today,
          weekday,
          model: MODEL,
          effort: EFFORT,
          emit: send,
        });
        await admin.from("ai_conversations").update({ updated_at: new Date().toISOString() })
          .eq("id", conversationId).eq("user_id", user.id);
      } catch (e) {
        // Log only the error's type and status, never prompts, answers or tool data.
        console.error("ai-chat failed", safeErrorForLog(e));
        const busy = e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError;
        send({
          type: "error",
          code: busy ? "busy" : "server_error",
          message: busy
            ? "The assistant is busy right now. Please try again in a minute."
            : "Something went wrong. Please try again.",
        });
      } finally {
        if (open) controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      ...corsHeaders(req),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
});
