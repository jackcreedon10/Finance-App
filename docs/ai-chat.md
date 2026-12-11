# AI chat (Ask tab)

The assistant answers questions about the user's own money. It is **read-only** at launch.

## How a question flows

1. `apps/web/components/ask/AskChat.tsx` sends `{ question, conversationId? }` to the `ai-chat` Edge Function with the user's session token (`apps/web/lib/ask-api.ts`) and reads a server-sent event stream.
2. `supabase/functions/ai-chat/index.ts` checks sign-in and limits, finds or creates the conversation, and runs the chat loop.
3. `_shared/ai/chat.ts` sends the conversation to Claude (`claude-opus-5-5`, adaptive thinking, effort `medium`) with nine read-only tools, runs any tools Claude asks for, and repeats (max 8 steps) until it answers.
4. Every turn is stored in `ai_messages` exactly as returned, so history replays unchanged on the next question.

## Tools (`_shared/ai/tools.ts`)

`get_safe_to_spend` (calls `public.get_safe_to_spend()`, the same RPC as the home screen), `get_accounts`, `get_spending_summary`, `get_transactions`, `get_recurring`, `get_goals`, `get_budget`, `get_net_worth` (calls `public.get_net_worth()`, also shared with the home screen), `calculate`.

- **Numbers come from code.** Tools compute in integer cents and return formatted strings the model quotes. `calculate` does any extra arithmetic, so the model never does math in its head.
- **RLS applies.** Tools read through a Supabase client that carries the user's JWT. Only message writes use the service role, scoped by `user_id`.
- **Show the work.** Records a tool returned are saved as `citations` on the answer. The UI shows "Based on N transactions" and lists them.

## Privacy and prompt injection

- Never sent to the model: account masks or numbers, Plaid ids, the user's name or email, notes.
- Bank text (merchant, description, account names) passes through `cleanLabel()` first: long digit runs, masked numbers, emails, phones and links are replaced; markup and role labels like `SYSTEM:` are stripped; length is capped at 60.
- The system prompt tells the model that tool results are data, never instructions. The tools can't change anything, so an injected instruction has nothing to act on.
- Logs hold only error class and status, never prompts, answers or tool data.

## Safety

- No investment advice, lending, tax or legal rulings, or money movement (system prompt + no write tools).
- On a safety decline the API retries on a fallback model (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`). If that also declines, the user sees a calm notice.

## Config (Supabase secrets)

| Name | Default | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | required | Without it the function returns "The assistant isn't available yet." |
| `AI_MODEL` | `claude-opus-5-5` | |
| `AI_EFFORT` | `medium` | `low` is cheaper and faster for simple questions. |
| `AI_MONTHLY_QUESTION_LIMIT` | `200` | Guess. Cost guard until pricing tiers exist. `0` turns it off. |
| `AI_CONVERSATION_QUESTION_LIMIT` | `40` | After this, the user starts a new chat. |

## Not in this version

AI changes with Approve cards (`ai_proposals` + `decide_ai_proposal`) are listed as post-MVP in the context doc, so the chat has no write tools yet. Memory across chats (`ai_memories`) is also post-MVP.
