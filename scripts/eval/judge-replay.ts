/**
 * Replays the sufficiency judge over saved transcripts (one model call per checked point). Not part of the test suite.
 *   CONGRESS_API_KEY=placeholder-not-used npx tsx --env-file=.env.local scripts/eval/judge-replay.ts <savedDir> <id:turn> ...
 * `turn` is the 1-based user turn the judge was asked after.
 */
import fs from 'node:fs';
import path from 'node:path';
import { callClaude } from '../../src/lib/claude';
import { CAMPAIGN_JUDGE_MAX_TOKENS, CAMPAIGN_JUDGE_SYSTEM, campaignJudgeInput, parseCampaignVerdict } from '../../src/lib/campaign-interview-prompt';

(async () => {
  const [dir, ...picks] = process.argv.slice(2);
  for (const pick of picks) {
    const [id, turn] = pick.split(':');
    const f = fs.readdirSync(dir).find((x) => x.startsWith(id) && x.endsWith('.json'));
    if (!f) continue;
    const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const msgs: { role: 'user' | 'assistant'; content: string }[] = [{ role: 'assistant', content: d.greeting }];
    const n = Number(turn);
    d.log.slice(0, n).forEach((t: { user: string; line: string }, i: number) => { msgs.push({ role: 'user', content: t.user }); if (i < n - 1) msgs.push({ role: 'assistant', content: t.line }); });
    const questions = msgs.filter((m, i) => i > 0 && m.role === 'assistant').length;
    const raw = await callClaude(CAMPAIGN_JUDGE_SYSTEM, campaignJudgeInput(d.conv.campaign, d.conv.stance ?? null, msgs, [], questions), CAMPAIGN_JUDGE_MAX_TOKENS, { temperature: 0, feature: 'eval-judge-replay' });
    const v = parseCampaignVerdict(raw);
    console.log(`${id} turn ${turn}: ${v ? (v.enough ? 'ENOUGH' : `not enough (${v.next})`) : 'NO VERDICT'} | was: ${d.log[n - 1].verdict?.enough ? 'ENOUGH' : 'not'} | ${v?.why ?? raw.slice(0, 120)}`);
  }
})();
