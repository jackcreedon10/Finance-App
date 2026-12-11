"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { askCopy as copy } from "@finance/copy";
import { createClient } from "@/lib/supabase/client";
import { ask, AskError, type Citation } from "@/lib/ask-api";
import { Markdown } from "./Markdown";
import { ShowWork } from "./ShowWork";
import styles from "./ask.module.css";

interface ChatLine {
  key: string;
  role: "user" | "assistant";
  text: string;
  citations: Citation[];
  notice?: boolean;
}

type Block = { type: string; text?: string };

/** Text of a stored message: the first text block for questions, the answer text for replies. */
function textOf(role: string, content: unknown): string {
  if (!Array.isArray(content)) return "";
  const blocks = content as Block[];
  if (role === "user") return blocks.find((b) => b.type === "text")?.text ?? "";
  let start = 0;
  blocks.forEach((b, i) => {
    if (b.type === "fallback") start = i + 1;
  });
  return blocks.slice(start).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
}

export function AskChat() {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Pick up the most recent chat, read with the user's own session (RLS).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { data: convo } = await supabase
        .from("ai_conversations")
        .select("id")
        .is("archived_at", null)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!convo || cancelled) return;
      const { data: rows } = await supabase
        .from("ai_messages")
        .select("id, role, content, citations")
        .eq("conversation_id", convo.id)
        .in("role", ["user", "assistant"])
        .order("created_at");
      if (cancelled) return;
      setConversationId(convo.id);
      setLines(
        (rows ?? [])
          .map((r) => ({
            key: r.id as string,
            role: r.role as "user" | "assistant",
            text: textOf(r.role as string, r.content),
            citations: (r.citations as Citation[]) ?? [],
          }))
          .filter((l) => l.text.trim() !== ""),
      );
    })();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [lines, status]);

  function newChat() {
    abortRef.current?.abort();
    setLines([]);
    setConversationId(undefined);
    setError(null);
    setStatus(null);
    setBusy(false);
    inputRef.current?.focus();
  }

  async function send(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    setDraft("");
    setError(null);
    setBusy(true);
    setStatus(null);
    const answerKey = `a-${Date.now()}`;
    setLines((prev) => [
      ...prev,
      { key: `q-${Date.now()}`, role: "user", text: q, citations: [] },
      { key: answerKey, role: "assistant", text: "", citations: [] },
    ]);
    const update = (fn: (l: ChatLine) => ChatLine) =>
      setLines((prev) => prev.map((l) => (l.key === answerKey ? fn(l) : l)));

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await ask({
        question: q,
        conversationId,
        signal: controller.signal,
        onEvent(e) {
          switch (e.type) {
            case "conversation":
              setConversationId(e.id);
              break;
            case "status":
              setStatus(e.text);
              break;
            case "text":
              setStatus(null);
              update((l) => ({ ...l, text: l.text + e.delta }));
              break;
            case "final":
              setStatus(null);
              update((l) => ({ ...l, text: e.text || l.text, citations: e.citations }));
              break;
            case "notice":
              setStatus(null);
              update((l) => ({ ...l, text: l.text ? `${l.text}\n\n${e.text}` : e.text, notice: !l.text }));
              break;
            case "error":
              setError(e.message);
              break;
          }
        },
      });
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof AskError ? e.message : copy.errorGeneric);
    } finally {
      if (abortRef.current === controller) {
        setBusy(false);
        setStatus(null);
        // Drop an empty answer bubble if nothing came back.
        setLines((prev) => prev.filter((l) => !(l.key === answerKey && l.text.trim() === "")));
        inputRef.current?.focus();
      }
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send(draft);
  }

  return (
    <section className={styles.chat} aria-label="Ask about your money">
      <header className={styles.header}>
        <h1 className={styles.title}>{copy.title}</h1>
        {lines.length > 0 && (
          <button type="button" className={styles.secondaryButton} onClick={newChat}>
            {copy.newChat}
          </button>
        )}
      </header>

      <div className={styles.log} role="log" aria-live="polite" aria-busy={busy}>
        {lines.length === 0 && (
          <div className={styles.empty}>
            <p>{copy.intro}</p>
            <ul className={styles.suggestions}>
              {copy.suggestions.map((s) => (
                <li key={s}>
                  <button type="button" className={styles.suggestion} onClick={() => void send(s)} disabled={busy}>
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {lines.map((l) =>
          l.role === "user" ? (
            <div key={l.key} className={styles.question}>
              {l.text}
            </div>
          ) : (
            <div key={l.key} className={l.notice ? `${styles.answer} ${styles.notice}` : styles.answer}>
              {l.text ? <Markdown text={l.text} /> : <span className={styles.muted}>{status ? `${status}…` : copy.sending}</span>}
              {!busy && <ShowWork citations={l.citations} />}
            </div>
          ),
        )}

        {busy && status && lines.at(-1)?.text && <p className={styles.muted}>{status}…</p>}
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        <div ref={endRef} />
      </div>

      <form className={styles.composer} onSubmit={onSubmit}>
        <label htmlFor="ask-input" className={styles.srOnly}>
          {copy.placeholder}
        </label>
        <textarea
          id="ask-input"
          ref={inputRef}
          className={styles.input}
          value={draft}
          rows={1}
          maxLength={2000}
          placeholder={copy.placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(draft);
            }
          }}
        />
        <button type="submit" className={styles.primaryButton} disabled={busy || !draft.trim()}>
          {busy ? copy.sending : copy.send}
        </button>
      </form>
      <p className={styles.footnote}>{copy.readOnlyNote}</p>
    </section>
  );
}
