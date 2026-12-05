/** Round 6, no model calls: every subject the envelope builds for the same saved letter under three sender keys, with the person's own line withheld so the pool or standard subject shows. */
import fs from 'node:fs';
import { buildEnvelope } from '../../src/lib/envelope';
import * as SL from '../../src/lib/subject-line';
import type { Official } from '../../src/lib/types';
import { CONVS } from './r7-campaign-personas';
const dir = process.argv[2];
const off = (o: Partial<Official>): Official => ({ id: 'x', name: 'Jordan Reyes', lastName: 'Reyes', title: 'Senator', level: 'federal', party: 'I', state: 'NV', ...o } as Official);
const SENDERS = [['Pat Sample', 'pat.sample@example.com'], ['Lee Ortiz', 'lee.ortiz@example.com'], ['Sam Whitfield', 'sam.whitfield@example.com']];
for (const conv of CONVS as unknown as { id: string; level: string; body: string; ask: string | null; stance?: string; campaign: Record<string, unknown> }[]) {
  if (!fs.existsSync(`${dir}/${conv.id}.json`)) continue; const d = JSON.parse(fs.readFileSync(`${dir}/${conv.id}.json`, 'utf8')); if (d.letter.status !== 200) continue; const L = d.letter; const c = conv.campaign as { headline: string; bill_ref: string | null; description: string; message_template: string; is_official: boolean; direction: string | null };
  const o = conv.level === 'federal' ? off({ title: 'Senator', level: 'federal', chamber: 'senate' } as never) : conv.level === 'state' ? off({ title: 'State Senator', level: 'state', chamber: 'upper', district: '15' } as never) : off({ title: 'Council Member', level: 'local', district: '3' } as never);
  const verb = c.is_official ? (conv.stance === 'oppose' ? 'oppose' : conv.stance === 'support' ? 'support' : null) : c.direction === 'oppose' ? 'oppose' : 'support';
  const subs = SENDERS.map(([n, k]) => buildEnvelope(String(L.body), o, { intent: 'persuade', committeeName: null, verb: verb as never, billRef: c.bill_ref ?? null, stageGoal: null, headline: c.headline, senderName: n, city: 'Reno', stateCode: 'NV', zip: '89501', coreSubject: L.subject ?? null, personalSubject: null, coreSubjectDrafted: false, senderKey: k, senderStreet: '410 Ralston St', subjectLanguage: 'en', coreOpening: L.opening ?? null, coreAsk: L.ask ?? null, campaignText: [c.description, conv.ask, c.message_template].filter(Boolean).join(' '), originalWords: null, topicPhrase: d.conv.topic ?? null, signature: o.level !== 'federal' } as never).subject);
  let pool: string[] = [];
  try { pool = (SL as unknown as { subjectPool: (o: unknown) => string[] }).subjectPool({ billRef: c.bill_ref ?? null, verb, topic: c.headline, topicPhrase: d.conv.topic ?? null, city: 'Reno', language: 'en' }); } catch (e) { pool = ['(pool not callable: ' + String(e).slice(0, 60) + ')']; }
  console.log(`${conv.id} [${conv.level}] headline: ${c.headline}\n   three senders: ${subs.join(' | ')}\n   whole pool: ${pool.join(' | ')}`);
}
