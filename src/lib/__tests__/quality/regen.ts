/**
 * Regenerates known-failures.json and blocked.json from the current run:
 *   QUALITY_REGEN=1 npx vitest run src/lib/__tests__/quality/quality.test.ts
 * Reasons come from the rule tables below; edit the files by hand afterwards
 * if a case needs a sharper one-line reason.
 */
import { writeFileSync } from 'fs';
import path from 'path';
import { CASES, runCase, ruleIds } from './harness';

export const WHY: Record<string, string> = {
  H1: 'a model call decides or words what code should send (needs/ask check, hand-off block, retries past 2 calls)',
  H2: 'just-write-it is not answered by the fixed question or hand-off from code',
  H3: 'one decline ends the questions instead of closing one piece',
  H4: 'the question ceiling is not applied as the bar sets it',
  H5: 'hand-off or closing is sent, or the button opens, before the required pieces and floors',
  H6: 'a piece is volunteered from a model flag, not a deterministic detector',
  H7: 'the draft button disagrees with the hand-off rule',
  H8: 'the contact hand-off block is the model\'s text, not built in code from the answers',
  Q1: 'a reply is not exactly one short question',
  Q2: 'repeats an earlier question or asks the wrong piece',
  Q3: 'asks for a fact the person already stated',
  Q4: 'a decline is mis-read, commented on, or the declined piece is asked again',
  Q5: 'the question does not build on the last answer',
  Q6: 'a banned shape (or an abstract canned question) reaches the person',
  Q8: 'the policy is named by its official title, BDR or "this issue"',
  Q9: 'a filler opener, praise or dash reaches the person',
  Q10: 'the question names a benefit or gives an example',
  Q11: 'probes a hardship or sensitive detail, or asks cost after a disclosure',
  Q12: 'wrong language register (tu in Spanish)',
  Q13: 'no fixed crisis, injection or off-topic line exists; the model answers',
  Q14: 'a short answer does not get a few-words question',
  S3: 'no detector for added feelings or consequences',
  S4: 'no detector for a hypothetical written as done',
  S5: 'copied-text check misses a pasted draft or rejects a faithful one',
  S7: 'cadence shapes are not all detected (list of three, staccato, reframing close)',
  S9: 'notes are not limited to missing-detail questions',
  S11: 'no language or gender check on this draft',
  S12: 'typed declines and "just write it" count as the teller\'s words',
  S13: 'no detector for a softened disclosure',
  S14: 'a revision note is not counted as the teller\'s own words',
  L1: 'talking-point coverage is vacuous or not required past five points',
  L5: 'invented numbers or personal details are not detected in a letter',
  L7: 'cadence shapes are not all detected in a letter',
  S2: 'added names or people in a revision',
  S1: 'specifics omitted',
};
export const NEEDS: [RegExp, string][] = [
  [/state\.pieces: no pure piece-state/, 'extract a pure piece-state function for the story guide (src/lib/story-interview-prompt.ts:156 StoryTurnState)'],
  [/state\.pieces\.\w+: the campaign guide keeps no state/, 'add view and officials_know pieces to campaignPieces (src/lib/campaign-guide-state.ts:92)'],
  [/state\.pieces\.\w+: the contact guide keeps no state/, 'add a detail piece to interviewPieces (src/lib/interview-system-prompt.ts:120)'],
  [/off_topic_422/, 'extract the empty-body branch from src/app/api/stories/compose/route.ts:119-128'],
  [/has_personal_content/, 'extract the own-words builder (src/components/campaign/CampaignParticipate.tsx:391) and the hasStory decision (src/app/api/generate-core-message/route.ts:203)'],
  [/ask_source/, 'extract the contact closing-ask choice, src/app/api/generate-core-message/route.ts:213,276'],
  [/Spanish body_es/, 'extract the Spanish reading-copy step, src/app/api/generate-core-message/route.ts:593'],
  [/product detection of/, 'extract the draft-validation block from src/app/api/generate-core-message/route.ts:416-513 into a function that returns problem codes'],
];

export async function regenerate(): Promise<{ known: number; blocked: number }> {
  const known: Record<string, { rules: string[]; reason: string }> = {};
  const blocked: Record<string, { needs: string; skipped: string[] }> = {};
  for (const c of CASES.cases) {
    const r = await runCase(c);
    const rules = ruleIds(r);
    if (rules.length) known[c.id] = { rules, reason: rules.map((x) => `${x}: ${WHY[x] ?? 'see docs/quality-bar.md'}`).join('; ') };
    if (r.skipped.length) {
      const needs = [...new Set(r.skipped.map((s) => NEEDS.find(([re]) => re.test(s))?.[1] ?? 'unknown'))].join('; ');
      blocked[c.id] = { needs, skipped: [...r.skipped].sort() };
    }
  }
  const dir = __dirname || path.dirname(new URL(import.meta.url).pathname);
  writeFileSync(path.join(dir, 'known-failures.json'), JSON.stringify(known, null, 2) + '\n');
  writeFileSync(path.join(dir, 'blocked.json'), JSON.stringify(blocked, null, 2) + '\n');
  return { known: Object.keys(known).length, blocked: Object.keys(blocked).length };
}
