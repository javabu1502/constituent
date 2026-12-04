/**
 * The mocked model for the quality harness. No network, ever.
 *
 *  - `ScriptedModel` plays the case's `mock_model` list: one reply per call to
 *    the guide's wording model, in order; when the list runs out it repeats the
 *    last; an empty list means the model must not be called (it then returns a
 *    neutral valid line so the product has something to run on, and the call
 *    is counted, which fails the case's `max_model_calls`).
 *  - A side call (the sufficiency judge, the story ask check) is answered by
 *    `check`: counted as a call, never consuming the script.
 */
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
