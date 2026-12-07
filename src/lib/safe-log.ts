/**
 * Helpers for server log lines. Host logs are retained, and the privacy policy says an address and
 * the text of a letter are not stored for someone without an account. So a log line carries an event
 * name, counts, lengths, status codes and reason codes, never a person's words, address, name or email.
 * These turn the three things that most often carry such text (a caught error, an upstream API error
 * body, a database error) into something safe to log.
 */

const QUOTED = /(["'`])(?:(?!\1).){2,}\1/g;
const EMAIL = /[^\s"'<>@]+@[^\s"'<>@]+\.[a-z]{2,}/gi;
const PHONE = /\+?\d[\d\s().-]{8,}\d/g;

/** Strips quoted passages, emails and phone numbers from a message, and caps it. */
export function scrubMessage(message: string, max = 160): string {
  return message.replace(QUOTED, '"…"').replace(EMAIL, '[email]').replace(PHONE, '[number]').slice(0, max);
}

/**
 * A caught value as a short string safe to log. A SyntaxError's message quotes the text it failed to
 * parse (often a model reply or a request body), so only its name is kept.
 */
export function errInfo(e: unknown): string {
  if (e instanceof SyntaxError) return 'SyntaxError';
  if (e instanceof Error) {
    const code = (e as { code?: unknown }).code;
    const status = (e as { status?: unknown }).status;
    const extra = [typeof code === 'string' || typeof code === 'number' ? `code=${code}` : '', typeof status === 'number' ? `status=${status}` : ''].filter(Boolean).join(' ');
    return `${e.name}: ${scrubMessage(e.message)}${extra ? ` (${extra})` : ''}`;
  }
  return `non-Error (${typeof e})`;
}

/** An upstream model API error body reduced to its error type and a scrubbed, short message. */
export function apiErrorSummary(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { type?: unknown; message?: unknown } | unknown; type?: unknown };
    const inner = parsed?.error && typeof parsed.error === 'object' ? (parsed.error as { type?: unknown; message?: unknown }) : null;
    const type = typeof inner?.type === 'string' ? inner.type : typeof parsed?.type === 'string' ? parsed.type : 'unknown';
    const message = typeof inner?.message === 'string' ? scrubMessage(inner.message, 80) : '';
    return message ? `${type}: ${message}` : type;
  } catch {
    return `unparsed body (${body.length} chars)`;
  }
}

/** A database or auth client error as its code and message only. Its `details` and `hint` can hold the row's values. */
export function dbErr(e: unknown): string {
  if (!e || typeof e !== 'object') return 'unknown';
  const { code, message } = e as { code?: unknown; message?: unknown };
  return `${typeof code === 'string' ? code : 'no-code'}: ${typeof message === 'string' ? scrubMessage(message) : ''}`.trim();
}

/**
 * The rule a model-facing correction note stands for: the fixed words before the first quote or colon.
 * Everything after that point can carry the person's own sentences, so it is never logged.
 */
export function ruleOfCorrection(note: string): string {
  return note.split(/["“:]/)[0].trim().slice(0, 70);
}

/** Letter-check removals as the rule that fired and the length of the sentence, never the sentence. */
export function cutsForLog(cuts: { sentence?: string; why: string; kind?: string; left?: boolean }[]) {
  return cuts.map((c) => ({ why: c.why, chars: (c.sentence ?? '').length, kind: c.kind ?? null, left: !!c.left }));
}

/** A reason string reduced to the fixed words before any list of the person's own words. */
export function reasonCode(reason: string): string {
  return reason.split(':')[0].slice(0, 60);
}
