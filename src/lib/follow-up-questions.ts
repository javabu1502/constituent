/** The write-it-yourself path shows at most this many questions. */
export const MAX_FOLLOW_UP_QUESTIONS = 2;

/** Keep the non-empty strings, trimmed, and cap the list. */
export function capFollowUpQuestions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
    .map((q) => q.trim())
    .slice(0, MAX_FOLLOW_UP_QUESTIONS);
}
