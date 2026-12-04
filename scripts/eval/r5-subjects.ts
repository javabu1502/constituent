/**
 * Round 5 follow-up: the subject each of three senders gets for every state and local campaign, rebuilt from the saved letter
 * fields (the model's subject, the person's own line when it passed the truth check) with the current code. No model call.
 * Usage: npx tsx scripts/eval/r5-subjects.ts <folder of saved campaign JSON> [ids...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildEnvelope } from '../../src/lib/envelope';
import { personalSubject } from '../../src/lib/subject-line';
import type { Official } from '../../src/lib/types';

const [dir, ...ids] = process.argv.slice(2);
const off = (o: Partial<Official>): Official => ({ id: o.name ?? 'x', name: 'Jordan Reyes', lastName: 'Reyes', title: 'Senator', level: 'federal', party: 'I', state: 'NV', ...o } as Official);
const SENDERS = [['Pat Sample', 'pat.sample@example.com'], ['Lee Ortiz', 'lee.ortiz@example.com'], ['Sam Whitfield', 'sam.whitfield@example.com']];

for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && !x.includes('letter-again') && x !== 'topics.json').sort()) {
  const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  if (!d.conv || d.conv.level === 'federal' || !d.letter?.body) continue;
  if (ids.length && !ids.some((i) => d.conv.id.startsWith(i))) continue;
  const c = d.conv.campaign;
  const officials: Official[] = d.conv.level === 'state'
    ? [off({ name: 'Jordan Reyes', title: 'State Senator', level: 'state', chamber: 'upper', district: '15' }), off({ name: 'Casey Lund', lastName: 'Lund', title: 'Assemblymember', level: 'state', chamber: 'lower', district: '27' })]
    : String(d.conv.body ?? '').includes('County') ? [off({ name: 'Casey Lund', lastName: 'Lund', title: 'County Commissioner', level: 'local', district: '2' })]
    : [off({ name: 'Casey Lund', lastName: 'Lund', title: 'Council Member', level: 'local', district: '3' })];
  const verb = c.is_official ? (d.resolvedStance === 'oppose' ? 'oppose' : d.resolvedStance === 'support' ? 'support' : null) : c.direction === 'oppose' ? 'oppose' : 'support';
  const lang = c.language === 'es' ? 'es' : 'en';
  console.log(`\n${d.conv.id} (${d.conv.level}; headline: ${c.headline}; bill: ${c.bill_ref ?? 'none'})`);
  for (const [name, key] of SENDERS) {
    const subs = officials.map((o) => buildEnvelope(String(d.letter.body), o, {
      intent: 'persuade', committeeName: null, verb, billRef: c.bill_ref ?? null, stageGoal: d.conv.stageGoal ?? null, headline: c.headline, senderName: name, city: 'Reno', stateCode: 'NV', zip: '89501',
      coreSubject: d.letter.subject ?? null, personalSubject: typeof d.letter.subject_personal === 'string' ? d.letter.subject_personal : null, coreSubjectDrafted: d.letter.subject_drafted === true, senderKey: key, senderStreet: '410 Ralston St', subjectLanguage: 'en',
      coreOpening: d.letter.opening ?? null, coreAsk: d.letter.ask ?? null, campaignText: [c.description, d.conv.ask, c.message_template].filter(Boolean).join(' '), originalWords: d.letter.original ?? null, signature: true,
    }).subject);
    console.log(`  ${name}: ${[...new Set(subs)].join(' | ')}`);
  }
  void personalSubject; void lang;
}
