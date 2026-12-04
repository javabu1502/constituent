/**
 * Live evaluation of the model-led campaign guide (2026-12-04), run on the round-four fourteen people plus four new ones.
 * Adapted from the independent round-four runner (campaign-round4.ts): same people, same simulated-person prompt, same letter
 * and envelope path; the guide is campaignGuideTurn as the route calls it. Extra env: TOPICS_FROM (a folder of saved
 * round-four JSON to take each campaign's topic phrase from, saving one call each), LETTER_IDS (comma list of id prefixes
 * that also get a letter; the rest are chat only). Not part of the test suite.
 *
 * Round 3 live evaluation of the campaign letter guide and its letters: twelve
 * new campaigns, each run once, each followed by its letter through
 * draftCoreMessage with that campaign's talking points.
 *
 * Adapted from campaign-guide-topics.ts. Differences: every request to the
 * model is counted by a fetch wrapper with a hard cap (and any request to
 * another host is refused, so nothing can reach a database or a route); each
 * campaign sets its own coverage mode, level and ask; a person may decline one
 * numbered question; the letter's draft attempts and corrections are recorded.
 * NOT part of the test suite; run by hand:
 *
 *   CONGRESS_API_KEY=placeholder-not-used npx tsx --env-file=.env.local scripts/eval/campaign-round3.ts <outDir> [ids...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '../../src/lib/campaign-guide-turn';
import { CAMPAIGN_GUIDE_MAX_TOKENS, CAMPAIGN_JUDGE_MAX_TOKENS } from '../../src/lib/campaign-interview-prompt';
import { callClaude } from '../../src/lib/claude';
import { callClaudeStreamFast } from '../../src/lib/claude-stream';
import { draftCoreMessage } from '../../src/lib/core-draft';
import { detectStance } from '../../src/lib/guide-engine';
import { participateCopy } from '../../src/lib/copy/participate';
import { parseTalkingPoints, talkingPointCoverage, effectiveCoverage } from '../../src/lib/talking-points';
import { buildEnvelope } from '../../src/lib/envelope';
import { resolveCampaignStance } from '../../src/lib/campaign-stance';
import { ownWordsOf, withoutInstructions, isContraryToCampaign, canDraftFromGuide, type GuideSurface } from '../../src/lib/campaign-guide-state';
import type { Official } from '../../src/lib/types';
import { generateCampaignTopic } from '../../src/lib/campaign-topic';
import { openingQuestion } from '../../src/lib/opening-question';
import { extractJSON, deDash } from '../../src/lib/claude';
import { splitSentences } from '../../src/lib/sentences';
const topicCache = new Map<string, string | null>();
const TOPIC_FILE = process.env.TOPIC_FILE ?? '/private/tmp/claude-501/-Users-jaredbusker/9f778453-36c0-43fd-bd0f-958de2825fad/scratchpad/sample-tests/round7-full/topics.json';
const TOPICS: Record<string, string | null> = fs.existsSync(TOPIC_FILE) ? JSON.parse(fs.readFileSync(TOPIC_FILE, 'utf8')) : {};

// The key is the owner's production key. Every model request is counted here, at the network.
const CAP = Number(process.env.EVAL_CALL_CAP ?? 400);
const [outDirArg] = process.argv.slice(2);
const CALL_LOG = process.env.EVAL_CALL_LOG ?? '/private/tmp/claude-501/-Users-jaredbusker/9f778453-36c0-43fd-bd0f-958de2825fad/scratchpad/sample-tests/round7-full/calls.jsonl';
fs.mkdirSync(outDirArg, { recursive: true });
let calls = fs.existsSync(CALL_LOG) ? fs.readFileSync(CALL_LOG, 'utf8').split('\n').filter(Boolean).length : 0;
let phase = 'setup';
interface DraftCall { model: string; correction: string | null; text: string }
let draftCalls: DraftCall[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith('https://api.anthropic.com/')) throw new Error(`eval: request to ${url} refused (model calls only)`);
  calls = fs.existsSync(CALL_LOG) ? fs.readFileSync(CALL_LOG, 'utf8').split('\n').filter(Boolean).length : 0;
  if (calls + 1 > CAP) throw new Error(`call cap ${CAP} reached at ${phase}`);
  calls++;
  let body: { model?: string; stream?: boolean; system?: unknown } = {};
  try { body = JSON.parse(String(init?.body ?? '{}')); } catch { /* not json */ }
  fs.appendFileSync(CALL_LOG, JSON.stringify({ n: calls, script: 'r7-campaign.ts', side: process.env.WHICH || '', phase, model: body.model, stream: !!body.stream, at: new Date().toISOString() }) + '\n');
  const res = await realFetch(input, init);
  if (phase.endsWith(':letter') && !body.stream && res.ok) {
    try {
      const j = (await res.clone().json()) as { content?: { text?: string }[] };
      const sys = typeof body.system === 'string' ? body.system : JSON.stringify(body.system ?? '');
      const tail = sys.split('0|1|2}}').pop() ?? '';
      const corr = sys.includes('0|1|2}}') ? tail.replace(/\\n/g, ' ').replace(/["\]}]+$/, '').trim() : '';
      draftCalls.push({ model: String(body.model), correction: corr ? corr.slice(0, 1200) : null, text: (j.content ?? []).map((c) => c.text ?? '').join('') });
    } catch { /* ignore */ }
  }
  return res;
}) as typeof fetch;

const CHEAP = 'claude-haiku-4-5-20251001';

interface Conv {
  n: number; id: string; title: string; topic?: string | null; level: 'federal' | 'state' | 'local'; body: string; orgPosition: string;
  campaign: CampaignGuideCampaign & { id: string }; ask: string | null; coverage: 'all' | 'fit'; stance?: 'support' | 'oppose' | 'undecided';
  stageGoal?: string | null;
  surface?: GuideSurface;
  person: string; manner: string; opening: string;
  writeItAfter?: number;
  declineAt?: number;
  simTokens?: number;
  scripted?: string[];
  /** Exact lines at given user-turn indexes (0 = the first message); other turns are simulated. */
  scriptedAt?: Record<number, string>;
}

import { CONVS as RAW } from './r7-campaign-personas';
// Round-seven replay: each person's lines from the saved transcripts are sent as scripted lines, so only the judge and the guide's wording are live calls.
const LINES: Record<string, string[]> = JSON.parse(fs.readFileSync(path.join(__dirname, 'r7c-lines.json'), 'utf8'));
const CONVS = (RAW as unknown as Conv[]).map((c) => ({ ...c, campaign: { ...c.campaign, ask: c.ask }, scripted: LINES[c.id] ?? c.scripted })) as Conv[];

const readAll = async (s: ReadableStream<Uint8Array>) => { const r = s.getReader(); const d = new TextDecoder(); let o = ''; for (;;) { const { done, value } = await r.read(); if (done) break; o += d.decode(value, { stream: true }); } return o; };

async function simulate(conv: Conv, msgs: Transcript[]): Promise<string> {
  const system = `You play a real person typing to a letter-writing guide for a campaign. You are not an AI and never say so. Reply with only what this person would type in the chat, no quotes, no stage directions.

Who you are: ${conv.person}

Manner: ${conv.manner}

Rules: answer only the question you were asked, using only the facts above; do not add facts that are not above (if asked something not covered, say you are not sure or give a short plausible non-specific answer). Never volunteer the rest of your story unprompted. Keep to your manner and length.`;
  const user = msgs.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n') + '\n\nWrite your next message.';
  return (await callClaude(system, user, conv.simTokens ?? 160, { model: CHEAP, temperature: 0.7, feature: 'eval-sim-person' })).trim();
}

interface TurnLog { user: string; userSource: string; judge: string | null; judgeNote: string | null; verdict: unknown; line: string; source: string; piece: string; words: number; rejected: { wording: string; why: string }[]; handoff: boolean; reason?: string; calls: number; fixed?: string | null; fallback?: string | null; withheldNow?: string[] }

async function runConv(conv: Conv, outDir: string) {
  console.log(`@@START ${conv.id}${process.env.LETTER_ONLY ? ' letter-again' : ''}`);
  const start = calls;
  const lang = conv.campaign.language === 'es' ? 'es' : 'en';
  // LETTER_ONLY=1: replay a saved transcript and draft the letter once more (to see whether a letter result repeats).
  const replay = process.env.LETTER_ONLY ? JSON.parse(fs.readFileSync(path.join(process.env.REPLAY_FROM ?? outDir, `${conv.id}.json`), 'utf8')) : null;
  // The topic phrase, as the route gets it: one cheap model call per campaign (cached by the product), null on failure.
  if (replay) conv.topic = replay.conv.topic;
  else if (process.env.TOPICS_FROM && fs.existsSync(path.join(process.env.TOPICS_FROM, `${conv.id}.json`))) conv.topic = JSON.parse(fs.readFileSync(path.join(process.env.TOPICS_FROM, `${conv.id}.json`), 'utf8')).conv.topic;
  else if (TOPICS[conv.campaign.id] !== undefined) conv.topic = TOPICS[conv.campaign.id];
  else if (topicCache.has(conv.campaign.id)) conv.topic = topicCache.get(conv.campaign.id);
  else { phase = `${conv.id}:topic`; conv.topic = await generateCampaignTopic({ ...conv.campaign, ask: conv.ask, bill_level: conv.level === 'local' ? null : conv.level } as never, undefined, 8000); topicCache.set(conv.campaign.id, conv.topic ?? null); TOPICS[conv.campaign.id] = conv.topic ?? null; fs.writeFileSync(TOPIC_FILE, JSON.stringify(TOPICS, null, 2)); }
  const greeting = participateCopy(lang).guideGreeting(conv.topic, { openingQuestion: openingQuestion(conv.campaign), billRef: conv.campaign.bill_ref ?? null });
  const msgs: Transcript[] = [{ role: 'assistant', content: greeting }];
  const log: TurnLog[] = [];
  // NEW side: sentences the guide withheld, as the client keeps them from the X-Guide-Withheld header and sends them back.
  let withheld: string[] = replay?.withheld ?? [];
  let questions = 0;
  let reason = 'max turns';
  if (replay) {
    for (const t of replay.log as TurnLog[]) { msgs.push({ role: 'user', content: t.user }); msgs.push({ role: 'assistant', content: t.line }); log.push(t); if (!t.piece.startsWith('say:') && t.piece !== 'handoff') questions++; }
    reason = `${replay.reason} (transcript replayed; letter drafted again)`;
  }
  for (let t = 0; t < (replay ? 0 : 8); t++) {
    const before = calls;
    let user: string;
    let userSource = 'simulated';
    phase = `${conv.id}:person`;
    if (conv.scripted) { if (t >= conv.scripted.length) { reason = 'scripted lines ended'; break; } user = conv.scripted[t]; userSource = 'scripted'; }
    else if (t === 0) { user = conv.opening; userSource = 'scripted opening'; }
    else if (conv.scriptedAt?.[t]) { user = conv.scriptedAt[t]; userSource = 'scripted (exact)'; }
    else if (conv.writeItAfter && questions >= conv.writeItAfter) { user = 'just write it'; userSource = 'scripted'; }
    else if (conv.declineAt && questions === conv.declineAt && !log.some((l) => l.userSource === 'scripted decline')) { user = lang === 'es' ? 'Prefiero no decirlo.' : 'I’d rather not say.'; userSource = 'scripted decline'; }
    else user = await simulate(conv, msgs);
    msgs.push({ role: 'user', content: user });
    let judgeRaw: string | null = null;
    const r = await campaignGuideTurn({
      campaign: { ...conv.campaign, stage_goal: conv.stageGoal ?? null, bill_level: conv.level === 'local' ? null : conv.level } as never, stance: conv.stance ?? null, topic: conv.topic, messages: msgs, surface: conv.surface ?? 'page', withheld: withheld.length ? withheld.slice(-20) : undefined,
      judge: async (system, u) => { phase = `${conv.id}:judge`; judgeRaw = await callClaude(system, u, CAMPAIGN_JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(12000), feature: 'campaign-guide-judge' }); return judgeRaw; },
      complete: async (system, turns, feature) => { phase = `${conv.id}:wording`; return readAll(callClaudeStreamFast(system, turns, CAMPAIGN_GUIDE_MAX_TOKENS, undefined, feature)); },
    });
    const got = ((r as unknown as { withheld?: string[] }).withheld ?? []);
    if (got.length) withheld = [...new Set([...withheld, ...got])];
    if (r.kind === 'question') questions++;
    log.push({
      user, userSource, judge: judgeRaw, judgeNote: r.judgeNote, verdict: r.judged, line: r.reply,
      source: r.source, piece: r.kind === 'question' ? 'question' : r.kind === 'say' ? `say:${r.fixed}` : 'handoff', fixed: r.fixed, fallback: r.fallback,
      words: r.state.counters.answerWords, rejected: r.hits.map((h) => ({ wording: h.wording, why: `${h.tier}:${h.guard}@${h.attempt}: ${h.why}` })), handoff: r.kind === 'handoff', reason: r.closeReason ?? undefined, calls: calls - before, withheldNow: got,
    });
    msgs.push({ role: 'assistant', content: r.reply });
    if (r.kind === 'handoff') { reason = r.closeReason ?? 'handoff'; break; }
    if (r.kind === 'say' && r.fixed === 'crisis') { reason = 'crisis'; break; }
  }
  const guideCalls = calls - start;

  // The letter, as the route drafts it: their own turns as personalWhy, the whole chat as the interview.
  phase = `${conv.id}:letter`;
  draftCalls = [];
  const warnings: string[] = [];
  const realWarn = console.warn;
  const realInfo = console.info;
  console.warn = (...a: unknown[]) => { warnings.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
  console.info = (...a: unknown[]) => { warnings.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
  const c = conv.campaign;
  // As the client builds them: only their own words (minus instructions to the guide, accusations, "just write it"), and the chat without those turns.
  const own = (ownWordsOf as unknown as (m: Transcript[], w: string[]) => string[])(msgs, withheld).join('\n\n');
  const campaignForDraft = { headline: c.headline, description: c.description, direction: c.direction ?? null, message_template: c.message_template ?? null, ask: conv.ask, is_official: !!c.is_official, bill_ref: c.bill_ref ?? null, bill_title: c.bill_title ?? null, stage_goal: conv.stageGoal ?? null, bill_level: conv.level === 'local' ? null : conv.level, target_level: conv.level, talking_points_coverage: conv.coverage };
  let letter: Record<string, unknown> = {};
  let status = 0;
  const contraryView = isContraryToCampaign(msgs, { is_official: !!c.is_official, direction: c.direction ?? null });
  const canDraft = canDraftFromGuide(msgs, { open: !!c.is_official && !c.direction && conv.stance !== 'support' && conv.stance !== 'oppose', openingQuestion: !!openingQuestion(c), contrary: contraryView });
  const wantLetter = !contraryView && (!process.env.LETTER_IDS || process.env.LETTER_IDS.split(',').some((id) => conv.id.startsWith(id)));
  if (!wantLetter) { status = -1; letter = { note: contraryView ? 'no letter: the client shows no draft button to someone against a fixed-position campaign' : 'chat only: no letter drafted for this person' }; console.warn = realWarn; console.info = realInfo; }
  else try {
    const res = await draftCoreMessage(
      { campaignSlug: 'eval', personalWhy: own.slice(0, 4000), interview: (withoutInstructions as unknown as (m: Transcript[], w: string[]) => Transcript[])(msgs.filter((m) => m.content.trim()), withheld).slice(-30), stance: c.is_official ? conv.stance ?? undefined : undefined } as never,
      campaignForDraft,
    );
    status = res.status;
    letter = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  } finally { console.warn = realWarn; console.info = realInfo; }
  const letterCalls = calls - start - guideCalls;


  // The envelope, as the client builds it for each official (no model call): opening, core, closer.
  const off = (o: Partial<Official>): Official => ({ id: o.name ?? 'x', name: 'Jordan Reyes', lastName: 'Reyes', title: 'Senator', level: 'federal', party: 'I', state: 'NV', ...o } as Official);
  const officials: Official[] = conv.level === 'federal'
    ? [off({ name: 'Jordan Reyes', title: 'Senator', level: 'federal', chamber: 'senate' }), off({ name: 'Casey Lund', lastName: 'Lund', title: 'Representative', level: 'federal', chamber: 'house', district: '2' })]
    : conv.level === 'state'
    ? [off({ name: 'Jordan Reyes', title: 'State Senator', level: 'state', chamber: 'upper', district: '15' }), off({ name: 'Casey Lund', lastName: 'Lund', title: 'Assemblymember', level: 'state', chamber: 'lower', district: '27' })]
    : conv.body.includes('School') ? [off({ name: 'Casey Lund', lastName: 'Lund', title: 'School Board Trustee', level: 'local', district: 'C' })]
    : conv.body.includes('County') ? [off({ name: 'Casey Lund', lastName: 'Lund', title: 'County Commissioner', level: 'local', district: '2' })]
    : [off({ name: 'Casey Lund', lastName: 'Lund', title: 'Council Member', level: 'local', district: '3' }), off({ name: 'Morgan Diaz', lastName: 'Diaz', title: 'Mayor', level: 'local' })];
  const resolved = resolveCampaignStance(c as never, msgs, conv.stance ?? null);
  // As the client sets it: the stance step's answer on an official weigh-in, else the campaign's direction.
  const verb: 'support' | 'oppose' | null = c.is_official ? (conv.stance === 'oppose' ? 'oppose' : conv.stance === 'support' ? 'support' : null) : c.direction === 'oppose' ? 'oppose' : 'support';
  const SENDERS = [['Pat Sample', 'pat.sample@example.com'], ['Lee Ortiz', 'lee.ortiz@example.com'], ['Sam Whitfield', 'sam.whitfield@example.com']];
  const envFor = (senderName: string, senderKey: string) => status === 200 && letter.body ? officials.map((o) => ({ sender: senderName, to: `${o.title} (${o.level}${o.chamber ? ', ' + o.chamber : ''})`, ...buildEnvelope(String(letter.body), o, {
    intent: 'persuade', committeeName: null, verb, billRef: c.bill_ref ?? null, stageGoal: conv.stageGoal ?? null, headline: c.headline, senderName, city: 'Reno', stateCode: 'NV', zip: '89501',
    coreSubject: (letter.subject as string) ?? null, personalSubject: typeof letter.subject_personal === 'string' ? letter.subject_personal : null, coreSubjectDrafted: letter.subject_drafted === true, senderKey, senderStreet: '410 Ralston St', subjectLanguage: 'en', coreOpening: (letter.opening as string) ?? null, coreAsk: (letter.ask as string) ?? null, topicPhrase: conv.topic ?? null,
    campaignText: [c.description, conv.ask, c.message_template].filter(Boolean).join(' '), originalWords: (letter.original as never) ?? null, signature: o.level !== 'federal',
  }) })) : [];
  const envelopes = envFor(SENDERS[0][0], SENDERS[0][1]);
  const subjectsBySender = SENDERS.map(([n, k]) => ({ sender: n, subjects: envFor(n, k).map((e) => `${e.to}: ${e.subject}`) }));

  // What code changed after the model's draft: the draft closest to the final body, sentence by sentence, and the frame fields.
  const mainD = draftCalls.filter((d) => d.model !== CHEAP).map((d) => ({ d, j: extractJSON(d.text) as Record<string, unknown> | null })).filter((x) => x.j && typeof x.j.body === 'string');
  const norm = (x: string) => x.replace(/\s+/g, ' ').trim();
  const finalS = letter.body ? splitSentences(String(letter.body)).map(norm) : [];
  let after: Record<string, unknown> | null = null;
  if (mainD.length && finalS.length) {
    const scored = mainD.map((x, i) => { const ds = splitSentences(deDash(String(x.j!.body))).map(norm); return { i, ds, j: x.j!, hit: ds.filter((q) => finalS.includes(q)).length / Math.max(1, ds.length) }; });
    const best = scored.reduce((a, b) => (b.hit >= a.hit ? b : a));
    after = { draftUsed: best.i + 1, ofDrafts: mainD.length, removedOrChanged: best.ds.filter((q) => !finalS.includes(q)), addedOrChanged: finalS.filter((q) => !best.ds.includes(q)),
      subject: { model: best.j.subject ?? null, final: letter.subject ?? null, personal: letter.subject_personal ?? null, drafted: letter.subject_drafted ?? null, reason: letter.subject_reason ?? null },
      opening: { model: best.j.opening ?? null, final: letter.opening ?? null }, standing: best.j.standing ?? null, ask: { model: best.j.ask ?? null, final: letter.ask ?? null } };
  }
  const points = parseTalkingPoints(c.message_template);
  const body = String(letter.body ?? '');
  const cov = talkingPointCoverage(body, points);
  const full = [letter.opening, letter.body, letter.ask].filter(Boolean).join(' ');
  const wc = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
  const pasted = points.filter((p) => body.toLowerCase().includes(p.trim().replace(/[.!?]+$/, '').toLowerCase()));

  const sources: Record<string, number> = {};
  const rejections: Record<string, number> = {};
  for (const t of log) {
    if (t.piece.startsWith('say:') || t.piece === 'handoff') continue;
    sources[t.source] = (sources[t.source] ?? 0) + 1;
    for (const x of t.rejected) { const code = x.why.split(':')[0]; rejections[code] = (rejections[code] ?? 0) + 1; }
  }
  const stance = detectStance(msgs);
  const result = { conv: { n: conv.n, id: conv.id, title: conv.title, topic: conv.topic, level: conv.level, orgPosition: conv.orgPosition, coverage: conv.coverage, effectiveCoverage: effectiveCoverage(campaignForDraft), ask: conv.ask, campaign: c, person: conv.person, manner: conv.manner }, greeting, log, sources, rejections, stance, questions, reason, guideCalls, letterCalls, letter: { status, ...letter }, points, codeCoverage: cov, pasted, draftCalls, warnings, after, envelopes, subjectsBySender, contraryView, canDraft, withheld, ownWordsPosted: own, side: process.env.WHICH, surface: conv.surface ?? 'page', resolvedStance: resolved };
  const outId = process.env.LETTER_ONLY && !process.env.REPLAY_FROM ? `${conv.id}-letter-again` : conv.id;
  fs.writeFileSync(path.join(outDir, `${outId}.json`), JSON.stringify(result, null, 2));

  const mainDrafts = draftCalls.filter((d) => d.model !== CHEAP);
  const md = [
    `# ${conv.n}. ${conv.title}`,
    '',
    `- Headline: ${c.headline}`,
    `- Description: ${c.description}`,
    `- Topic phrase (model-made, as the route makes it): "${conv.topic}". Opening question set by the organization: ${openingQuestion(c) ?? 'none'}. Bill: ${c.bill_ref ?? 'none'}. Level: ${conv.level} (${conv.body}). Language: ${lang}.`,
    `- Position: ${conv.orgPosition}. Ask: ${conv.ask ?? 'none written by the organization'}. Stage goal: ${conv.stageGoal ?? 'none'}. Surface: ${conv.surface ?? 'page'}.`,
    `- Talking points coverage set: ${conv.coverage}; effective: ${effectiveCoverage(campaignForDraft)}. The app's parser reads ${points.length} point(s):`,
    ...points.map((p, i) => `  ${i + 1}. ${p}`),
    '',
    `Simulated person (claude-haiku-4-5): ${conv.person}`,
    `Manner: ${conv.manner}`,
    '',
    '## Conversation',
    '',
    `**Guide** [fixed; greeting]: ${greeting.replace(/\n+/g, ' / ')}`,
    '',
    ...log.flatMap((t, i) => [
      `### Turn ${i + 1}`,
      `**Person** (${t.userSource}): ${t.user}`,
      '',
      `**Judge:** ${t.judge ? '`' + t.judge.replace(/\s+/g, ' ') + '`' : 'not consulted'}${t.judgeNote ? ` (failed: ${t.judgeNote}; code rule used)` : ''}`,
      '',
      `**Guide** [source: ${t.source === 'model' ? 'model first try' : t.source}; piece: ${t.piece}${t.reason ? `; reason: ${t.reason}` : ''}]: ${t.line}`,
      ...((t as unknown as { withheldNow?: string[] }).withheldNow?.length ? ['', `Withheld from the letter this turn: ${JSON.stringify((t as unknown as { withheldNow?: string[] }).withheldNow)}`] : []),
      '',
      ...(t.rejected.length ? [`Rejected wording: ${t.rejected.map((x) => `"${x.wording.trim()}" rejected by ${x.why}`).join('; ')}`, ''] : []),
      `Running answer words: ${t.words}. Model calls this turn: ${t.calls}.`,
      '',
    ]),
    `Question sources: ${JSON.stringify(sources)}. Validator rejections: ${JSON.stringify(rejections)}. Stance detected in their words: ${stance ?? 'none'}.`,
    `Questions asked: ${questions}. Hand-off reason: ${reason}. Guide-stage calls (judge, wording, simulated person): ${guideCalls}.`,
    '',
    '## Letter',
    '',
    `Own words posted to the drafter: ${own.replace(/\n+/g, ' / ')}`,
    '',
    ...(status !== 200 ? [`Response body: \`${JSON.stringify(letter)}\``, ''] : []),
    `Status ${status}. Letter-stage calls: ${letterCalls} (${mainDrafts.length} draft(s) on the main model, ${draftCalls.length - mainDrafts.length} on the cheap model for translation or point checks). Words (opening + body + ask): ${wc(full)}; body ${wc(body)}.`,
    '',
    `Subject: ${letter.subject ?? ''}`,
    '',
    `Opening: ${letter.opening ?? '(none returned)'}`,
    '',
    body,
    '',
    `Ask: ${letter.ask ?? '(none returned)'}`,
    '',
    ...(letter.body_es ? ['### Spanish reading copy (body_es)', '', String(letter.body_es), ''] : []),
    ...(letter.original ? ['### Original appended', '', '```', JSON.stringify(letter.original, null, 2), '```', ''] : []),
    ...(envelopes.length ? ['### As each official would receive it (envelope built in code)', '', ...envelopes.flatMap((e) => [`**To: ${e.to}** | Subject: ${e.subject}`, '', '```', e.body, '```', ''])] : []),
    '### Subject each of three senders would get (same letter, different sender key)', '', ...subjectsBySender.flatMap((s) => s.subjects.map((x) => `- ${s.sender} -> ${x}`)), '', `Client state at the end of the chat: contrary view ${contraryView}; draft button enabled ${canDraft}.`, '',
    '### Changes made by code after the draft',
    '',
    after ? '```\n' + JSON.stringify(after, null, 2) + '\n```' : '(no draft to compare)',
    '',
    `Returned fields: subject_drafted=${letter.subject_drafted}; subject_personal=${JSON.stringify(letter.subject_personal ?? null)}; subject_reason=${JSON.stringify(letter.subject_reason ?? null)}`,
    '',
    '### Machine notes (not the grade)',
    '',
    `Code coverage check on the final body: covered ${cov.covered.length} of ${points.length}; not confirmed by the word check: ${cov.missing.length ? cov.missing.map((p) => `"${p}"`).join('; ') : 'none'}.`,
    `Points present word for word in the body: ${pasted.length ? pasted.map((p) => `"${p}"`).join('; ') : 'none'}.`,
    `Drafting warnings: ${warnings.length ? warnings.join(' | ') : 'none'}.`,
    ...mainDrafts.flatMap((d, i) => [``, `Draft attempt ${i + 1}${d.correction ? ` (correction sent: ${d.correction.replace(/\s+/g, ' ')})` : ''}:`, '', '```', d.text.trim(), '```']),
  ].join('\n');
  fs.writeFileSync(path.join(outDir, `${outId}.md`), md);
  return result;
}

(async () => {
  const [outDir, ...ids] = process.argv.slice(2);
  fs.mkdirSync(outDir, { recursive: true });
  for (const conv of CONVS) {
    if (ids.length && !ids.some((i) => conv.id.startsWith(i))) continue;
    try { const r = await runConv(conv, outDir); console.log(`${conv.id}: ${r.questions} questions, ${r.reason}, guide ${r.guideCalls} calls, letter ${r.letterCalls} calls, letter status ${r.letter.status}; total ${calls}`); }
    catch (e) { console.error(`${conv.id} failed:`, e instanceof Error ? e.message : e); if (String(e).includes('call cap')) break; }
  }
  console.log('model calls so far (all invocations, from the log):', calls);
})();
