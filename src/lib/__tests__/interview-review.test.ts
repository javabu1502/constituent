import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { interviewReviewSchema, hasInterviewAnswers, reviewExpiry, REVIEW_KEEP_DAYS } from '../interview-review';
import { extraCopy } from '../copy/participate-extra';

const transcript = [
  { role: 'assistant' as const, content: 'What would you like to write about?' },
  { role: 'user' as const, content: 'Child care costs in Reno.' },
];
const letter = 'Dear Senator, child care in Reno costs more than my rent.';

describe('keeping guide answers (optional, main website letters only)', () => {
  it('is offered only when the person answered the guide', () => {
    expect(hasInterviewAnswers(transcript)).toBe(true);
    expect(hasInterviewAnswers([{ role: 'assistant', content: 'Hi' }])).toBe(false);
    expect(hasInterviewAnswers(null)).toBe(false);
  });

  it('keeps them one month', () => {
    expect(REVIEW_KEEP_DAYS).toBe(30);
    const t0 = Date.UTC(2026, 11, 8);
    expect(reviewExpiry(t0)).toBe(new Date(Date.UTC(2027, 0, 7)).toISOString());
    expect(extraCopy.en.keepAnswersBody).toContain('for one month');
    expect(extraCopy.es.keepAnswersBody).toContain('durante un mes');
  });

  it('accepts a conversation and its letter, and nothing oversized', () => {
    expect(interviewReviewSchema.safeParse({ transcript, letter, lang: 'es' }).success).toBe(true);
    expect(interviewReviewSchema.safeParse({ transcript: [], letter }).success).toBe(false);
    expect(interviewReviewSchema.safeParse({ transcript, letter: 'x'.repeat(12001) }).success).toBe(false);
    expect(interviewReviewSchema.safeParse({ transcript: [{ role: 'user', content: 'x'.repeat(4001) }, transcript[0]], letter }).success).toBe(false);
  });

  it('takes no campaign, and campaign and story screens never call it', () => {
    expect(Object.keys(interviewReviewSchema.shape)).toEqual(['transcript', 'letter', 'lang', 'turnstileToken']);
    for (const f of ['src/components/campaign/CampaignParticipate.tsx', 'src/components/campaign/StorytellerFlow.tsx']) {
      expect(fs.readFileSync(f, 'utf8')).not.toContain('interview-review');
    }
  });

  it('the table is closed to the public keys and the cleanup is scheduled', () => {
    const sql = fs.readFileSync('supabase/migrations/20261209000000_interview_reviews.sql', 'utf8');
    expect(sql).toContain('enable row level security');
    expect(sql).not.toMatch(/create policy/i);
    expect(fs.readFileSync('vercel.json', 'utf8')).toContain('/api/cron/interview-review-cleanup');
  });
});
