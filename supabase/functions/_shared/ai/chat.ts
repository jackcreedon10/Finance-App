// The chat loop: send the conversation to Claude, run the read-only tools it asks for, repeat
// until it answers. Everything external (Claude, data, storage) is injected so it can be tested
// without network access.
import type Anthropic from "npm:@anthropic-ai/sdk@1";
import { SYSTEM_PROMPT, turnContext } from "./prompt.ts";
import { type Citation, runTool, TOOL_DEFINITIONS, TOOL_STATUS } from "./tools.ts";
import type { Repo } from "./repo.ts";

type BetaMessage = Anthropic.Beta.BetaMessage;
type BetaMessageParam = Anthropic.Beta.BetaMessageParam;
type BetaContentBlock = Anthropic.Beta.BetaContentBlock;
type BlockParams = Anthropic.Beta.BetaContentBlockParam[];

export const DEFAULT_MODEL = "claude-opus-5-5";
const MAX_STEPS = 8; // model calls per question
const MAX_TOKENS = 16000;
const MAX_CITATIONS = 200;

export type ChatEvent =
  | { type: "conversation"; id: string }
  | { type: "status"; text: string }
  | { type: "text"; delta: string }
  /** Authoritative final answer text; replaces whatever streamed. */
  | { type: "final"; messageId: string; text: string; citations: Citation[] }
  | { type: "notice"; code: "refused" | "too_long" | "too_many_steps"; text: string };

export const NOTICES = {
  refused: "I can't help with that one. I can answer questions about your accounts, spending, bills and goals.",
  too_long: "That answer ran long, so I stopped. Try asking a narrower question.",
  too_many_steps: "That took more steps than I can do at once. Try breaking it into smaller questions.",
} as const;

export interface StoredMessage {
  role: "user" | "assistant" | "tool";
  content: unknown;
}

export interface ChatStore {
  history(): Promise<StoredMessage[]>;
  append(m: {
    role: "user" | "assistant" | "tool";
    content: unknown;
    citations?: Citation[];
    model?: string;
    inputTokens?: number;
    outputTokens?: number;
  }): Promise<string>;
}

/** The slice of the Anthropic SDK we use, so tests can pass a fake. */
export interface MessagesStreamer {
  beta: {
    messages: {
      stream(params: Record<string, unknown>): {
        on(event: "text", cb: (delta: string) => void): unknown;
        finalMessage(): Promise<BetaMessage>;
      };
    };
  };
}

export interface ChatOptions {
  anthropic: MessagesStreamer;
  repo: Repo;
  store: ChatStore;
  question: string;
  today: string;
  weekday: string;
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  emit(e: ChatEvent): void;
}

/** Stored rows back to API messages. Tool results are stored as role "tool" and sent as "user". */
export function toApiMessages(rows: StoredMessage[]): BetaMessageParam[] {
  return rows.map((r): BetaMessageParam =>
    r.role === "assistant"
      ? { role: "assistant", content: r.content as BlockParams }
      : { role: "user", content: r.content as BlockParams }
  );
}

/** Text of the answer, taken after the last fallback switch point if a fallback model answered. */
export function answerText(content: BetaContentBlock[]): string {
  let start = 0;
  content.forEach((b, i) => {
    if ((b as { type: string }).type === "fallback") start = i + 1;
  });
  return content
    .slice(start)
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
}

export async function runChat(opts: ChatOptions): Promise<void> {
  const { anthropic, repo, store, emit } = opts;
  const model = opts.model ?? DEFAULT_MODEL;

  const citations = new Map<string, Citation>();
  const cite = (c: Citation) => {
    if (citations.size < MAX_CITATIONS) citations.set(`${c.type}:${c.id}`, c);
  };
  const toolCtx = { repo, today: opts.today, cite };

  const messages = toApiMessages(await store.history());

  // If the last question was cut off between a tool request and its results, close it out by
  // appending error results (history is append-only, never edited).
  const last = messages.at(-1);
  if (last?.role === "assistant" && Array.isArray(last.content)) {
    const pending = (last.content as { type: string; id?: string }[]).filter((b) => b.type === "tool_use");
    if (pending.length > 0) {
      const closed = pending.map((b) => ({
        type: "tool_result" as const,
        tool_use_id: b.id!,
        content: "This step was interrupted and did not run.",
        is_error: true,
      }));
      await store.append({ role: "tool", content: closed });
      messages.push({ role: "user", content: closed });
    }
  }

  const userContent = [
    { type: "text" as const, text: opts.question },
    { type: "text" as const, text: turnContext(opts.today, opts.weekday) },
  ];
  await store.append({ role: "user", content: userContent });
  messages.push({ role: "user", content: userContent });

  for (let step = 0; step < MAX_STEPS; step++) {
    const stream = anthropic.beta.messages.stream({
      model,
      max_tokens: MAX_TOKENS,
      system: SYSTEM_PROMPT,
      tools: TOOL_DEFINITIONS,
      messages,
      thinking: { type: "adaptive" },
      output_config: { effort: opts.effort ?? "medium" },
      // Cache the stable prefix (tools + system + earlier turns).
      cache_control: { type: "ephemeral" },
      // If the model declines for a safety reason, let the API retry on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    stream.on("text", (delta) => emit({ type: "text", delta }));
    const msg = await stream.finalMessage();

    // Store the assistant turn exactly as returned (thinking and fallback blocks included) so
    // the next request replays history unchanged.
    const assistantId = await store.append({
      role: "assistant",
      content: msg.content,
      model: msg.model,
      inputTokens: msg.usage?.input_tokens,
      outputTokens: msg.usage?.output_tokens,
      citations: msg.stop_reason === "tool_use" ? [] : [...citations.values()],
    });
    messages.push({ role: "assistant", content: msg.content as unknown as BlockParams });

    if (msg.stop_reason === "tool_use") {
      const calls = msg.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      for (const name of new Set(calls.map((c) => c.name))) {
        if (TOOL_STATUS[name]) emit({ type: "status", text: TOOL_STATUS[name] });
      }
      // Run calls in parallel; return all results in one user message.
      const results = await Promise.all(
        calls.map(async (c) => {
          const r = await runTool(c.name, c.input, toolCtx);
          return {
            type: "tool_result" as const,
            tool_use_id: c.id,
            content: r.content,
            ...(r.isError ? { is_error: true } : {}),
          };
        }),
      );
      await store.append({ role: "tool", content: results });
      messages.push({ role: "user", content: results });
      continue;
    }

    if (msg.stop_reason === "refusal") {
      emit({ type: "notice", code: "refused", text: NOTICES.refused });
      return;
    }
    if (msg.stop_reason === "max_tokens") {
      emit({ type: "notice", code: "too_long", text: NOTICES.too_long });
    }
    emit({ type: "final", messageId: assistantId, text: answerText(msg.content), citations: [...citations.values()] });
    return;
  }

  emit({ type: "notice", code: "too_many_steps", text: NOTICES.too_many_steps });
}
