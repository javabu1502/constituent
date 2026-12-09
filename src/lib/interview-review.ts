import { z } from 'zod';

/** How long the answers are kept. The page says "one month". */
export const REVIEW_KEEP_DAYS = 30;

export const interviewReviewSchema = z.object({
  transcript: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().min(1).max(4000),
  })).min(2).max(60),
  letter: z.string().min(20).max(12000),
  lang: z.enum(['en', 'es']).default('en'),
  turnstileToken: z.string().max(4000).optional(),
});

/** True when the person answered the guide at least once: there is something to keep. */
export function hasInterviewAnswers(transcript: ReadonlyArray<{ role: string; content: string }> | null | undefined): boolean {
  return !!transcript && transcript.some((m) => m.role === 'user' && m.content.trim().length > 0);
}

export function reviewExpiry(now = Date.now()): string {
  return new Date(now + REVIEW_KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
}
