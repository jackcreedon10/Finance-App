// Text that comes from banks (transaction names, merchant names, account names) is untrusted.
// Before any of it reaches the model we:
//   1. remove anything that looks like an account number, card number, phone, email or URL, and
//   2. defang text that could pass for instructions (markup, role labels, very long strings).
// Numbers the model shows the user never come from this text: they come from typed fields.

const MAX_LEN = 60;

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL_LIKE = /\b(?:https?:\/\/|www\.)\S+/gi;
// Runs of 4+ digits, allowing spaces/dashes/dots inside (card numbers, account numbers,
// reference numbers, phone numbers). Short numbers like "7-Eleven" or "Store 42" stay.
const LONG_DIGITS = /(?:\d[\s.\-]?){4,}\d?/g;
// Masked forms banks use: "XXXX1234", "x1234", "****1234", "#1234", "acct 1234".
const MASKED = /(?:[x*•#]{1,}\s?\d{2,}|\b(?:acct|account|card|ending(?:\s+in)?)\s*#?\s*\d{2,})/gi;
// Things that look like prompt structure or role labels.
const MARKUP = /[<>{}\[\]`|\\]/g;
const ROLE_LABEL = /\b(?:system|assistant|user|human|instructions?)\s*:|\bignore (?:all|any|previous|prior|the above)\b/gi;
// Control, zero-width and bidi-override characters (built from code points to keep the source ASCII).
const CONTROL = new RegExp(
  "[" +
    [[0x00, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff, 0xfeff]]
      .map(([a, b]) => `${String.fromCharCode(a)}-${String.fromCharCode(b)}`)
      .join("") +
    "]",
  "g",
);

/** Clean one short label (merchant, transaction or account name) before it goes to the model. */
export function cleanLabel(raw: string | null | undefined): string {
  if (!raw) return "";
  let s = String(raw).normalize("NFKC");
  s = s.replace(CONTROL, " ");
  s = s.replace(EMAIL, "(email)");
  s = s.replace(URL_LIKE, "(link)");
  s = s.replace(MASKED, "(number)");
  s = s.replace(LONG_DIGITS, "(number) ");
  s = s.replace(MARKUP, " ");
  s = s.replace(ROLE_LABEL, " ");
  s = s.replace(/\s+/g, " ").trim();
  if (s.length > MAX_LEN) s = s.slice(0, MAX_LEN - 1).trimEnd() + "…";
  return s;
}

/** Best display name for a transaction: merchant first, then the bank's description. */
export function transactionLabel(t: { merchant_name?: string | null; name?: string | null }): string {
  return cleanLabel(t.merchant_name) || cleanLabel(t.name) || "Unknown";
}

/**
 * Error text for logs. Never log prompts, model output or tool results; only the error's class,
 * status and a scrubbed message.
 */
export function safeErrorForLog(e: unknown): Record<string, unknown> {
  if (e && typeof e === "object") {
    const err = e as { name?: string; status?: number; message?: string };
    return {
      name: err.name ?? "Error",
      status: err.status,
      message: cleanLabel(err.message ?? "").slice(0, 200),
    };
  }
  return { name: "Error" };
}
