/**
 * Replays the generator and the validators over the saved live conversations: for every question
 * turn in <runDir>/*.json (written by campaign-guide-topics.ts) it rebuilds the
 * transcript, the plan (piece, target, the judge's "about") and asks
 * generateQuestion what the code would have said. It also re-validates every
 * wording the model wrote (the rejected ones and the one that was sent) with
 * today's validators and reports where each question would now come from:
 * first model wording, retry, or generator. No model calls.
 *
 *   npx tsx scripts/eval/generator-replay.ts <runDir> [...runDirs]
 */
import fs from 'node:fs';
import path from 'node:path';
import { campaignGuideCtx, campaignGuideDef } from '../../src/lib/campaign-guide-state';
import { ackAllowed, aboutPhrase, cleanQuestion, deriveState, generateQuestion, validateQuestion, type Msg, type Plan } from '../../src/lib/guide-engine';
import { guideSubject } from '../../src/lib/opening-question';

const total: Record<string, number> = { model: 0, retry: 0, generator: 0 };
const was: Record<string, number> = {};
for (const dir of process.argv.slice(2)) {
  console.log(`\n# ${dir}`);
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const es = /-es\./.test(f) || /transit-es/.test(f);
    const open = /minimum-wage/.test(f);
    const ctx = campaignGuideCtx({ lang: es ? 'es' : 'en', subject: guideSubject({ topic: r.conv.topic, billRef: null }), flags: { positionOpen: open, openingQuestion: false } });
    const msgs: Msg[] = [{ role: 'assistant', content: 'greeting' }];
    for (const t of r.log) {
      msgs.push({ role: 'user', content: t.user });
      const state = deriveState(campaignGuideDef, ctx, msgs);
      const m = /^([a-z_]+)(?:\/(.*))?$/.exec(t.piece);
      if (m && !t.piece.startsWith('say:') && t.piece !== 'handoff') {
        const about = t.verdict ? aboutPhrase(t.verdict, state) : null;
        const plan: Plan = { kind: 'question', piece: m[1], target: m[2] ?? '', fixed: false, about };
        const g = plan.kind === 'question' ? generateQuestion(campaignGuideDef, ctx, plan, state, ackAllowed(campaignGuideDef, state, msgs)) : null;
        const attempts: string[] = t.source === 'model' ? [t.line] : t.source === 'retry' ? [t.rejected[0]?.wording ?? '', t.line] : t.rejected.slice(0, 2).map((x: { wording: string }) => x.wording);
        let now = 'generator';
        for (let i = 0; i < Math.min(2, attempts.length); i++) {
          const c = cleanQuestion(attempts[i]);
          if (c && !validateQuestion(c, { def: campaignGuideDef, ctx, plan, state })) { now = i === 0 ? 'model' : 'retry'; break; }
        }
        if (now === 'generator') for (const a of attempts.slice(0, 2)) { const c = cleanQuestion(a); console.log(`   still failing: ${JSON.stringify(a.slice(0, 90))} -> ${c ? validateQuestion(c, { def: campaignGuideDef, ctx, plan, state })?.detail ?? 'passes' : 'filler/clean'}`); }
        total[now]++; was[t.source] = (was[t.source] ?? 0) + 1;
        console.log(`${f.slice(0, 2)} [${t.source} -> ${now}] ${t.piece}${about ? ` (about "${about}")` : ''}\n   sent: ${t.line}\n   generator now: ${g ?? '(none: piece skipped)'}`);
      }
      msgs.push({ role: 'assistant', content: t.line });
    }
  }
}

const n = Object.values(total).reduce((a, b) => a + b, 0);
console.log(`\nQuestions replayed: ${n}. Sources then: ${JSON.stringify(was)}. Sources with today's validators on the same wordings: ${JSON.stringify(total)} (generator ${Math.round((100 * total.generator) / n)}%).`);
