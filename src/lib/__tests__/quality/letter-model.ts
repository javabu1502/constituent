/**
 * The mocked model for the letter driver. quality.test.ts mocks `callClaude`
 * with `letterModel`; the harness sets `letterScript.candidate` before it
 * calls the product's own `draftCoreMessage` (src/lib/core-draft.ts).
 */
export interface LetterScript {
  candidate: { body: string; opening?: string; ask?: string; side?: string; subject?: string } | null;
  calls: string[];
}

export const letterScript: LetterScript = { candidate: null, calls: [] };

export async function letterModel(_system: string, user: string, _max: number, opts: { feature?: string } = {}): Promise<string> {
  const feature = opts.feature ?? 'unknown';
  letterScript.calls.push(feature);
  if (feature === 'point-check') return 'NO';
  if (feature === 'claim-check') return JSON.stringify({ verdicts: [] });
  if (feature === 'translate-story') return JSON.stringify({ english: user });
  const c = letterScript.candidate;
  if (!c) return 'NO';
  return JSON.stringify({
    body: c.body,
    subject: c.subject ?? 'Please act on this',
    opening: c.opening ?? 'I am writing as your constituent.',
    ask: c.ask ?? 'Please act on this.',
    ...(c.side ? { side: c.side } : {}),
    jurisdiction: { federal: 1, state: 1, local: 0 },
    jurisdiction_reason: 'Both levels share this.',
    federal_chamber: 'both',
  });
}
