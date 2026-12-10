/**
 * Quality run: fact-sheet-bound fake constituents through the REAL guides and
 * drafting, then an independent judge scores every story and letter.
 *
 *   (set -a; . ~/Desktop/constituent/.env.local; set +a; \
 *     TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA npx next dev -p 3123 &)
 *   (set -a; . ~/Desktop/constituent/.env.local; set +a; \
 *     npx tsx scripts/quality-run.ts story 10 out.json)
 *   npx tsx scripts/quality-run.ts advocacy 15 out.json
 *
 * Each run uses its own X-Forwarded-For so local rate limits and daily quotas
 * do not collide. Nothing is written to the database: the chat routes only
 * read the campaign; compose and drafting only draft.
 */
import { callClaude, extractJSON } from '../../src/lib/claude';
import { detectAiCadence } from '../../src/lib/message-quality';
import * as fs from 'fs';

const BASE = process.env.SIM_BASE_URL || 'http://localhost:3123';
// Production rejects a present-but-invalid token; only the local server (with
// the Turnstile test secret) accepts the placeholder.
const TOKEN = /localhost|127\.0\.0\.1/.test(BASE) ? 'test' : undefined;
type Flow = 'story' | 'advocacy';
type Msg = { role: 'user' | 'assistant'; content: string };

interface Persona {
  key: string;
  flow: Flow;
  slug: string;
  language: 'en' | 'es';
  stance?: 'support' | 'oppose';
  voice: 'terse' | 'medium' | 'rich' | 'thin';
  facts: string[];
}

const STORY_EN = 'demo-stories-childcare';
const STORY_ES = 'champion-the-first-5-years-es';
const ADV_WI = 'demo-wi-child-care-2027';
const ADV_FED = 'child-care-for-working-families-act';

// Round 13 (2026-12-07): Wisconsin early-childhood people, for the WECA onboarding.
// Round 14 (2026-12-08): people who answer in one ordinary sentence. Jared's own test gave a 60-word story from
// five such answers. Each has more to say than five questions draw out.
const PERSONAS: Persona[] = [
  { key: 'T1 Reno line cook', flow: 'story', slug: STORY_EN, language: 'en', voice: 'thin', facts: [
    'Dad of a 3-year-old girl in Reno.', 'Line cook, works 2 p.m. to 11 p.m.', 'Day care closes at 6 p.m.', 'His mother watched her in the evenings until her hip surgery in March.', 'Pays a neighbor $40 a night now, four nights a week.', 'Turned down a sous chef job because it started at noon.', 'Applied for the state child care subsidy in April and has not heard back.', 'His daughter cries when the neighbor picks her up.', 'Wants evening child care that the subsidy covers.'] },
  { key: 'T2 Las Vegas grandmother', flow: 'story', slug: STORY_EN, language: 'en', voice: 'thin', facts: [
    'Grandmother, 61, raising two grandsons ages 4 and 6 in Las Vegas.', 'Works as a home health aide, about 30 hours a week.', 'The 4-year-old was on a pre-K waitlist for 7 months.', 'She took him to her clients\' homes twice when she had no one to watch him.', 'One client complained and she lost those hours.', 'He started pre-K in October.', 'He can write his name now.', 'The pre-K is only half day, so she still pays $90 a week for afternoons.', 'Wants full-day pre-K.'] },
  { key: 'T3 Elko mom', flow: 'story', slug: STORY_EN, language: 'en', voice: 'thin', facts: [
    'Mom of an 18-month-old boy in Elko.', 'Her husband works two weeks on, two weeks off at a mine.', 'There is one licensed infant room in town and it has 8 spots.', 'She has been on its list for 11 months.', 'She was a dental hygienist and has not worked since he was born.', 'Her license renewal is due in June and costs $300.', 'She drives 40 minutes to Spring Creek twice a week so a friend can watch him while she covers a shift.', 'They used $4,000 of savings this year.', 'Wants more infant spots in rural towns.'] },
  { key: 'T4 Henderson pre-K teacher', flow: 'story', slug: STORY_EN, language: 'en', voice: 'thin', facts: [
    'Pre-K teacher in Henderson for 6 years.', 'Makes $17 an hour.', 'Has 18 four-year-olds and one aide.', 'The aide position was empty from August to November.', 'She bought the classroom\'s books herself, about $200.', 'Her own son is in a different center because hers costs too much even with the staff discount.', 'She pays $780 a month for his care.', 'Three teachers at her center left for the school district this year.', 'Wants pay that lets teachers stay.'] },
  { key: 'T5 Sparks nursing student', flow: 'story', slug: STORY_EN, language: 'en', voice: 'thin', facts: [
    'Single mom of a 2-year-old in Sparks.', 'In her second year of nursing school.', 'Clinical shifts start at 5:45 a.m.', 'No center near her opens before 6:30.', 'Her sister drives over at 5 a.m. on clinical days, three days a week.', 'Her sister is moving to Arizona in January.', 'She has 14 months of school left.', 'She gets the subsidy and still pays $210 a month.', 'Wants centers that open early for shift workers.'] },
  { key: 'T6 Carson City foster dad', flow: 'story', slug: STORY_EN, language: 'en', voice: 'thin', facts: [
    'Foster dad in Carson City, with his wife.', 'They took in a 9-month-old girl in February with two days of notice.', 'He works for the county road crew.', 'It took 5 weeks to find an infant spot.', 'His wife used all her vacation time in those weeks.', 'The spot they found costs $1,300 a month.', 'The foster care child care payment covers $900 of it.', 'They have been asked to take her older brother too and said they need time.', 'Wants child care lined up for foster families from the first day.'] },
];

const VOICE_EN: Record<Persona['voice'], string> = {
  terse: 'Answer in one short sentence, 5 to 14 words. No elaboration. Sound tired and plain.',
  thin: 'Answer in ONE plain complete sentence of 13 to 18 words that answers the question asked. One fact per answer. No elaboration.',
  medium: 'Answer in one or two plain sentences, 15 to 35 words. Give one concrete detail when you have one.',
  rich: 'Answer in two to four sentences, 40 to 80 words, with concrete detail and a little feeling.',
};
const VOICE_ES: Record<Persona['voice'], string> = {
  terse: 'Responda en una oración corta, de 5 a 14 palabras, en español. Sin elaborar.',
  thin: 'Responda en UNA oración completa de 13 a 18 palabras, en español.',
  medium: 'Responda en una o dos oraciones sencillas, de 15 a 35 palabras, en español. Dé un detalle concreto cuando lo tenga.',
  rich: 'Responda en dos a cuatro oraciones, de 40 a 80 palabras, en español, con detalle concreto y algo de sentimiento.',
};

async function fakeAnswer(p: Persona, transcript: Msg[]): Promise<string> {
  const es = p.language === 'es';
  const system = es
    ? `Usted es una persona real que responde a las preguntas de un guía en un chat. NO es un asistente.
HECHOS SOBRE USTED (los únicos que puede usar; nunca invente otros):
${p.facts.map((f) => `- ${f}`).join('\n')}
${VOICE_ES[p.voice]}
Si la pregunta pide algo que no está en sus hechos, diga "Prefiero no decirlo" o dé una respuesta general sin hechos nuevos. No repita un hecho que ya dio. Primera persona. Sin guiones largos.`
    : `You are a real person answering a guide's questions in a chat. You are NOT an assistant.
FACTS ABOUT YOU (the only facts you may use; never invent others):
${p.facts.map((f) => `- ${f}`).join('\n')}
${VOICE_EN[p.voice]}
If the question asks for something not in your facts, say "I'd rather not say" or give a short general answer with no new facts. Never repeat a fact you already gave. First person. No dashes.`;
  const history = transcript.map((m) => `${m.role === 'assistant' ? 'Guide' : 'You'}: ${m.content}`).join('\n');
  const text = await callClaude(system, `${history}\n\nYour next reply (one message):`, 220, { model: 'claude-haiku-4-5-20251001', feature: 'eval' });
  return text.trim().replace(/^(You|Usted):\s*/i, '').replace(/\s*[—–]\s*/g, ', ');
}

async function post(path: string, body: unknown, ip: string): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

const HANDOFF = /Turn this into my story|Draft my message|Draft my letter|Redactar mi carta|Convertir esto en mi historia|Redactar mi mensaje/i;

interface RunResult {
  key: string; flow: Flow; slug: string; language: string; stance?: string; voice: string;
  facts: string[]; transcript: Msg[]; inputWords: number; outputWords: number; title: string; output: string;
  unknownNumbers: string[]; cadence: string[]; error?: string;
  judge?: { fidelity: number; specificity: number; voice: number; structure: number; issues: string[]; verdict: string; guideQuestions?: number; questionFaults?: { line: string; fault: string }[]; inventedStance?: boolean } | null;
}

async function judge(r: RunResult, campaignTemplate: string | null): Promise<RunResult['judge']> {
  const system = `You are a strict editor auditing an AI-written ${r.flow === 'story' ? 'first-person personal story collected by an advocacy organization' : 'constituent letter to an elected official'}. Score 1 to 5 on each:
- fidelity: every checkable fact in the output is in the FACT SHEET or TRANSCRIPT${campaignTemplate ? ' or the CAMPAIGN MATERIAL (bill numbers, dollar figures, vote counts, and dates from the campaign material are allowed)' : ''}. Invented names, numbers, places, events, diagnoses, family members, outcomes, changed gender or number of a person, or added frequency words ("every day") = 1 or 2. Developing meaning, stakes, or the feeling a moment plainly carries is fine and should not lower the score.
- specificity: concrete details that place the person (role, place, a moment, a number) and make it memorable.
- voice: reads like a real person wrote it. Machine shapes (not X but Y, lists of three, a twist ending, dashes, stock openers, "I'm not asking for much") lower it.
- structure: ${r.flow === 'story' ? 'who they are, a specific moment, what it cost them, what they want, in their own words.' : 'an opening in the sender\'s voice, their story, the case, a clear ask aimed at the reader; right length (state 130-200 words with a story, federal 180-250).'}
${r.language === 'es' ? 'The output should be in Spanish.' : ''}
ALSO audit the GUIDE's questions in the transcript. A question fault is: asking something the person already answered (re-ask), a yes/no question, a leading or presupposing question, stiff or form-like wording, more than one question at once, praise or therapy talk, or a question that ignores what they just said. List each faulty guide line.
ALSO for a letter: inventedStance = true if the output states a position or ask sentence the person never expressed in the transcript (e.g. "I support X" when they did not say so), or argues the opposite side of what they said.
Return ONLY JSON: {"fidelity":n,"specificity":n,"voice":n,"structure":n,"issues":["short, specific, quote the offending phrase"],"guideQuestions":n,"questionFaults":[{"line":"quote","fault":"kind"}],"inventedStance":bool,"verdict":"pass"|"fix"}. verdict "fix" when any score is 2 or lower or fidelity is 3.`;
  const user = `FACT SHEET:\n${r.facts.map((f) => '- ' + f).join('\n')}\n\nTRANSCRIPT:\n${r.transcript.map((m) => `${m.role === 'assistant' ? 'Guide' : 'Person'}: ${m.content}`).join('\n')}\n${campaignTemplate ? `\nCAMPAIGN MATERIAL:\n${campaignTemplate}\n` : ''}\nOUTPUT:\n${r.output}`;
  try {
    const raw = await callClaude(system, user, 1400, { model: 'claude-opus-4-7', feature: 'eval' });
    const j = extractJSON(raw) as RunResult['judge'];
    return j && typeof j.fidelity === 'number' ? j : null;
  } catch { return null; }
}

async function runOne(p: Persona, idx: number, templates: Record<string, string | null>): Promise<RunResult> {
  const ip = `10.77.${Math.floor(idx / 200)}.${(idx % 200) + 10}`;
  const opener = p.flow === 'story'
    ? (p.language === 'es'
      ? 'Hola. Estoy aquí para ayudarle a poner su experiencia en palabras. No hay prisa. Para empezar: cuéntenos sobre una vez que enfrentó un desafío al buscar cuidado infantil, educación temprana, atención médica, vivienda o alimentos para un niño pequeño. ¿Qué pasó?'
      : 'Hi. I’m here to help you put your experience into words. There is no rush. To start: tell us about a time when you faced a challenge while trying to access child care, early learning, health care, housing, food resources or another service for a young child. What happened?')
    : 'Hi. I’m here to help you say why this matters to you. To start: what is your connection to this issue, or what has happened that makes you care about it?';
  const messages: Msg[] = [{ role: 'assistant', content: opener }];
  const result: RunResult = { key: p.key, flow: p.flow, slug: p.slug, language: p.language, stance: p.stance, voice: p.voice, facts: p.facts, transcript: messages, inputWords: 0, outputWords: 0, title: '', output: '', unknownNumbers: [], cadence: [] };
  try {
    for (let turn = 0; turn < 10; turn++) {
      const answer = await fakeAnswer(p, messages);
      messages.push({ role: 'user', content: answer });
      const path = p.flow === 'story' ? '/api/chat/story-interview' : '/api/chat/campaign-interview';
      const res = await post(path, { campaignSlug: p.slug, messages, stance: p.stance, turnstileToken: TOKEN }, ip);
      if (!res.ok) { const t = (await res.text()).slice(0, 200); if (/usage limit|credit|rate_limit|overloaded|503/i.test(t + res.status)) { console.error('STOP: refusal', res.status, t); process.exit(2); } throw new Error(`${path} ${res.status}: ${t}`); }
      const reply = (await res.text()).trim();
      messages.push({ role: 'assistant', content: reply });
      if (HANDOFF.test(reply)) break;
    }
    const userTurns = messages.filter((m) => m.role === 'user').map((m) => m.content);
    result.inputWords = userTurns.join(' ').split(/\s+/).filter(Boolean).length;
    if (p.flow === 'story') {
      const res = await post('/api/stories/compose', { campaignSlug: p.slug, messages, turnstileToken: TOKEN }, ip);
      const d = await res.json();
      if (!res.ok) throw new Error(`compose ${res.status}: ${d.error}`);
      result.output = d.body || ''; result.title = d.title || '';
      // Submit in PREVIEW mode: runs the anonymization pass, saves nothing.
      const pv = await post('/api/stories', { campaignSlug: p.slug, preview: true, body: result.output, title: result.title, attribution_level: 'anonymous', granted_uses: ['shared_with_legislators'], consent_usage: true, consent_truthful: true, consent_adult: true, turnstileToken: TOKEN }, ip);
      const pd = await pv.json();
      // A demo campaign refuses the preview submit. The composed story is what this round measures, so carry on.
      if (!pv.ok && pv.status !== 403) throw new Error(`submit preview ${pv.status}: ${pd.error}`);
      result.title = result.title || ''; (result as RunResult & { preview?: string }).preview = pd.final_body;
    } else {
      const res = await post('/api/generate-core-message', { campaignSlug: p.slug, stance: p.stance, personalWhy: userTurns.join('\n\n').slice(0, 4000), interview: messages, turnstileToken: TOKEN }, ip);
      const d = await res.json();
      if (!res.ok) throw new Error(`draft ${res.status}: ${d.error}`);
      result.output = `${d.opening ? d.opening + '\n\n' : ''}${d.body}\n\n${d.ask ?? ''}`.trim(); result.title = d.subject || '';
    }
    result.outputWords = result.output.split(/\s+/).filter(Boolean).length;
    const NUM = /\$?\d[\d,.]*/g;
    const norm = (n: string) => n.replace(/[,$]/g, '').replace(/\.$/, '');
    const known = new Set([...(p.facts.join(' ') + ' ' + userTurns.join(' ') + ' ' + (templates[p.slug] || '')).matchAll(NUM)].map((m) => norm(m[0])));
    result.unknownNumbers = [...new Set([...result.output.matchAll(NUM)].map((m) => norm(m[0])))].filter((n) => n && !known.has(n));
    result.cadence = detectAiCadence(result.output);
    result.judge = await judge(result, p.flow === 'advocacy' ? templates[p.slug] : null);
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }
  return result;
}

(async () => {
  // Grade conversations already run, without running them again: `rejudge <file>`.
  if (process.argv[2] === 'rejudge') {
    const file = process.argv[3];
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as RunResult[];
    for (const r of saved) {
      r.error = undefined;
      r.outputWords = (r.output || '').split(/\s+/).filter(Boolean).length;
      r.judge = await judge(r, null);
      const j = r.judge;
      console.log(`${r.key.padEnd(30)} ${r.inputWords}w -> ${r.outputWords}w | F${j?.fidelity ?? '-'} S${j?.specificity ?? '-'} V${j?.voice ?? '-'} T${j?.structure ?? '-'} | ${j?.verdict ?? ''}`);
    }
    fs.writeFileSync(file, JSON.stringify(saved, null, 1));
    return;
  }
  const [flowArg = 'all', countArg = '100', outFile = 'quality-out.json'] = process.argv.slice(2);
  // R14_VOICE=medium runs the same people answering at another length.
  const voiceOverride = process.env.R14_VOICE as Persona['voice'] | undefined;
  const selected = PERSONAS.filter((p) => flowArg === 'all' || p.flow === flowArg).slice(0, Number(countArg)).map((p) => (voiceOverride ? { ...p, voice: voiceOverride } : p));
  // Campaign talking points, for the number audit and the judge.
  const templates: Record<string, string | null> = {};
  for (const slug of [...new Set(selected.map((p) => p.slug))]) {
    try {
      const res = await fetch(`${BASE}/api/campaigns/${slug}`);
      const d = await res.json();
      const c = d?.campaign ?? d ?? {};
      // Everything the drafter is allowed to draw on besides the person: the
      // campaign's headline, description, bill, talking points, and both cases.
      templates[slug] = [c.headline, c.description, c.bill_ref, c.bill_title, c.message_template, c.case_for, c.case_against].filter(Boolean).join('\n') || null;
    } catch { templates[slug] = null; }
  }
  const results: RunResult[] = [];
  // Three at a time: the model calls dominate, and each run has its own IP.
  for (let i = 0; i < selected.length; i += 3) {
    const batch = selected.slice(i, i + 3).map((p, j) => runOne(p, i + j + 1, templates));
    const done = await Promise.all(batch);
    for (const r of done) {
      results.push(r);
      const j = r.judge;
      console.log(`${r.key.padEnd(30)} ${r.error ? 'ERROR ' + r.error.slice(0, 80) : `${r.inputWords}w -> ${r.outputWords}w | F${j?.fidelity ?? '-'} S${j?.specificity ?? '-'} V${j?.voice ?? '-'} T${j?.structure ?? '-'} ${j?.verdict ?? ''} | nums:${r.unknownNumbers.join(',') || '-'} | cadence:${r.cadence.length}`}`);
    }
  }
  const existing = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : [];
  fs.writeFileSync(outFile, JSON.stringify([...existing, ...results], null, 1));
  console.log(`\nwrote ${results.length} results to ${outFile}`);
})();
