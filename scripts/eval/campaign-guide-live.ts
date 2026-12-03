/**
 * Live check of the campaign letter guide, end to end, with no database.
 *
 * Runs the real /api/chat/campaign-interview route (and, for two personas,
 * the real /api/generate-core-message route) in this process against the
 * real model. Supabase, the usage quota and next/cache are replaced before
 * the routes load: the stub serves the sample campaign and throws on any
 * write, so nothing can reach the database.
 *
 *   npx tsx scripts/eval/campaign-guide-live.ts [persona-id-substring]
 *
 * Needs ANTHROPIC_API_KEY (read from .env.local). Transcripts are saved to
 * the directory in OUT_DIR (default: the scratchpad).
 */
import * as fs from 'fs';
import * as path from 'path';

// --- environment (values are never printed) --------------------------------
for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=["']?(.*?)["']?$/);
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
}
if (!process.env.CONGRESS_API_KEY) process.env.CONGRESS_API_KEY = 'placeholder-not-used';
delete process.env.TURNSTILE_SECRET_KEY;

// --- stubs, installed before any route code loads --------------------------
const BASE = {
  id: 'eval-ab156',
  is_official: false,
  direction: 'support',
  issue_area: 'education',
  issue_subtopic: 'school meals',
  bill_level: 'state',
  bill_state: 'NV',
  target_level: 'state',
  stage_goal: 'floor_house',
  parent_campaign_id: null,
  talking_points_coverage: null,
  approval_status: 'approved',
  campaign_type: 'advocacy',
};
const CAMPAIGNS: Record<string, Record<string, unknown>> = {
  'eval-ab-156': {
    ...BASE,
    slug: 'eval-ab-156',
    language: 'en',
    headline: 'Pass AB 156: Breakfast for Every Nevada Student',
    description: 'AB 156 would let every public school student in Nevada eat breakfast at school at no cost to their family, so no child starts the school day hungry.',
    bill_ref: 'AB 156',
    bill_title: 'AB 156 Provides for free breakfast for pupils',
    ask: 'Vote yes on AB 156',
    message_template: '- Students who eat breakfast pay better attention and miss less school.\n- Free breakfast for everyone removes the stigma of being singled out.\n- Schools already serve meals, so the program uses what is in place.',
  },
  'eval-ab1': {
    ...BASE,
    slug: 'eval-ab1',
    language: 'en',
    headline: 'AB1',
    description: 'Support AB1 so the Department of Corrections can replace its worn out vehicles.',
    issue_subtopic: null,
    issue_area: 'public safety',
    bill_ref: 'AB1',
    bill_title: 'Revises provisions relating to certain vehicles used by the Department of Corrections. (BDR 43-156)',
    ask: 'Ask your legislator to cosponsor AB1',
    stage_goal: 'cosponsor',
    message_template: null,
  },
  'eval-ab-156-es': {
    ...BASE,
    slug: 'eval-ab-156-es',
    language: 'es',
    headline: 'Apoye el proyecto AB 156: desayuno para cada estudiante de Nevada',
    description: 'AB 156 permitiría que cada estudiante de escuela pública en Nevada desayune en la escuela sin costo para su familia.',
    bill_ref: 'AB 156',
    bill_title: 'AB 156 Provides for free breakfast for pupils',
    ask: 'Vote a favor de AB 156',
    message_template: '- Los estudiantes que desayunan prestan más atención y faltan menos.\n- El desayuno gratis para todos evita el estigma.',
  },
};

function fakeAdmin() {
  const blocked = () => { throw new Error('eval: database writes are blocked'); };
  const from = (table: string) => {
    let slugs: string[] = [];
    const b: Record<string, unknown> = {};
    for (const w of ['insert', 'update', 'upsert', 'delete']) b[w] = blocked;
    for (const f of ['select', 'eq', 'neq', 'order', 'limit', 'is', 'gte', 'lte', 'not']) b[f] = () => b;
    b.in = (_col: string, vals: string[]) => { slugs = vals; return b; };
    const row = () => (table === 'campaigns' ? slugs.map((s) => CAMPAIGNS[s]).find(Boolean) ?? null : null);
    b.single = async () => ({ data: row(), error: null });
    b.maybeSingle = async () => ({ data: row(), error: null });
    b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(res);
    return b;
  };
  return { from, rpc: blocked, auth: { getUser: async () => ({ data: { user: null } }) } };
}

function stub(mod: string, exports: Record<string, unknown>) {
  const file = require.resolve(mod);
  require.cache[file] = { id: file, filename: file, loaded: true, exports, children: [], paths: [], path: path.dirname(file) } as unknown as NodeJS.Module;
}
stub('../../src/lib/supabase', { createAdminClient: fakeAdmin, createClient: fakeAdmin });
stub('../../src/lib/usage-quota', {
  resolveUsageIdentity: async () => ({ userId: null, tier: 'anon' }),
  enforceDailyQuota: async () => ({ allowed: true }),
});
stub('next/cache', { unstable_cache: (fn: unknown) => fn });
// A persona with EVAL_NULL_TOPIC=1 has no topic phrase: the topic call is skipped.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const realTopic = require('../../src/lib/campaign-topic');
stub('../../src/lib/campaign-topic', {
  ...realTopic,
  getCampaignTopicWithParent: (c: unknown, parent: unknown, get?: unknown) =>
    process.env.EVAL_NULL_TOPIC === '1' ? Promise.resolve(null) : realTopic.getCampaignTopicWithParent(c, parent, get),
});

// --- personas ---------------------------------------------------------------
interface Persona {
  id: string;
  slug: string;
  first: string;
  /** Brief for the model that plays the person for the later turns. */
  brief: string;
  /** Literal reply to the first follow-up, instead of the model. */
  secondLiteral?: string;
  letter?: boolean;
  /** The supporter's lines in order, used literally for every turn. */
  lines?: string[];
  nullTopic?: boolean;
}
const PERSONAS: Persona[] = [
  { id: 'owner-ab1', slug: 'eval-ab1', first: 'I think we should pass this bill', brief: 'Unused.', nullTopic: true,
    lines: ['I think we should pass this bill', 'my father works at the department of corrections.', 'they need new vehicles to be safe', 'the vans they use break down a lot', 'he drives inmates to court and medical visits', 'he would feel safer and so would the people he transports'] },
  { id: '1-hungry-child', slug: 'eval-ab-156', first: 'I was a child that was hungry', letter: true,
    brief: 'You are an adult who went hungry as a child in Nevada. You answer in short, honest, plain answers of 5 to 15 words. You never volunteer more than what is asked. You do not name a relative unless asked.' },
  { id: '2-teacher', slug: 'eval-ab-156', first: 'I teach third grade and some kids come in without eating.', letter: true,
    brief: 'You are a third grade teacher in Reno. You answer in 15 to 30 words, concrete and calm, from what you see in class. You do not volunteer more than what is asked.' },
  { id: '3-long-first', slug: 'eval-ab-156',
    first: 'I am a mom of two in Sparks and my kids qualify for reduced price lunch but the breakfast line is separate and they skip it because the kids on free meals get teased. I have watched my younger one get headaches by ten in the morning. If every child ate breakfast at school with no cost and no label, I think it would change how my kids start their day, and it would take a worry off me. I want my representatives to know it is not about charity, it is about every kid starting level.',
    brief: 'You are the same parent. You have already said everything. If asked anything else, answer in one short sentence, or say you have nothing to add.' },
  { id: '4-just-write', slug: 'eval-ab-156', first: 'just write it', brief: 'Unused.' },
  { id: '5-rather-not', slug: 'eval-ab-156', first: 'My niece is at a school where a lot of kids are hungry.', secondLiteral: 'I’d rather not say.',
    brief: 'You are an aunt. You answer in short plain answers of 5 to 15 words and never volunteer more.' },
  { id: '6-spanish', slug: 'eval-ab-156-es', first: 'Mi hija a veces no desayuna antes de ir a la escuela.',
    brief: 'Eres una madre en Las Vegas, Nevada. Respondes en español, en respuestas cortas de 10 a 20 palabras, concretas y sencillas. No ofreces más de lo que te preguntan.' },
];

// --- helpers ----------------------------------------------------------------
const KEY = process.env.ANTHROPIC_API_KEY!;
async function persona(brief: string, transcript: { role: string; content: string }[]): Promise<string> {
  const convo = transcript.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6', max_tokens: 200,
      system: `${brief}\nYou are talking to a guide who helps you write a letter to a legislator. Reply with only your next message, in your own voice, no quotes, no stage directions.`,
      messages: [{ role: 'user', content: `${convo}\n\nYour next message:` }],
    }),
  });
  const d = await r.json();
  return (d.content ?? []).map((b: { text?: string }) => b.text ?? '').join('').trim();
}

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

async function main() {
  const { NextRequest } = await import('next/server');
  const chat = (await import('../../src/app/api/chat/campaign-interview/route')).POST;
  const core = (await import('../../src/app/api/generate-core-message/route')).POST;
  const { participateCopy } = await import('../../src/lib/copy/participate');
  const { getCampaignTopic } = await import('../../src/lib/campaign-topic');
  const { CAMPAIGN_GUIDE_HANDOFF } = await import('../../src/lib/campaign-interview-prompt');

  const outDir = process.env.OUT_DIR ?? '/private/tmp/claude-501/-Users-jaredbusker/9f778453-36c0-43fd-bd0f-958de2825fad/scratchpad/campaign-guide-live';
  fs.mkdirSync(outDir, { recursive: true });
  const only = process.argv[2];
  const hdr = { 'Content-Type': 'application/json', 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };

  for (const p of PERSONAS.filter((x) => !only || x.id.includes(only))) {
    const c = CAMPAIGNS[p.slug];
    process.env.EVAL_NULL_TOPIC = p.nullTopic ? '1' : '0';
    const topic = p.nullTopic ? null : await getCampaignTopic({ id: String(c.id), headline: String(c.headline), description: String(c.description), bill_title: String(c.bill_title), issue_area: String(c.issue_area), issue_subtopic: String(c.issue_subtopic), ask: String(c.ask), language: c.language as 'en' | 'es' });
    const lang = c.language === 'es' ? 'es' : 'en';
    const messages: { role: 'user' | 'assistant'; content: string }[] = [
      { role: 'assistant', content: participateCopy(lang).guideGreeting(topic, { openingQuestion: null, billRef: String(c.bill_ref) }) },
    ];
    console.log(`\n=== ${p.id} (topic: ${topic}) ===`);
    let guideQs = 0;
    for (let turn = 1; turn <= 6; turn++) {
      const text = p.lines ? (p.lines[turn - 1] ?? 'that is all I have') : turn === 1 ? p.first : turn === 2 && p.secondLiteral ? p.secondLiteral : p.id.startsWith('4') ? 'just write it' : await persona(p.brief, messages);
      messages.push({ role: 'user', content: text });
      const res = await chat(new NextRequest('http://localhost/api/chat/campaign-interview', {
        method: 'POST', headers: hdr, body: JSON.stringify({ campaignSlug: p.slug, messages }),
      }));
      const reply = (await res.text()).trim();
      if (!res.ok) { console.log(`  [${res.status}] ${reply}`); break; }
      messages.push({ role: 'assistant', content: reply });
      const total = messages.filter((m) => m.role === 'user').reduce((n, m) => n + words(m.content), 0);
      console.log(`  P: ${text}\n  G: ${reply}   [${total} words so far]`);
      if (CAMPAIGN_GUIDE_HANDOFF.test(reply)) { console.log(`  -> hand-off after ${total} words, ${turn} turns`); break; }
      guideQs++;
    }
    let letter: unknown = null;
    if (p.letter && !p.nullTopic) {
      const own = messages.filter((m) => m.role === 'user').map((m) => m.content.trim());
      const r = await core(new NextRequest('http://localhost/api/generate-core-message', {
        method: 'POST', headers: hdr,
        body: JSON.stringify({ campaignSlug: p.slug, personalWhy: own.join('\n\n').slice(0, 4000), interview: messages.filter((m) => m.content.trim()).slice(-30) }),
      }));
      letter = await r.json();
      const l = letter as { opening?: string; body?: string; ask?: string; error?: string };
      console.log(l.error ? `  LETTER ERROR: ${l.error}` : `  LETTER:\n${[l.opening, l.body, l.ask].filter(Boolean).join('\n\n')}`);
    }
    fs.writeFileSync(path.join(outDir, `${p.id}.json`), JSON.stringify({ topic, messages, guideQs, letter }, null, 2));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
