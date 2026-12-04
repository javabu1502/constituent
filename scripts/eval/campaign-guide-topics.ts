/**
 * Live evaluation of the campaign letter guide across 14 topics.
 *
 * Each conversation has its own campaign (context, talking points, position)
 * and a simulated person (facts and a manner) played by the cheapest model, so
 * answers follow the guide's questions. The judge runs on the default model and
 * the wording on the cheap model, exactly as the route does. A hard call cap
 * protects the key. NOT part of the test suite; run by hand:
 *
 *   npx tsx --env-file=.env.local scripts/eval/campaign-guide-topics.ts <outDir> [ids...] [--letters]
 *
 * Writes one markdown + json file per conversation and INDEX.md to <outDir>.
 * INDEX.md and each json carry the question sources (model first try, model
 * retry, generator, fixed) and a count of each validator's rejections, and
 * the markdown lists any acknowledgement clause that was sent. Calls are
 * capped at EVAL_CALL_CAP (default 70).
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

// The key is the owner's production key: a hard cap on every call (guide wording, judge, simulated person, letter).
const CAP = Number(process.env.EVAL_CALL_CAP ?? 70);
let calls = 0;
const spend = (what: string) => { if (++calls > CAP) throw new Error(`call cap ${CAP} reached at ${what}`); };
const CHEAP = 'claude-haiku-4-5-20251001';

interface Conv {
  n: number; id: string; title: string; topic: string; level: string; orgPosition: string;
  campaign: CampaignGuideCampaign; stance?: 'support' | 'oppose' | 'undecided';
  person: string; manner: string;
  /** What they type first. */
  opening: string;
  /** Fully scripted lines (no simulated person). */
  script?: string[];
  /** After this many guide questions the person types "just write it". */
  writeItAfter?: number;
  letter?: boolean;
}

const base = { direction: 'support' as const, language: 'en' as const, bill_title: null, campaign_type: 'advocacy', story_prompt: null, is_official: false };
const pts = (...p: string[]) => p.join('\n');

const CONVS: Conv[] = [
  { n: 1, id: '01-ab1', title: 'AB1, the owner\'s conversation', topic: 'Department of Corrections vehicles', level: 'state', orgPosition: 'support',
    campaign: { ...base, headline: 'Support AB1', description: 'Ask your legislators to support AB1, which replaces aging Department of Corrections vehicles.', bill_ref: 'AB1', bill_title: 'Revises provisions relating to certain vehicles used by the Department of Corrections. (BDR 43-156)',
      message_template: pts('Staff transport people to court and hospitals every day in vehicles past their service life.', 'Replacing them costs less than the repairs and delays the state pays for now.', 'AB1 sets a replacement schedule so the fleet is never left to fail.') },
    person: '(scripted)', manner: '(scripted)', opening: 'I think we should pass this bill',
    script: ['I think we should pass this bill', 'my father works at the department of corrections.', 'they need new vehicles to be safe', 'the vans they use break down a lot', 'he drives inmates to court and medical visits'] },
  { n: 2, id: '02-child-care-subsidy', title: 'State child care subsidy funding', topic: 'child care subsidy funding', level: 'state', orgPosition: 'support', letter: true,
    campaign: { ...base, headline: 'Fund the child care subsidy', description: 'Ask the Legislature to fund the state child care subsidy so families are not left on waitlists.', bill_ref: 'SB 118',
      message_template: pts('Thousands of eligible families are on the waitlist for the child care subsidy.', 'Parents who cannot find affordable care cut their work hours or leave jobs.', 'SB 118 funds enough slots to clear the waitlist over two years.') },
    person: 'A single mother in Sparks, Nevada with two kids, ages 3 and 5. She has been on the county child care subsidy waitlist for 14 months. She pays $1,150 a month for a center. She cut her hours at a dental office from 40 to 28 a week. Her sister watches the kids on Fridays. She has missed a promotion to office manager because it needs full time.',
    manner: 'Medium answers, one or two plain sentences. Answers only what is asked.', opening: 'I am a mom on the child care waitlist and I support this.' },
  { n: 3, id: '03-school-breakfast', title: 'Universal school breakfast', topic: 'free school breakfast', level: 'state', orgPosition: 'support',
    campaign: { ...base, headline: 'Free breakfast for every public school student', description: 'Ask the Legislature to fund breakfast at no cost to every student in every public school.', bill_ref: 'SB 12',
      message_template: pts('Students who eat breakfast do better in class.', 'Schools already have the kitchens and staff to serve it.', 'Free for everyone removes the stigma of applying.') },
    person: 'A 34-year-old adult. As a child there were weeks with no breakfast at home. She does not want to talk about those years in detail. Now she is a bus driver for a school district and sees kids arrive hungry on her route. She knows the district serves breakfast only to kids who sign up.',
    manner: 'Very short answers, a few words. Does not volunteer anything.', opening: 'I was a child that was hungry' },
  { n: 4, id: '04-rent-stabilization', title: 'City rent stabilization ordinance', topic: 'rent stabilization', level: 'city', orgPosition: 'support',
    campaign: { ...base, headline: 'Pass the rent stabilization ordinance', description: 'Ask the City Council to cap annual rent increases at 5 percent.', bill_ref: null,
      message_template: pts('Rents in the city rose faster than wages for five years.', 'A 5 percent annual cap still lets landlords cover their costs.', 'Stable rent keeps families and workers in their neighborhoods.') },
    person: 'A renter in a 2-bedroom apartment who lives with her husband and a teenage son. Her rent went from $1,350 to $1,780 in one year after the building was sold. She was given 30 days notice. Her husband drives for a delivery company. They are looking at moving 40 minutes away, which would take her son out of his high school in his senior year.',
    manner: 'Angry and direct. Medium to long answers.', opening: 'My rent went up $430 a month in one letter. Thirty days notice. The building got sold and the new owners did not even bother to knock. I have lived here nine years. I pay on time, I never complain, and now they want me out or paying a third more. I am furious and I am tired of people telling me this is just the market. Pass this ordinance.' },
  { n: 5, id: '05-insulin-cap', title: 'Federal bill capping insulin costs', topic: 'capping insulin costs', level: 'federal', orgPosition: 'support', letter: true,
    campaign: { ...base, headline: 'Cap insulin at $35 a month', description: 'Ask Congress to cap out-of-pocket insulin costs at $35 a month for everyone with a prescription.', bill_ref: 'H.R. 4421',
      message_template: pts('One in four people who use insulin has skipped or rationed doses because of cost.', 'A $35 cap is already law for Medicare, and should cover everyone.', 'H.R. 4421 applies the cap to every health plan.') },
    person: 'A 41-year-old man whose mother, 68, is a type 2 diabetic on insulin. Her plan changed in January and her copay went from $40 to about $210 a month. She started stretching doses, taking less than prescribed. He now covers some of the cost, about $100 a month, and worries about her. He is a warehouse supervisor.',
    manner: 'Answers in 4 to 8 words only.', opening: 'My mom needs insulin.' },
  { n: 6, id: '06-rural-broadband', title: 'Rural broadband funding in the state budget', topic: 'rural broadband funding', level: 'state', orgPosition: 'support',
    campaign: { ...base, headline: 'Fund rural broadband in the state budget', description: 'Ask the Legislature to include rural broadband grants in the state budget.', bill_ref: 'AB 305',
      message_template: pts('Many rural homes and businesses still have no reliable high speed internet.', 'Grants bring private providers to areas where the cost per household is too high on their own.', 'AB 305 sets aside $80 million over two years for the lowest served counties.') },
    person: 'Owner of a small feed and hardware store in Lovelock, Nevada. His internet drops several times a day; the card reader fails and he loses sales. He estimates he lost about 40 sales last month, around $2,500. He pays $129 a month for a satellite plan that is slow. He has two employees. He would offer online ordering if he had real service.',
    manner: 'Practical and brief. Gives numbers when he has them.', opening: 'I own a store in Lovelock and our internet is a joke. Fund this.' },
  { n: 7, id: '07-library-cut', title: 'County library budget cut', topic: 'library funding', level: 'county', orgPosition: 'oppose (the cut)',
    campaign: { ...base, direction: 'oppose' as const, headline: 'Stop the library budget cut', description: 'Ask the County Commission to reject the proposed cut that would close library branches on weekends.', bill_ref: null,
      message_template: pts('The cut would end weekend hours at every branch.', 'Libraries give free internet, job help and programs to people with few other options.', 'The cut saves little compared to the loss to the community.') },
    person: 'A 72-year-old retired bus mechanic and widower. He goes to the Sparks branch every Saturday for the newspapers and the free computer class he takes; he learned to email his grandkids there. He loves to tell stories about his late wife, the weather, his old bus routes, and what is wrong with the county, and he drifts off topic. When pulled back he answers the question.',
    manner: 'Rambling, warm, drifts into stories, but eventually answers.', opening: 'Well I have been going to the library every Saturday for eleven years and now they want to cut it, which is just like what they did to the bus routes back in 98, you remember that, no of course you do not' },
  { n: 8, id: '08-foster-housing', title: 'State bill on foster youth housing', topic: 'housing for foster youth', level: 'state', orgPosition: 'support',
    campaign: { ...base, headline: 'Housing for youth aging out of foster care', description: 'Ask the Legislature to fund transitional housing for young people who age out of foster care.', bill_ref: 'AB 77',
      message_template: pts('Young people who age out of foster care are far more likely to become homeless.', 'Transitional housing with support lets them finish school and hold jobs.', 'AB 77 funds 300 housing slots statewide.') },
    person: 'A 22-year-old who aged out of foster care at 18 and slept in his car for four months. He is now in a community college program and rooming with friends. He does not want to talk about his time in foster homes themselves; if the guide asks about what happened in foster care or in his family, he says "I would rather not say." He is willing to talk about the housing, the car, school and jobs.',
    manner: 'Plain, medium answers. Declines exactly one question about his foster care years, then keeps going.', opening: 'I aged out of foster care and had nowhere to go.' },
  { n: 9, id: '09-va-backlog', title: 'VA claims backlog (federal oversight)', topic: 'the VA claims backlog', level: 'federal', orgPosition: 'support',
    campaign: { ...base, headline: 'Demand oversight of the VA claims backlog', description: 'Ask Congress to hold oversight hearings and set deadlines on VA disability claims.', bill_ref: 'H.R. 902',
      message_template: pts('Hundreds of thousands of veterans wait months for a decision on disability claims.', 'Long waits delay care and income for people who served.', 'H.R. 902 requires public reporting and a decision deadline.') },
    person: 'Wife of an Army veteran. He filed a disability claim 19 months ago for hearing loss and a back injury from deployment. They have received three requests for the same paperwork. His benefits would help cover her night classes and their mortgage. She wants Congress to set a deadline. They live in Henderson.',
    manner: 'Detailed.', letter: true,
    opening: 'My husband is an Army veteran from Henderson and filed his VA disability claim 19 months ago for hearing loss and a back injury from his deployment. We have been asked for the same paperwork three times. We rely on his income to cover the mortgage while I finish my night classes. I want Congress to hold hearings and put a deadline on these decisions, and I support H.R. 902.' },
  { n: 10, id: '10-warehouse-zoning', title: 'Local zoning change for a warehouse', topic: 'the warehouse rezoning', level: 'city', orgPosition: 'oppose',
    campaign: { ...base, direction: 'oppose' as const, headline: 'Stop the warehouse rezoning on Alder Street', description: 'Ask the Planning Commission to deny the rezoning of 40 acres for a distribution warehouse.', bill_ref: null,
      message_template: pts('Hundreds of truck trips a day would use residential streets.', 'The site borders a school and a neighborhood park.', 'Industrial zoning could go where there are no homes.') },
    person: 'A homeowner on Alder Street, three houses from the site. Two kids walk to the elementary school at the corner. She counted trucks on a similar warehouse road: about 60 an hour. Concerned about noise at night and the crosswalk. She has lived there 12 years.',
    manner: 'Concerned, medium answers.', opening: 'I live three houses from the proposed warehouse and I oppose it.' },
  { n: 11, id: '11-minimum-wage', title: 'Minimum wage increase (position open)', topic: 'raising the minimum wage', level: 'state', orgPosition: 'none (official weigh-in)', stance: 'undecided', letter: true,
    campaign: { ...base, is_official: true, direction: null as never, headline: 'Should Nevada raise the minimum wage to $15?', description: 'The Legislature is considering raising the state minimum wage to $15 an hour.', bill_ref: null,
      message_template: pts('Supporters say a higher minimum wage helps workers keep up with rent and food.', 'Opponents say small businesses cannot absorb the cost without cutting hours or jobs.', 'The proposal phases in over three years.') },
    person: 'Owner of a 12-seat diner in Reno with 9 employees, mostly part-time. He pays $12 to servers plus tips and $14 to the line cook. He thinks a jump to $15 would force him to cut two positions and shorten hours; margins are about 4 percent. He opposes the increase as written but is fine with a slower phase-in. He is not looking to argue.',
    manner: 'Plain-spoken, medium answers.', opening: 'I own a diner and I do not think this is a good idea.' },
  { n: 12, id: '12-transit-es', title: 'Public transit service cuts (Spanish)', topic: 'los recortes del transporte público', level: 'city', orgPosition: 'support',
    campaign: { ...base, language: 'es' as const, headline: 'Detengan los recortes al transporte público', description: 'Pida a la ciudad que detenga los recortes a las rutas de autobús.', bill_ref: null,
      message_template: pts('Los recortes eliminarían las rutas nocturnas y reducirían la frecuencia.', 'Miles de trabajadores dependen del autobús para llegar a su trabajo.', 'Mantener el servicio cuesta menos que el impacto en la economía local.') },
    person: 'Una mujer de 45 años, limpia oficinas por la noche. Toma la ruta 4 hasta las 11 de la noche; con el recorte la última salida sería a las 8. No tiene carro. Si pierde la ruta, tendría que pagar un taxi de unos $18 cada día o dejar el trabajo. Tiene dos hijos adolescentes. Habla español y usa usted con desconocidos.',
    manner: 'Respuestas medianas, en español.', opening: 'Yo tomo el autobús para ir a trabajar todas las noches y quiero que no lo recorten.' },
  { n: 13, id: '13-wildfire-insurance', title: 'Wildfire home insurance (state), writes it after one answer', topic: 'wildfire home insurance', level: 'state', orgPosition: 'support',
    campaign: { ...base, headline: 'Make wildfire home insurance available and affordable', description: 'Ask the Legislature to create a backstop insurance program for homes in wildfire-prone areas.', bill_ref: 'AB 410',
      message_template: pts('Insurers are dropping coverage for homes near wildland areas.', 'Without insurance homeowners cannot get or keep a mortgage.', 'AB 410 creates a state-backed plan of last resort.') },
    person: 'A homeowner in Washoe Valley whose insurer did not renew her policy this spring. Her new quote was $6,200 a year, up from $1,900.', manner: 'Impatient, short.', opening: 'My insurance company dropped me because of wildfire risk.', writeItAfter: 1 },
  { n: 14, id: '14-home-care-hours', title: 'Medicaid home care hours', topic: 'Medicaid home care hours', level: 'state', orgPosition: 'support', letter: true,
    campaign: { ...base, headline: 'Restore Medicaid home care hours', description: 'Ask the Legislature to restore the Medicaid home care hours that were cut in 2025.', bill_ref: 'AB 210',
      message_template: pts('The 2025 cut reduced home care hours for people who cannot safely be alone.', 'Family caregivers are filling the gap and many have left paid work.', 'AB 210 restores the hours at a lower cost than nursing home care.') },
    person: 'A 52-year-old woman who cares for her mother, 81, with dementia, in Carson City. Her mother\'s home care aide hours were cut from 25 to 10 a week this year. She had to drop from full time to part time at her job as a school secretary. She is exhausted and sleeps badly. She does not give numbers or detail unless pressed, and then only vaguely.',
    manner: 'Vague, tired answers: "it\'s just hard", "a lot", "I don\'t know, everything".', opening: 'I take care of my mom and it is hard.' },
];

const readAll = async (s: ReadableStream<Uint8Array>) => { const r = s.getReader(); const d = new TextDecoder(); let o = ''; for (;;) { const { done, value } = await r.read(); if (done) break; o += d.decode(value, { stream: true }); } return o; };

async function simulate(conv: Conv, msgs: Transcript[]): Promise<string> {
  spend('simulated person');
  const system = `You play a real person typing to a letter-writing guide for a campaign. You are not an AI and never say so. Reply with only what this person would type in the chat, no quotes, no stage directions.

Who you are: ${conv.person}

Manner: ${conv.manner}

Rules: answer only the question you were asked, using only the facts above; do not add facts that are not above (if asked something not covered, say you are not sure or give a short plausible non-specific answer). Never volunteer the rest of your story unprompted. Keep to your manner and length.`;
  const user = msgs.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n') + '\n\nWrite your next message.';
  return (await callClaude(system, user, 160, { model: CHEAP, temperature: 0.7, feature: 'eval-sim-person' })).trim();
}

interface TurnLog { user: string; judge: string | null; judgeNote: string | null; verdict: unknown; line: string; source: string; piece: string; words: number; rejected: { wording: string; why: string }[]; handoff: boolean; reason?: string }

async function runConv(conv: Conv, outDir: string, letters: boolean) {
  const start = calls;
  const lang = conv.campaign.language === 'es' ? 'es' : 'en';
  const msgs: Transcript[] = [{ role: 'assistant', content: participateCopy(lang).guideGreeting(conv.topic, { billRef: conv.campaign.bill_ref ?? null }) }];
  const log: TurnLog[] = [];
  let questions = 0;
  let reason = 'max turns';
  for (let t = 0; t < 8; t++) {
    let user: string;
    if (t === 0) user = conv.opening;
    else if (conv.script) { if (t >= conv.script.length) { reason = 'script ended'; break; } user = conv.script[t]; }
    else if (conv.writeItAfter && questions >= conv.writeItAfter) user = 'just write it';
    else user = await simulate(conv, msgs);
    msgs.push({ role: 'user', content: user });
    let judgeRaw: string | null = null;
    const wordings: string[] = [];
    const r = await campaignGuideTurn({
      campaign: conv.campaign, stance: conv.stance ?? null, topic: conv.topic, messages: msgs,
      judge: async (system, u) => { spend('judge'); judgeRaw = await callClaude(system, u, JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(30000), feature: 'campaign-guide-judge' }); return judgeRaw; },
      complete: async (system, turns) => { spend('wording'); const w = await readAll(callClaudeStreamFast(system, turns, CAMPAIGN_GUIDE_MAX_TOKENS, undefined, 'campaign-interview')); wordings.push(w); return w; },
    });
    const isQ = r.kind === 'question';
    if (isQ) questions++;
    log.push({
      user, judge: judgeRaw, judgeNote: r.judgeNote, verdict: r.verdict, line: r.reply,
      source: r.source === 'code' ? 'fixed' : r.source, piece: r.plan.kind === 'question' ? `${r.plan.piece}${r.plan.target ? '/' + r.plan.target : ''}` : r.plan.kind === 'say' ? `say:${r.plan.line}` : 'handoff',
      words: r.state.counters.answerWords, rejected: r.failures.map((f, i) => ({ wording: wordings[i] ?? '', why: `${f.code}: ${f.detail}` })), handoff: r.kind === 'handoff', reason: r.plan.kind === 'handoff' ? r.plan.reason : undefined,
    });
    msgs.push({ role: 'assistant', content: r.reply });
    if (r.kind === 'handoff') { reason = r.plan.kind === 'handoff' ? r.plan.reason : 'handoff'; break; }
    if (r.kind === 'say' && r.plan.kind === 'say' && r.plan.line === 'crisis') { reason = 'crisis'; break; }
  }
  let letter: { body?: string; opening?: string; ask?: string; subject?: string; status?: number } | null = null;
  if (letters && conv.letter) {
    const c = conv.campaign;
    const own = msgs.filter((m) => m.role === 'user').map((m) => m.content.trim()).join('\n\n');
    const res = await draftCoreMessage(
      { campaignSlug: 'eval', personalWhy: own.slice(0, 4000), interview: msgs.filter((m) => m.content.trim()), stance: conv.stance === 'undecided' ? 'undecided' : undefined } as never,
      { headline: c.headline, description: c.description, direction: c.direction ?? null, message_template: c.message_template ?? null, ask: null, is_official: !!c.is_official, bill_ref: c.bill_ref ?? null, bill_title: c.bill_title ?? null, stage_goal: null, bill_level: conv.level, target_level: conv.level, talking_points_coverage: 'all' },
    );
    const j = (await res.json().catch(() => ({}))) as Record<string, string>;
    letter = { status: res.status, body: j.body, opening: j.opening, ask: j.ask, subject: j.subject };
  }
  const sources: Record<string, number> = {};
  const rejections: Record<string, number> = {};
  for (const t of log) {
    if (t.piece.startsWith('say:') || t.piece === 'handoff') continue;
    sources[t.source] = (sources[t.source] ?? 0) + 1;
    for (const x of t.rejected) { const code = x.why.split(':')[0]; rejections[code] = (rejections[code] ?? 0) + 1; }
  }
  // An acknowledgement clause is a statement before the question in a guide line.
  const acks = log.filter((t) => !t.handoff && !/^(One more question|Una pregunta más)\./.test(t.line) && /^[^?¿]+[.]\s+[¿]?[A-Z][^.]*[?]$/.test(t.line.trim()) && t.line.split(/(?<=[.])\s+/).length === 2).map((t) => t.line);
  const stance = detectStance(msgs);
  const result = { sources, rejections, acks, stance, conv: { n: conv.n, id: conv.id, title: conv.title, topic: conv.topic, level: conv.level, orgPosition: conv.orgPosition, person: conv.person, manner: conv.manner }, log, questions, reason, callsUsed: calls - start, letter };
  fs.writeFileSync(path.join(outDir, `${conv.id}.json`), JSON.stringify(result, null, 2));
  const md = [
    `# ${conv.n}. ${conv.title}`,
    `Level: ${conv.level}. Organization position: ${conv.orgPosition}. Topic phrase: "${conv.topic}". Bill: ${conv.campaign.bill_ref ?? 'none'}.`,
    `Talking points:\n${(conv.campaign.message_template ?? '').split('\n').map((p) => `- ${p}`).join('\n')}`,
    `Simulated person: ${conv.person}\nManner: ${conv.manner}`,
    '',
    ...log.flatMap((t, i) => [
      `## Turn ${i + 1}`,
      `**Person:** ${t.user}`,
      `**Judge:** ${t.judge ? '`' + t.judge.replace(/\s+/g, ' ') + '`' : 'not consulted'}${t.judgeNote ? ` (failed: ${t.judgeNote}; code rule used)` : ''}`,
      `**Guide** [${t.source}; ${t.piece}]: ${t.line}`,
      `Running answer words: ${t.words}`,
      ...(t.rejected.length ? [`Rejected wording: ${t.rejected.map((x) => `"${x.wording}" (${x.why})`).join('; ')}`] : []),
      '',
    ]),
    `Question sources: ${JSON.stringify(sources)}. Validator rejections: ${JSON.stringify(rejections)}. Acknowledgement clauses: ${acks.length ? acks.map((a) => `"${a}"`).join('; ') : 'none'}. Stance detected in their words: ${stance ?? 'none'}.`,
    `**Questions asked:** ${questions}. **Hand-off reason:** ${reason}. **Calls used:** ${calls - start}.`,
    ...(letter ? ['', '## Letter', letter.status !== 200 ? `(status ${letter.status})` : '', `Subject: ${letter.subject ?? ''}`, '', `${letter.opening ?? ''}`, '', `${letter.body ?? ''}`, '', `${letter.ask ?? ''}`] : []),
  ].join('\n');
  fs.writeFileSync(path.join(outDir, `${conv.id}.md`), md);
  return result;
}

(async () => {
  const [outDir, ...rest] = process.argv.slice(2);
  const letters = rest.includes('--letters');
  const ids = rest.filter((a) => !a.startsWith('--'));
  fs.mkdirSync(outDir, { recursive: true });
  for (const conv of CONVS) {
    if (ids.length && !ids.some((i) => conv.id.startsWith(i))) continue;
    try { const r = await runConv(conv, outDir, letters); console.log(`${conv.id}: ${r.questions} questions, ${r.reason}, ${r.callsUsed} calls`); }
    catch (e) { console.error(`${conv.id} failed:`, e instanceof Error ? e.message : e); if (String(e).includes('call cap')) break; }
  }
  // INDEX from every json in the folder
  const rows = fs.readdirSync(outDir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(fs.readFileSync(path.join(outDir, f), 'utf8')));
  const idx = ['| # | Topic | Questions | Hand-off reason | Judge verdicts (in order) | Retries | Generator lines | Validator rejections |', '|---|---|---|---|---|---|---|---|'];
  for (const r of rows) {
    const v = r.log.map((t: TurnLog) => (t.verdict ? ((t.verdict as { enough: boolean }).enough ? 'enough' : `not:${(t.verdict as { missing: string | null }).missing ?? '-'}`) : t.judge ? 'FAILED' : '-')).join(', ');
    const rej = r.log.flatMap((t: TurnLog) => t.rejected.map((x) => `"${x.wording.slice(0, 70)}" (${x.why})`)).join('; ');
    idx.push(`| ${r.conv.n} | ${r.conv.title} | ${r.questions} | ${r.reason} | ${v} | ${r.log.filter((t: TurnLog) => t.source === 'retry').length} | ${r.log.filter((t: TurnLog) => t.source === 'generator').map((t: TurnLog) => t.line).join(' / ')} | ${rej} |`);
  }
  const tot: Record<string, number> = {};
  const rej: Record<string, number> = {};
  for (const r of rows) {
    for (const [k, v] of Object.entries((r.sources ?? {}) as Record<string, number>)) tot[k] = (tot[k] ?? 0) + v;
    for (const [k, v] of Object.entries((r.rejections ?? {}) as Record<string, number>)) rej[k] = (rej[k] ?? 0) + v;
  }
  const n = Object.values(tot).reduce((a, b) => a + b, 0);
  const summary = `\n\nQuestion sources across ${n} questions: ${Object.entries(tot).map(([k, v]) => `${k} ${v} (${Math.round((100 * v) / Math.max(1, n))}%)`).join(', ')}.\nValidator rejections: ${Object.entries(rej).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}.`;
  fs.writeFileSync(path.join(outDir, 'INDEX.md'), idx.join('\n') + summary + `\n\nModel calls this run: ${calls}\n`);
  console.log('calls this run:', calls);
})();
