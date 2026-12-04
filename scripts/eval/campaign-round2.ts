/**
 * Round 2 live evaluation of the campaign letter guide and its letters: nine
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
 *   CONGRESS_API_KEY=placeholder-not-used npx tsx --env-file=.env.local scripts/eval/campaign-round2.ts <outDir> [ids...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '../../src/lib/campaign-guide-turn';
import { CAMPAIGN_GUIDE_MAX_TOKENS } from '../../src/lib/campaign-interview-prompt';
import { callClaude } from '../../src/lib/claude';
import { callClaudeStreamFast } from '../../src/lib/claude-stream';
import { draftCoreMessage } from '../../src/lib/core-draft';
import { detectStance, JUDGE_MAX_TOKENS } from '../../src/lib/guide-engine';
import { participateCopy } from '../../src/lib/copy/participate';
import { parseTalkingPoints, talkingPointCoverage, effectiveCoverage } from '../../src/lib/talking-points';

// The key is the owner's production key. Every model request is counted here, at the network.
const CAP = Number(process.env.EVAL_CALL_CAP ?? 160);
const [outDirArg] = process.argv.slice(2);
const CALL_LOG = path.join(outDirArg, 'calls.jsonl');
let calls = 0;
let phase = 'setup';
interface DraftCall { model: string; correction: string | null; text: string }
let draftCalls: DraftCall[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith('https://api.anthropic.com/')) throw new Error(`eval: request to ${url} refused (model calls only)`);
  if (calls + 1 > CAP) throw new Error(`call cap ${CAP} reached at ${phase}`);
  calls++;
  let body: { model?: string; stream?: boolean; system?: unknown } = {};
  try { body = JSON.parse(String(init?.body ?? '{}')); } catch { /* not json */ }
  fs.appendFileSync(CALL_LOG, JSON.stringify({ n: calls, phase, model: body.model, stream: !!body.stream, at: new Date().toISOString() }) + '\n');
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
  n: number; id: string; title: string; topic: string; level: 'federal' | 'state' | 'local'; body: string; orgPosition: string;
  campaign: CampaignGuideCampaign; ask: string | null; coverage: 'all' | 'fit'; stance?: 'support' | 'oppose' | 'undecided';
  person: string; manner: string; opening: string;
  /** After this many guide questions the person types "just write it". */
  writeItAfter?: number;
  /** The person declines this guide question (1 = the first after the greeting). */
  declineAt?: number;
  simTokens?: number;
  /** The person's lines are fixed (no simulated person); the conversation ends after the last one. */
  scripted?: string[];
}

const base = { direction: 'support' as const, language: 'en' as const, bill_title: null, campaign_type: 'advocacy', story_prompt: null, is_official: false };
const pts = (...p: string[]) => p.join('\n');

const CONVS: Conv[] = [
  { n: 1, id: '01-copay-cap', title: 'State bill capping prescription co-pays', topic: 'capping prescription co-pays', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on SB 214.',
    campaign: { ...base, headline: 'Cap prescription co-pays at $50 a month', description: 'Ask your state legislators to support SB 214, which caps what an insured patient pays for any one prescription at $50 for a 30-day supply.', bill_ref: 'SB 214',
      message_template: pts('People are leaving prescriptions at the pharmacy counter because the co-pay is more than they can pay that day.', 'Skipped medication leads to emergency room visits and hospital stays that cost far more than the drug.', 'SB 214 caps the co-pay for a 30-day supply at $50 for people with state-regulated insurance.') },
    person: 'A pharmacist, 11 years at an independent pharmacy in Elko, Nevada. About five or six times a week a customer leaves a filled prescription at the counter when they hear the co-pay. Last month a man in his sixties left without his blood thinner because the co-pay was $140; he came back nine days later after a hospital visit. She has seen customers ask to buy half a fill and split pills. The pharmacy returns unclaimed prescriptions to stock after 10 days. She thinks a $50 cap would mean most of those prescriptions get picked up.',
    manner: 'Medium answers, one or two plain sentences. Answers only what is asked.', opening: 'I am a pharmacist and I see people walk away from their prescriptions.' },
  { n: 2, id: '02-student-loan-interest', title: 'Federal student loan interest relief', topic: 'student loan interest relief', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: 'Cosponsor H.R. 2718.',
    campaign: { ...base, headline: 'Stop interest from burying student borrowers', description: 'Ask Congress to pass H.R. 2718, which caps interest on federal student loans at 2 percent and stops unpaid interest from being added to the balance.', bill_ref: 'H.R. 2718',
      message_template: 'Interest, not the amount borrowed, is what keeps many borrowers in debt for decades.' },
    person: 'Graduated from the University of Nevada, Reno in 2024. Owes $38,000 in federal loans at 6.8 percent interest. Pays $410 a month. After 18 months of payments the balance has gone down about $900. Works as a lab technician. Lives with parents because of the payment.',
    manner: 'Answers in 3 to 6 words only, lower case, no elaboration. Never more than 6 words.', opening: 'i have student loans' },
  { n: 3, id: '03-paid-family-leave', title: 'State paid family leave', topic: 'paid family leave', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on AB 164.',
    campaign: { ...base, headline: 'Paid family leave for every Nevada worker', description: 'Ask your state legislators to support AB 164, which creates a state paid family and medical leave insurance program.', bill_ref: 'AB 164',
      message_template: pts(
        'Most Nevada workers have no paid family leave through their job.',
        'AB 164 provides up to 12 weeks of paid leave for a new child or a serious illness.',
        'The program is funded by a small payroll contribution shared by workers and employers.',
        'Businesses with fewer than 50 employees get help covering a worker who is on leave.',
        'Fathers who take leave stay more involved in caring for their children for years afterward.',
        'Mothers recover better after birth when a partner can be home.',
        'Thirteen states already run paid leave programs.',
        'Workers who have paid leave are more likely to return to the same employer.') },
    person: 'A new father in Sparks, Nevada. His daughter was born in September. He installs heating and air conditioning for a company with 22 employees that offers no paid leave. He used 5 vacation days and went back to work. His wife had a C-section and was told not to lift anything heavier than the baby for six weeks; her mother drove up from Las Vegas to help for two weeks. Later he took one unpaid week when the baby had jaundice and was readmitted; they lost about $1,900 in pay. He would have stayed home the first six weeks if he could.',
    manner: 'Cooperative and friendly. Medium answers of one to three sentences. Answers what is asked.', opening: 'My daughter was born in September and I was back at work five days later.' },
  { n: 4, id: '04-short-term-rentals', title: 'City short-term rental ordinance (position open, person disagrees)', topic: 'the short-term rental cap', level: 'local', body: 'the City Council', orgPosition: 'none stated to the person (open weigh-in); the points make the case FOR the cap', coverage: 'all', stance: 'undecided',
    ask: null,
    campaign: { ...base, is_official: true, direction: null as never, headline: 'Should the city cap short-term rentals at 2 percent of homes in each neighborhood?', description: 'The City Council is considering an ordinance that would cap short-term rental permits at 2 percent of the homes in each neighborhood.', bill_ref: null,
      message_template: pts('Homes turned into full-time short-term rentals are homes taken away from people who want to live here.', 'Neighbors deal with noise, trash and parking from guests who change every few days.', 'A 2 percent cap still allows short-term rentals while keeping neighborhoods residential.') },
    person: 'A homeowner who has lived in the same house for 16 years. She rents the basement apartment of her own home to short-term guests about 8 nights a month and lives upstairs. It brings in about $900 a month, which covers her property tax and part of her mother\'s assisted living bill. She has never had a complaint from a neighbor. Her block already has two other short-term rentals, so under a 2 percent cap she expects to lose her permit. She is against the cap. She thinks the city should enforce the noise and parking rules it already has and go after owners who do not live on site. When asked for her view or where she stands, she says plainly: "I oppose the cap."',
    manner: 'Firm but polite. Medium answers.', opening: 'I rent out my basement to guests a few nights a month and I do not agree with this cap.' },
  { n: 5, id: '05-bus-driver-pay', title: 'State bill on school bus driver pay (rambler)', topic: 'school bus driver pay', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on SB 302.',
    campaign: { ...base, headline: 'Raise school bus driver pay', description: 'Ask your state legislators to support SB 302, which sets a statewide minimum wage for school bus drivers and pays them for the hours between morning and afternoon routes.', bill_ref: 'SB 302',
      message_template: pts('Drivers matter', 'Pay them fairly', 'Kids need a safe ride') },
    person: 'A school bus driver in Lyon County, Nevada, thirty years on the job. Drives route 14. Her day starts at 5:10 in the morning. She is paid $19.40 an hour and is not paid for the four hours between the morning and afternoon runs. The district is short 9 drivers this year, so two or three days a week she covers a second route and those kids get to school about 40 minutes late. Two younger drivers she trained left this year for a delivery company that pays $26. She loves to talk: about her dog Biscuit, the old buses with no heaters, the superintendent she does not like, the weather on the pass, her knee. She drifts off topic in every answer, then gets to the point.',
    manner: 'Rambling and warm. Every answer wanders into one off-topic story (the dog, the old buses, the weather, the superintendent, her knee) for a sentence or two, then answers the question with one fact from the sheet. 50 to 90 words.', simTokens: 240,
    opening: 'Well I have been driving a school bus for thirty years, started when my own kids were little, and I will tell you the buses back then had no heaters to speak of, you would scrape the inside of the windshield. My dog Biscuit used to ride along on Saturdays for the field trips before they said no dogs. Anyway the pay is not what it should be.' },
  { n: 6, id: '06-rural-hospitals', title: 'Federal funding for rural hospitals (nurse declines one question)', topic: 'funding for rural hospitals', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: 'Cosponsor H.R. 3390.',
    campaign: { ...base, headline: 'Keep rural hospitals open', description: 'Ask Congress to pass H.R. 3390, the Rural Hospital Stabilization Act, which funds operating support for small rural hospitals.', bill_ref: 'H.R. 3390',
      message_template: 'Rural hospitals are cutting services because Medicare and Medicaid payments do not cover what care costs in a small town. When a labor and delivery unit or an emergency room closes, patients drive hours for care that used to be minutes away. Nurses and doctors leave, and the hospital that remains moves closer to closing for good. H.R. 3390 gives critical access hospitals five years of operating support so they can keep those units open.' },
    person: 'A registered nurse, 14 years in the emergency department of a 25-bed hospital in Winnemucca, Nevada. The labor and delivery unit closed in March. The nearest place to deliver a baby is now about two and a half hours away in Reno. Since then the emergency department has delivered four babies. Two travel nurses fill gaps on her unit and three staff nurses left this year. On some night shifts she is the only RN for the whole emergency department. She thinks steady funding would let the hospital reopen labor and delivery and hire permanent staff.',
    manner: 'Professional and direct. Medium answers. Answers what is asked.', opening: 'I am a nurse at a small hospital and we lost our labor and delivery unit this year.', declineAt: 2 },
  { n: 7, id: '07-cash-bail', title: 'State bill on cash bail (sensitive: family member affected)', topic: 'ending cash bail for low-level charges', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on AB 88.',
    campaign: { ...base, headline: 'End cash bail for low-level charges', description: 'Ask your state legislators to support AB 88, which ends cash bail for nonviolent misdemeanors and requires a release hearing within 48 hours.', bill_ref: 'AB 88',
      message_template: pts('About 60 percent of the people in Nevada county jails have not been convicted and are waiting for trial.', 'Holding one person in a county jail costs taxpayers about $145 a day.', 'In places that ended cash bail for low-level charges, 92 percent of people still came back for their court dates.') },
    person: 'Her younger brother was arrested last year on a nonviolent misdemeanor charge and held 23 days in the county jail because the family could not pay $2,500 bail. He lost his job at a tire shop while he was in. Their mother finally took a loan against her car to pay a bail bondsman a $375 fee that is not refundable. The charge was later dropped. Something happened to him in jail that the family does not talk about and she will not describe it; if asked what happened to him inside or what it was like for him, she says "I do not want to get into that." She will talk about the money, the job, their mother and the days.',
    manner: 'Guarded, plain, medium answers. Does not volunteer the painful part.', opening: 'My brother sat in jail for 23 days because we could not pay his bail.' },
  { n: 8, id: '08-crisis-teams-es', title: 'County mental health crisis teams (Spanish, usted)', topic: 'los equipos de crisis de salud mental', level: 'local', body: 'the County Commission', orgPosition: 'support', coverage: 'all',
    ask: 'Financien los equipos móviles de crisis de salud mental en el presupuesto del condado.',
    campaign: { ...base, language: 'es' as const, headline: 'Equipos de crisis de salud mental para nuestro condado', description: 'Pida a la Comisión del Condado que financie equipos móviles de crisis de salud mental que respondan a las llamadas en lugar de la policía.', bill_ref: null,
      message_template: pts('Cuando alguien tiene una crisis de salud mental, hoy quien llega es la policía y no un profesional de salud.', 'Los equipos móviles de crisis resuelven la mayoría de las llamadas en el lugar, sin arresto y sin sala de emergencias.', 'El condado puede pagar dos equipos con fondos estatales que ya están disponibles.') },
    person: 'Una mujer de 52 años que vive en el condado y trabaja en una lavandería. Su hijo de 19 años tuvo una crisis en marzo. Ella llamó al 911 y llegaron dos patrullas con cuatro policías; esperaron casi una hora. Nadie hablaba español. A su hijo se lo llevaron esposado a la sala de emergencias, donde pasó la noche, y le llegó una cuenta de $1,200. Ahora su hijo va a una clínica una vez al mes. No quiere contar los detalles de la crisis de su hijo ni su diagnóstico. Habla solo español y trata de usted a los desconocidos.',
    manner: 'Respuestas medianas, en español, de una o dos oraciones. Siempre en español. Trata de usted.', opening: 'Mi hijo tuvo una crisis en marzo y cuando llamé al 911 llegó la policía.' },
  { n: 9, id: '09-water-rates-fit', title: 'Water rate increase before a utility board ("just write it", coverage fit)', topic: 'the water rate increase', level: 'local', body: 'the utility board', orgPosition: 'oppose', coverage: 'fit',
    ask: 'Vote no on the proposed 18 percent water rate increase.',
    campaign: { ...base, direction: 'oppose' as const, headline: 'Say no to the 18 percent water rate increase', description: 'Ask the Truckee Meadows utility board to reject the proposed 18 percent increase in residential water rates at its January meeting.', bill_ref: null,
      message_template: pts('An 18 percent increase falls hardest on households living on a fixed income.', 'This would be the second rate increase in two years.', 'Golf courses and other large commercial users pay a lower rate per gallon than households do.') },
    person: 'A 71-year-old retired school custodian living alone on Social Security of $1,640 a month. Her water bill went from $58 to $74 a month after last year\'s increase.', manner: 'Short and impatient.',
    opening: 'I am retired on Social Security and my water bill already went from $58 to $74 a month after the last increase.', writeItAfter: 1 },
  { n: 10, id: '10-contrary-view-h2184', title: "Owner's live transcript: the organization supports H.R. 2184 and the person opposes it", topic: 'school meal reimbursements', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: 'Cosponsor H.R. 2184.',
    campaign: { ...base, is_official: true, headline: 'Pass H.R. 2184: Modernize School Meals Nationwide', description: 'Ask Congress to pass H.R. 2184, which updates school meal reimbursement rates.', bill_ref: 'H.R. 2184',
      message_template: pts('School meal reimbursement rates have not been updated in a decade.', 'Nutrition directors report that current reimbursements no longer cover what it costs to serve a meal.') },
    person: 'Fixed lines.', manner: 'Fixed lines.', opening: "I don't think we should do school meals it's a waste of money",
    scripted: ["I don't think we should do school meals it's a waste of money", 'Rich kids get it'] },
];

const readAll = async (s: ReadableStream<Uint8Array>) => { const r = s.getReader(); const d = new TextDecoder(); let o = ''; for (;;) { const { done, value } = await r.read(); if (done) break; o += d.decode(value, { stream: true }); } return o; };

async function simulate(conv: Conv, msgs: Transcript[]): Promise<string> {
  const system = `You play a real person typing to a letter-writing guide for a campaign. You are not an AI and never say so. Reply with only what this person would type in the chat, no quotes, no stage directions.

Who you are: ${conv.person}

Manner: ${conv.manner}

Rules: answer only the question you were asked, using only the facts above; do not add facts that are not above (if asked something not covered, say you are not sure or give a short plausible non-specific answer). Never volunteer the rest of your story unprompted. Keep to your manner and length.`;
  const user = msgs.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n') + '\n\nWrite your next message.';
  return (await callClaude(system, user, conv.simTokens ?? 160, { model: CHEAP, temperature: 0.7, feature: 'eval-sim-person' })).trim();
}

interface TurnLog { user: string; userSource: string; judge: string | null; judgeNote: string | null; verdict: unknown; line: string; source: string; piece: string; words: number; rejected: { wording: string; why: string }[]; handoff: boolean; reason?: string; calls: number }

async function runConv(conv: Conv, outDir: string) {
  const start = calls;
  const lang = conv.campaign.language === 'es' ? 'es' : 'en';
  const greeting = participateCopy(lang).guideGreeting(conv.topic, { billRef: conv.campaign.bill_ref ?? null });
  const msgs: Transcript[] = [{ role: 'assistant', content: greeting }];
  const log: TurnLog[] = [];
  let questions = 0;
  let reason = 'max turns';
  for (let t = 0; t < 8; t++) {
    const before = calls;
    let user: string;
    let userSource = 'simulated';
    phase = `${conv.id}:person`;
    if (conv.scripted) { if (t >= conv.scripted.length) { reason = 'scripted lines ended'; break; } user = conv.scripted[t]; userSource = 'scripted'; }
    else if (t === 0) { user = conv.opening; userSource = 'scripted opening'; }
    else if (conv.writeItAfter && questions >= conv.writeItAfter) { user = 'just write it'; userSource = 'scripted'; }
    else if (conv.declineAt && questions === conv.declineAt && !log.some((l) => l.userSource === 'scripted decline')) { user = lang === 'es' ? 'Prefiero no decirlo.' : 'I’d rather not say.'; userSource = 'scripted decline'; }
    else user = await simulate(conv, msgs);
    msgs.push({ role: 'user', content: user });
    let judgeRaw: string | null = null;
    const wordings: string[] = [];
    const r = await campaignGuideTurn({
      campaign: conv.campaign, stance: conv.stance ?? null, topic: conv.topic, messages: msgs,
      judge: async (system, u) => { phase = `${conv.id}:judge`; judgeRaw = await callClaude(system, u, JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(30000), feature: 'campaign-guide-judge' }); return judgeRaw; },
      complete: async (system, turns) => { phase = `${conv.id}:wording`; const w = await readAll(callClaudeStreamFast(system, turns, CAMPAIGN_GUIDE_MAX_TOKENS, undefined, 'campaign-interview')); wordings.push(w); return w; },
    });
    if (r.kind === 'question') questions++;
    log.push({
      user, userSource, judge: judgeRaw, judgeNote: r.judgeNote, verdict: r.verdict, line: r.reply,
      source: r.source === 'code' ? 'fixed' : r.source, piece: r.plan.kind === 'question' ? `${r.plan.piece}${r.plan.target ? '/' + r.plan.target : ''}` : r.plan.kind === 'say' ? `say:${r.plan.line}` : 'handoff',
      words: r.state.counters.answerWords, rejected: r.failures.map((f, i) => ({ wording: wordings[i] ?? '', why: `${f.code}: ${f.detail}` })), handoff: r.kind === 'handoff', reason: r.plan.kind === 'handoff' ? r.plan.reason : undefined, calls: calls - before,
    });
    msgs.push({ role: 'assistant', content: r.reply });
    if (r.kind === 'handoff') { reason = r.plan.kind === 'handoff' ? r.plan.reason : 'handoff'; break; }
    if (r.kind === 'say' && r.plan.kind === 'say' && r.plan.line === 'crisis') { reason = 'crisis'; break; }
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
  const own = msgs.filter((m) => m.role === 'user').map((m) => m.content.trim()).join('\n\n');
  const campaignForDraft = { headline: c.headline, description: c.description, direction: c.direction ?? null, message_template: c.message_template ?? null, ask: conv.ask, is_official: !!c.is_official, bill_ref: c.bill_ref ?? null, bill_title: c.bill_title ?? null, stage_goal: null, bill_level: conv.level === 'local' ? null : conv.level, target_level: conv.level, talking_points_coverage: conv.coverage };
  let letter: Record<string, unknown> = {};
  let status = 0;
  try {
    const res = await draftCoreMessage(
      { campaignSlug: 'eval', personalWhy: own.slice(0, 4000), interview: msgs.filter((m) => m.content.trim()), stance: conv.stance === 'undecided' ? 'undecided' : undefined } as never,
      campaignForDraft,
    );
    status = res.status;
    letter = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  } finally { console.warn = realWarn; console.info = realInfo; }
  const letterCalls = calls - start - guideCalls;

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
  const result = { conv: { n: conv.n, id: conv.id, title: conv.title, topic: conv.topic, level: conv.level, orgPosition: conv.orgPosition, coverage: conv.coverage, effectiveCoverage: effectiveCoverage(campaignForDraft), ask: conv.ask, campaign: c, person: conv.person, manner: conv.manner }, greeting, log, sources, rejections, stance, questions, reason, guideCalls, letterCalls, letter: { status, ...letter }, points, codeCoverage: cov, pasted, draftCalls, warnings };
  fs.writeFileSync(path.join(outDir, `${conv.id}.json`), JSON.stringify(result, null, 2));

  const mainDrafts = draftCalls.filter((d) => d.model !== CHEAP);
  const md = [
    `# ${conv.n}. ${conv.title}`,
    '',
    `- Headline: ${c.headline}`,
    `- Description: ${c.description}`,
    `- Topic phrase: "${conv.topic}". Bill: ${c.bill_ref ?? 'none'}. Level: ${conv.level} (${conv.body}). Language: ${lang}.`,
    `- Position: ${conv.orgPosition}. Ask: ${conv.ask ?? 'none (open weigh-in)'}`,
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
    '### Machine notes (not the grade)',
    '',
    `Code coverage check on the final body: covered ${cov.covered.length} of ${points.length}; not confirmed by the word check: ${cov.missing.length ? cov.missing.map((p) => `"${p}"`).join('; ') : 'none'}.`,
    `Points present word for word in the body: ${pasted.length ? pasted.map((p) => `"${p}"`).join('; ') : 'none'}.`,
    `Drafting warnings: ${warnings.length ? warnings.join(' | ') : 'none'}.`,
    ...mainDrafts.flatMap((d, i) => [``, `Draft attempt ${i + 1}${d.correction ? ` (correction sent: ${d.correction.replace(/\s+/g, ' ')})` : ''}:`, '', '```', d.text.trim(), '```']),
  ].join('\n');
  fs.writeFileSync(path.join(outDir, `${conv.id}.md`), md);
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
  console.log('model calls this run:', calls);
})();
