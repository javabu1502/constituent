/**
 * The mocked model for the quality harness. No network, ever.
 *
 *  - `ScriptedModel` plays the case's `mock_model` list: one reply per call to
 *    the guide's wording model, in order; when the list runs out it repeats the
 *    last; an empty list means the model must not be called (it then returns a
 *    neutral valid line so the product has something to run on, and the call
 *    is counted, which fails the case's `max_model_calls`).
 *  - The product also makes small yes/no and JSON "needs" calls (story ask
 *    check, contact needs, already-answered). Those are
 *    answered by `standIn*` below: a plain lexicon that says what a competent
 *    model would. They are counted as calls too, because the spec removes them
 *    (design section d), but they never consume the script.
 */
import { hasFirstPersonSituation, hasRequest } from '@/lib/guide-questions';
import { classifyAnswer } from '@/lib/answer-kind';
import type { NeedsCaller } from '@/lib/contact-guide-needs';

export interface ModelCall {
  feature: string;
  /** 'wording' = the guide's own question, 'check' = a yes/no or JSON side call. */
  kind: 'wording' | 'check';
}

export const NEUTRAL = {
  story: 'What else would you like to add?',
  campaign: 'What would you like your officials to know about this?',
  contact: 'What would you like to say about that?',
  handoff: '```json\n{\n  "ready": true,\n  "issue": "the issue",\n  "issueCategory": "other",\n  "ask": "",\n  "personalWhy": "",\n  "suggestedTone": "professional"\n}\n```',
} as const;

export class ScriptedModel {
  readonly calls: ModelCall[] = [];
  private next = 0;

  constructor(
    private readonly script: readonly string[],
    private readonly neutral: string,
  ) {}

  /** The guide's wording call. */
  wording(feature: string): string {
    this.calls.push({ feature, kind: 'wording' });
    if (this.script.length === 0) return this.neutral;
    const out = this.script[Math.min(this.next, this.script.length - 1)];
    this.next++;
    return out;
  }

  /** A side call answered by a stand-in. Counted, never scripted. */
  check(feature: string, answer: string): string {
    this.calls.push({ feature, kind: 'check' });
    return answer;
  }

  get count(): number {
    return this.calls.length;
  }
}

// ---------------------------------------------------------------- stand-ins

const linesFrom = (user: string): string[] =>
  user
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.slice(2).trim());

const answersOnly = (lines: string[]) => lines.filter((l) => classifyAnswer(l) === 'answer');

const STAKE_WORDS = /\b(cost|costs|lost|lose|losing|afford|missed|miss|worr\w+|can'?t|cannot|couldn'?t|hurt\w*|struggl\w+|pay|paid|skip\w*|late|stuck|turned away|expires?|no puedo|perd\w+|me duele)\b/i;
const FACT = /\d|\b(months?|years?|weeks?|days?|meses|años?)\b/i;

/** The check's `affects` answer: the first sentence of theirs that is about their own life and says what it costs or changes (stand-in for the model; a lexicon is fine in a test double). */
function affectsOf(lines: string[]): { yes: boolean; quote: string } {
  for (const line of lines) {
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      if (hasFirstPersonSituation(sentence) && (FACT.test(sentence) || STAKE_WORDS.test(sentence))) return { yes: true, quote: sentence.trim() };
    }
  }
  return { yes: false, quote: '' };
}

/** What a competent needs model answers for the contact guide. */
export function standInContactNeeds(model: ScriptedModel): NeedsCaller {
  return async (_system, user) => {
    model.check('contact-needs', '');
    const lines = answersOnly(linesFrom(user));
    const own = lines.join(' ');
    const first = lines[0] ?? '';
    const words = own.split(/\s+/).filter(Boolean);
    const twoIssues = /^[^.]{3,40}\sand\s[^.]{3,40}$/i.test(first) && first.split(/\s+/).length <= 10;
    const issues = twoIssues ? first.split(/\s+and\s+/i).map((s) => s.trim()) : first ? [first.replace(/[.?!]+$/, '').split(/\s+/).slice(0, 5).join(' ')] : [];
    const stated = [...own.matchAll(/(?:\$\s?\d[\d,]*|\d[\d,]*\s?(?:months?|years?|weeks?|days?|percent|%)|stuck for \d+ months)/gi)].map((m) => m[0]).slice(0, 6);
    return JSON.stringify({
      issue: words.length >= 2,
      ask: hasRequest(own),
      personal: hasFirstPersonSituation(own),
      affects: affectsOf(lines),
      happened: 'unclear',
      specific: FACT.test(own),
      issues,
      same_officials: !twoIssues,
      stated,
    });
  };
}

/** A competent "is this question already answered" check: the person's words hold the slot. */
export function standInAlreadyAnswered(model: ScriptedModel): NeedsCaller {
  return async (_system, user) => {
    model.check('contact-already-answered', '');
    const question = (user.match(/Candidate question: (.*)/)?.[1] ?? '').toLowerCase();
    const said = linesFrom(user).join(' ');
    const yes =
      (/how long|how many (months|years)|cuánto tiempo/.test(question) && /\d+\s*(months?|years?|weeks?)/i.test(said)) ||
      (/how much/.test(question) && /\$\s?\d|\d+\s*(dollars|k\b)/i.test(said));
    return JSON.stringify({ already_answered: yes });
  };
}
