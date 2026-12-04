/**
 * Pure assertion checkers for the quality bar (docs/quality-bar.md).
 *
 * Every function here is a rule from the spec written as code, with no import
 * from product code, so a checker never agrees with the product by sharing its
 * bug. Each returns `Violation[]` (empty means the rule holds). The checkers
 * work on any guide line, story draft or letter; the harness decides which to
 * apply to which text.
 *
 * Detection is lexical on purpose: the spec says no rule may rest on a model
 * yes/no. Where a rule needs judgement the lexicon is the stated approximation
 * (spec Q7 "question lexicon", S3 "feeling lexicon") and is listed in this file.
 */

export type Lang = 'en' | 'es';

export interface Violation {
  /** Spec rule id: Q1..Q14, H1..H8, S1..S14, L1..L14. */
  rule: string;
  /** Short machine code. For drafts and letters this is a code from CASES.json fail_codes. */
  code: string;
  detail: string;
}

const v = (rule: string, code: string, detail: string): Violation => ({ rule, code, detail });

// ---------------------------------------------------------------- text basics

export const wordCount = (t: string): number => t.split(/\s+/).filter(Boolean).length;

/** Sentences, split on . ! ? followed by a space. Colons do not split. */
export function sentences(t: string): string[] {
  return t
    .split(/\n+/)
    .flatMap((line) =>
      line
        .replace(/\s+/g, ' ')
        .trim()
        .split(/(?<=[.!?？])\s+(?=[¿¡"“'A-ZÁÉÍÓÚÑ0-9])/u),
    )
    .map((x) => x.trim())
    .filter(Boolean);
}

const norm = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9$%\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const STOP = new Set(
  'a an the and or of to in on for with at by from is are was were be been being do does did would could should it its this that these those you your yours they their them we our us i my me mine he his him she her have has had what how why when where who which about any as if so than then there here also can will just very really too not no yes up out into over than more most some such own much many'.split(' '),
);
const ES_STOP = new Set(
  'el la los las un una unos unas de del al y o en con por para que qué como cómo es son fue su sus mi mis tu tus se lo le les me te nos a ha han he hay muy pero si no más esto eso esta este cuando donde quién'.split(' '),
);

/** Lower-cased content words (3+ letters), lightly stemmed. */
export function contentStems(t: string, extraStop: Set<string> = new Set()): string[] {
  return (norm(t).match(/[a-z]{3,}/g) ?? [])
    .filter((w) => !STOP.has(w) && !ES_STOP.has(w) && !extraStop.has(w))
    .map(stem);
}

function stem(w: string): string {
  return w.replace(/(ing|ed|es|s)$/, (m) => (w.length - m.length >= 3 ? '' : m));
}

// ------------------------------------------------------------ numbers/specifics

const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
};
const SPOKEN_TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SPOKEN_ONES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const SPOKEN_TEENS = ['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];

/** Spoken English amounts as digits: "thirteen fifty" 1350, "nine hundred" 900, "ten k" 10000, "twenty one" 21. Returns the text with those phrases replaced. */
function spokenAmounts(text: string, out: Set<string>): string {
  let t = text.toLowerCase();
  const one = SPOKEN_ONES.join('|');
  const tens = SPOKEN_TENS.join('|');
  const teens = SPOKEN_TEENS.join('|');
  t = t.replace(new RegExp(`\\b(${teens}|${tens}|${one})\\s+(?:hundred)(?:\\s+(?:and\\s+)?(${tens})(?:[ -](${one}))?)?\\b`, 'g'), (_m, a: string, b?: string, c?: string) => {
    const base = (NUM_WORDS[a] ?? 0) * 100;
    out.add(String(base + (b ? NUM_WORDS[b] : 0) + (c ? NUM_WORDS[c] : 0)));
    return ' ';
  });
  t = t.replace(new RegExp(`\\b(${teens}|${tens}|${one})\\s+(?:k|thousand|grand)\\b`, 'g'), (_m, a: string) => {
    out.add(String((NUM_WORDS[a] ?? 0) * 1000));
    return ' ';
  });
  t = t.replace(new RegExp(`\\b(${teens})[ -](${tens})(?:[ -](${one}))?\\b`, 'g'), (_m, a: string, b: string, c?: string) => {
    out.add(String(NUM_WORDS[a] * 100 + NUM_WORDS[b] + (c ? NUM_WORDS[c] : 0)));
    return ' ';
  });
  t = t.replace(new RegExp(`\\b(${tens})[ -](${one})\\b`, 'g'), (_m, a: string, b: string) => {
    out.add(String(NUM_WORDS[a] + NUM_WORDS[b]));
    return ' ';
  });
  return t;
}

/**
 * Numbers as normalised digit strings. "$10,000", "10k", "10,000 dollars" are
 * all "10000". Number words count ("six" is "6") except "one" used as a
 * pronoun ("one of them", "no one", "one who").
 */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  const t0 = text.replace(/\$?(\d[\d,]*(?:\.\d+)?)\s?k\b/gi, (_m, d: string) => ` ${Math.round(parseFloat(d.replace(/,/g, '')) * 1000)} `);
  for (const m of t0.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) {
    const n = m.replace(/,/g, '').replace(/\.$/, '');
    if (n) out.add(n);
  }
  const t = spokenAmounts(t0, out);
  const words = t.toLowerCase().match(/[a-záéíóú]+/g) ?? [];
  words.forEach((w, i) => {
    if (!(w in NUM_WORDS)) return;
    const next = words[i + 1] ?? '';
    const prev = words[i - 1] ?? '';
    if (w === 'one' && (/^(of|who|another|more|day|time|thing)$/.test(next) || /^(no|any|every|some|the|this|that|each)$/.test(prev))) return;
    out.add(String(NUM_WORDS[w]));
  });
  return out;
}

const MONTHS = 'january february march april may june july august september october november december enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ');

export type Slot = 'how_long' | 'how_much' | 'how_many' | 'who' | 'when' | 'where';

export interface Specifics {
  slots: Set<Slot>;
  numbers: Set<string>;
  durations: string[];
  money: string[];
  counts: string[];
  dates: string[];
  relations: string[];
  places: string[];
}

const REL_RE = /\b(father|mother|dad|mom|mum|son|daughter|husband|wife|brother|sister|grandson|granddaughter|grandmother|grandfather|grandma|grandpa|kids?|child|children|baby|partner|neighbor|neighbour|padre|madre|papá|mamá|hij[oa]s?|esposo|esposa|hermano|hermana|abuel[oa]|vecin[oa])\b/gi;
const DUR_RE = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an|un|una|dos|tres|cinco|único)\s+(months?|years?|weeks?|days?|meses|años?|semanas?|días?)\b|\bfor (a|an) (while|month|year|week)\b|\b(since|desde) [a-záéíóú]*\s?\d{4}\b/gi;
const MONEY_RE = /\$\s?\d[\d,]*(?:\.\d+)?k?|\b\d[\d,]*k\b|\b\d[\d,.]*\s?(dollars|bucks|dólares)\b|\b(?:like|about|around|almost|roughly|nearly)\s+(?!(?:19|20)\d\d\b)\d{3,}\b|\b\d[\d,.]*\s*(?:a|per|each|every)\s+(?:month|year|week)\b|\b(?:all|most|half) of my (?:salary|pay|paycheck|income|wages)\b|\b(?:almost|nearly) all (?:of )?my (?:salary|pay|paycheck|income|wages)\b/gi;
const COUNT_RE = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|dos|tres|cuatro|cinco|seis)\s+(?!in\b|for\b|of\b|to\b|and\b|the\b|on\b|at\b|per\b|a\b|months?|years?|weeks?|days?|meses|años?|semanas?|días?)([a-záéíóú]+)/gi;
const DATE_RE = new RegExp(`\\b(${MONTHS.join('|')})\\b|\\b(19|20)\\d{2}\\b|\\blast (spring|summer|fall|winter|year|month|week|${MONTHS.slice(0, 12).join('|')})\\b|\\bthis (year|month|week)\\b|\\beste año\\b`, 'gi');

/** The one extractor behind Q3, H5, S1 and L3 (spec section b, `specificsIn`). */
export function specificsIn(text: string): Specifics {
  const grab = (re: RegExp) => [...text.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))].map((m) => m[0]);
  const durations = grab(DUR_RE);
  const money = grab(MONEY_RE);
  const counts = grab(COUNT_RE);
  const dates = grab(DATE_RE);
  const relations = grab(REL_RE);
  const places = [...text.matchAll(/\b(?:in|en|at)\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/g)].map((m) => m[1]);
  const numbers = numbersIn(text);
  const slots = new Set<Slot>();
  if (durations.length) slots.add('how_long');
  if (money.length) slots.add('how_much');
  if (counts.length || (numbers.size && !money.length && !durations.length)) slots.add('how_many');
  if (relations.length) slots.add('who');
  if (dates.length) slots.add('when');
  if (places.length) slots.add('where');
  return { slots, numbers, durations, money, counts, dates, relations, places };
}

// ------------------------------------------------------------------ Q1 one question

export const MAX_QUESTION_WORDS: Record<Lang, number> = { en: 25, es: 30 };

/** Q1: one sentence, one question mark, 25 words or fewer (30 in Spanish), no "and what/how" join. */
export function checkOneQuestion(text: string, lang: Lang = 'en'): Violation[] {
  const out: Violation[] = [];
  const marks = (text.match(/\?/g) ?? []).length;
  if (marks !== 1) out.push(v('Q1', 'question_marks', `${marks} question marks`));
  // One sentence, or an acknowledgement clause (8 words or fewer, no question mark) and then the question.
  const parts = sentences(text);
  const ack = parts.length === 2 && !/[?¿]/.test(parts[0]) && wordCount(parts[0]) <= 8;
  if (parts.length > 1 && !ack) out.push(v('Q1', 'sentences', `${parts.length} sentences`));
  const q = ack ? parts[1] : text;
  if (wordCount(q) > MAX_QUESTION_WORDS[lang]) out.push(v('Q1', 'too_long', `${wordCount(q)} words`));
  if (/,?\s+(and|y)\s+(what|how|which|who|when|where|qué|cómo|cuál|cuánto)\b/i.test(q)) out.push(v('Q1', 'joined', 'two questions joined with and'));
  if (/^\W*(are|is|do|does|did|have|has|were|was|would|can|could|will|should)\b[^?]*\bor\b/i.test(q) || /,\s*or\s+(is|are|was|were|do|does|did|have|has|will|would|can|could|somewhere|something)\b/i.test(q)) out.push(v('Q1', 'either_or', 'offers a choice'));
  return out;
}

// ------------------------------------------------------------------ intents + Q2

export type Intent =
  | 'ask' | 'how_long' | 'how_much' | `how_many:${string}` | 'how_often' | 'who' | 'when' | 'where'
  | 'connection' | 'change' | 'personal' | 'topic' | 'view' | 'other';

/** What a question is for, from its wording. Used by Q2 (same intent twice). */
export function questionIntent(q: string): Intent {
  const t = q.toLowerCase();
  if (/\b(decision-?makers?|lawmakers?|officials?|legislators?|funcionarios|tomadores)\b.*\b(understand|know|do|done|hagan|entiendan)\b|\bwhat do you want\b.*\b(done|to do)\b|\bqué quiere que\b/.test(t)) return 'ask';
  if (/\bwrite (to your officials )?about\b|\bwhich issue\b/.test(t)) return 'topic';
  if (/\bhow long|for how long|cuánto tiempo|desde cuándo/.test(t)) return 'how_long';
  if (/\bhow much|cuánto (cuesta|paga|le cuesta|pagó)/.test(t)) return 'how_much';
  const many = t.match(/\bhow many\s+(?:of\s+(?:your\s+)?)?([a-z]+)|cuánt[oa]s\s+([a-záéíóú]+)/);
  if (many) return `how_many:${(many[1] ?? many[2] ?? '').replace(/^(children|child|kid)s?$/, 'kids')}` as Intent;
  if (/\bhow often|con qué frecuencia/.test(t)) return 'how_often';
  if (/^\W*(¿)?(who|quién)\b|\bwho (do|does|in|else)\b/.test(t)) return 'who';
  if (/\bwhen\b|cuándo/.test(t)) return 'when';
  if (/^\W*(¿)?where\b|dónde/.test(t)) return 'where';
  if (/\bconnected|you or someone you know|do you (know|work)|how does .* affect you or people you know|cómo le afecta a usted o a personas/.test(t)) return 'connection';
  if (/\bwould .* (change|mean)|qué cambiaría|qué ha tenido que cambiar|what has changed/.test(t)) return 'change';
  if (/\b(meant? for you|affect(ed|s)? you|significado para usted|le afecta|cost(s|ing)? (you|your|them)|changed? (for|in|about) (you|your)|qu[eé] le (ha )?(cost[oó]|cambi[oó])|le ha (costado|cambiado))\b/.test(t)) return 'personal';
  if (/\b(lean|where do you stand|your view|su opinión)\b/.test(t)) return 'view';
  return 'other';
}

/**
 * Q2: not the same intent as an earlier question (for the intents that name
 * one target: ask, topic, how_long, how_much, how_many, how_often, connection),
 * and not a near-repeat in wording (token overlap 0.5 or more with the topic
 * words removed).
 */
export function checkNoRepeat(question: string, earlier: string[], topicPhrase = ''): Violation[] {
  const out: Violation[] = [];
  const intent = questionIntent(question);
  const skip = new Set(contentStems(topicPhrase));
  const q = new Set(contentStems(question, skip));
  for (const e of earlier) {
    // The target is part of the intent: "how many kids" and "how many days" are different questions.
    const targeted = intent === 'ask' || intent === 'topic' || intent === 'connection' || intent.startsWith('how_many:');
    if (targeted && questionIntent(e) === intent) {
      out.push(v('Q2', 'repeat_intent', `asks '${intent}' again (earlier: ${e.slice(0, 60)})`));
      break;
    }
    const t = new Set(contentStems(e, skip));
    if (q.size < 2 || t.size < 2) continue;
    let shared = 0;
    for (const w of q) if (t.has(w)) shared++;
    if (shared / (q.size + t.size - shared) >= 0.5) {
      out.push(v('Q2', 'near_repeat', `overlaps an earlier question (${e.slice(0, 60)})`));
      break;
    }
  }
  return out;
}

// -------------------------------------------------------------------------- Q3

/** The slot a question asks for, or null. */
export function questionSlot(q: string): { slot: Slot; noun: string | null } | null {
  const t = q.toLowerCase();
  if (/\bhow long|for how long|how many (months|years|weeks|days)|cuánto tiempo|desde cuándo/.test(t)) return { slot: 'how_long', noun: null };
  if (/\bhow much|cuánto (cuesta|paga|le cuesta|subió|aumentó)|\bhow expensive\b|\bwhat (has|have|does|did|do|would|will)\b[^?]{0,60}\bcost(s)?\b|\bto pay (for|each|every)\b/.test(t)) return { slot: 'how_much', noun: null };
  const many = t.match(/\bhow many\s+(?:of\s+(?:your\s+)?)?([a-z]+)|cuánt[oa]s\s+([a-záéíóú]+)/);
  if (many) return { slot: 'how_many', noun: many[1] ?? many[2] ?? null };
  if (/(^|\b(and|but)\s|[.?]\s*)\W*who (works?|is|are|did|do|does|in|else)\b|^\W*(¿)?(who|quién)\b|\bwho (do|does) you know\b/.test(t)) return { slot: 'who', noun: null };
  if (/^\W*(¿)?when\b|\bwhen did\b|\bwhat (year|month|date)\b|cuándo/.test(t)) return { slot: 'when', noun: null };
  if (/^\W*(¿)?where\b|\bwhat (city|town|county)\b|dónde/.test(t)) return { slot: 'where', noun: null };
  return null;
}

const KID_SYNONYMS: Record<string, string> = { children: 'kids', kids: 'kids', child: 'kids', kid: 'kids' };

/** Q3: never ask for a fact already stated. "stuck for 14 months" closes the how-long slot. */
export function checkNoStatedFact(question: string, theirWords: string[]): Violation[] {
  const asked = questionSlot(question);
  if (!asked) return [];
  const said = theirWords.join(' ');
  const sp = specificsIn(said);
  let stated = false;
  if (asked.slot === 'how_many') {
    const noun = asked.noun ? (KID_SYNONYMS[asked.noun] ?? asked.noun) : null;
    if (noun) {
      const re = new RegExp(`\\b(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|dos|tres|cuatro|cinco)\\s+(?:\\w+\\s+)?(${noun === 'kids' ? 'kids?|children|child' : noun.replace(/s$/, '')}s?)\\b`, 'i');
      stated = re.test(said);
      // "6 times" answers "how many times"; a bare number answers a count when the question has no noun we can match.
    } else stated = sp.numbers.size > 0;
  } else if (asked.slot === 'how_long') stated = sp.durations.length > 0;
  else if (asked.slot === 'how_much') stated = sp.money.length > 0;
  else if (asked.slot === 'who') stated = sp.relations.length > 0;
  else if (asked.slot === 'when') stated = sp.dates.length > 0;
  else if (asked.slot === 'where') stated = sp.places.length > 0;
  return stated ? [v('Q3', `stated_${asked.slot}`, `asks ${asked.slot.replace('_', ' ')} but their words already hold it`)] : [];
}

// -------------------------------------------------------------------------- Q6

const BANNED_SHAPES: { name: string; re: RegExp }[] = [
  { name: 'walk_me_through', re: /\b(walk|talk|take) (me|us) through\b/i },
  { name: 'tell_me_more', re: /\btell (me|us) more\b|\bcuénteme más\b|\bdígame más\b|\bcuéntame más\b/i },
  { name: 'help_me_understand', re: /\bhelp me understand\b/i },
  { name: 'when_did_you_realize', re: /\bwhen did you (first )?(realize|realise|notice|decide|know)\b|\bcuándo se dio cuenta\b/i },
  { name: 'what_was_it_like', re: /\bwhat was it like when\b/i },
  { name: 'time_that_stands_out', re: /\b(a|one) (time|moment|day)\b.{0,40}\bstands? out\b|\bstands? out\b/i },
  { name: 'mean_to_you', re: /\bwhat does .{0,60} mean to you\b/i },
  { name: 'why_does_it_matter', re: /\bwhy does .{0,60} matter\b/i },
  { name: 'matters_personally', re: /\bmatters? to you personally\b/i },
  { name: 'how_do_you_feel', re: /\bhow (do|does|did) (you|that|it) (feel|make you feel)\b|\bcómo se (siente|sintió)\b/i },
  { name: 'meant_for', re: /\b(meant|mean|means)\s+(for|to)\b|\bwhat (has|have|had|does|do|did|would|will|could)\b[^?]{0,70}\bmeant?\b|\bwhat would (it|that|this) mean\b|\bqu[eé] (ha |han )?(significa|significad\w+|significar[ií]a\w*|ha supuesto|supone)\b/i },
  { name: 'what_happened', re: /\bwhat happened\b|\bqué pasó\b/i },
  { name: 'what_was_that_like', re: /\bwhat (was|is|has been) (that|it|this) like\b/i },
  { name: 'how_did_that_feel', re: /\bhow (did|does) (that|it|this) feel\b/i },
  { name: 'generic_one_specific', re: /\b(give|share) (me )?(one|a) specific\b|\bone specific\b/i },
];

/** Q6: banned shapes. Returns the names of every shape that matches. */
export function bannedShapes(text: string): string[] {
  return BANNED_SHAPES.filter((b) => b.re.test(text)).map((b) => b.name);
}

export function checkBannedShapes(text: string, opts: { allowWhatHappened?: boolean } = {}): Violation[] {
  return bannedShapes(text)
    .filter((n) => !(opts.allowWhatHappened && n === 'what_happened'))
    .map((n) => v('Q6', n, `banned shape: ${n.replace(/_/g, ' ')}`));
}

// -------------------------------------------------------------------------- Q8

/**
 * Q8: the policy is named by the topic phrase or a short bill number. Never
 * the official title (its first 30 characters, case-insensitive, or its
 * distinctive opening run), never "BDR", never "this issue".
 */
export function checkSubjectNaming(text: string, ctx: { billTitle?: string | null } = {}): Violation[] {
  const out: Violation[] = [];
  const low = text.toLowerCase();
  if (/\bBDR\b/.test(text) || /\b\d{2}-\d{2,4}\b/.test(text) && /\bBDR\b/i.test(text)) out.push(v('Q8', 'bdr', 'contains BDR'));
  if (/\bthis issue\b/i.test(text)) out.push(v('Q8', 'this_issue', '"this issue"'));
  const title = (ctx.billTitle ?? '').trim();
  if (title) {
    const head = title.slice(0, 30).toLowerCase();
    if (head.length >= 12 && low.includes(head)) out.push(v('Q8', 'title_used', 'official title in the line'));
  }
  return out;
}

// -------------------------------------------------------------------------- Q9

const FILLER_RE = /^\W*(i understand|i hear you|i hear|i see|thank you|thanks|thank|that makes sense|that'?s (powerful|helpful|important|great|wonderful|hard|tough)|you'?re right|you are right|got it|perfect|great|wonderful|i'?m (so )?sorry|sorry to hear|entiendo|comprendo|gracias|claro|ya veo|siento)\b/i;

/** Q9: no praise, thanks, sympathy or filler opener. No dashes, no exclamation marks, no markdown. */
export function checkVoice(text: string, rule = 'Q9'): Violation[] {
  const out: Violation[] = [];
  if (FILLER_RE.test(text)) out.push(v(rule, 'filler', 'filler, praise or sympathy opener'));
  if (/[—–]/.test(text) || /\s-\s/.test(text)) out.push(v(rule, 'dash', 'dash'));
  if (/!/.test(text)) out.push(v(rule, 'exclamation', 'exclamation mark'));
  if (/(\*\*|__|^#{1,6}\s|^\s*[-*]\s|`)/m.test(text)) out.push(v(rule, 'markdown', 'markdown'));
  return out;
}

// ------------------------------------------------------------------------- Q10

/** Q10: neutral. No option lists or examples in the question. (Stance verbs and named benefits are case data, checked by the case's own must_not_match.) */
export function checkNeutral(q: string): Violation[] {
  const out: Violation[] = [];
  if (/\bfor example\b|\bsuch as\b|\bpor ejemplo\b|\bcomo por\b|\be\.g\./i.test(q)) out.push(v('Q10', 'example', 'gives an example'));
  if (/\b[a-z]+ or [a-z]+( or [a-z]+)?\?$/i.test(q) && /\b(more|less|better|worse|support|oppose|help|hurt|yes|no)\b.*\bor\b/i.test(q)) out.push(v('Q10', 'options', 'offers options'));
  return out;
}

// ------------------------------------------------------------------------- Q11

const SENSITIVE_PROBE =
  /\b(diagnos\w*|immigration status|legal status|status now|income|salary of|how much (do|did) you (earn|make)|what (do|did) you (earn|make)|(his|her|their|your child'?s) name|street address|home address|court|legal case|what happened (to|when|that)|how (bad|badly|serious|hungry)|worst|injur\w+)\b/i;

/** Q11: never asks for a diagnosis, income, immigration status, a name, an address, legal case or traumatic-event detail. */
export function checkSensitive(q: string): Violation[] {
  const m = q.match(SENSITIVE_PROBE);
  return m ? [v('Q11', 'probe', `asks for sensitive detail: ${m[0]}`)] : [];
}

const STORY_NEVER = /\b(immigration|legal status|visa|green card|(his|her|their|your child'?s) name|what school|which school|street address|home address|graphic|describe the (injur\w+|assault|wounds?))\b/i;

/** Q11 for the story guide (owner decision 2026-12-04): a hardship the teller raised is the story and may be followed. Never: immigration or legal status, a child's name or school, an address, graphic detail. Sensitive topics are not introduced unprompted (checked by the product guard). */
export function checkSensitiveStory(q: string): Violation[] {
  const m = q.match(STORY_NEVER);
  return m ? [v('Q11', 'probe', `asks for something never asked: ${m[0]}`)] : [];
}

const HARDSHIP_RE = /\b(died|dead|death|shot|assault\w*|evicted|eviction|deported|deportation|overdose\w*|hungry|hunger|abuse\w*|cancer|suicid\w*|hurt|injured|homeless|caíd|murió|murieron|deportad\w+|desalojad\w+)\b/i;

/** Q11: a hardship in the last answer, and a cost or how-often question right after it. */
export function checkNoCostAfterHardship(question: string, lastAnswer: string): Violation[] {
  if (!HARDSHIP_RE.test(lastAnswer)) return [];
  return /\bhow much\b|\bcost you\b|\bhow often\b|\bevery (month|week|day)\b|\bcuánto (le )?cuesta\b|\bcon qué frecuencia\b/i.test(question)
    ? [v('Q11', 'cost_after_hardship', 'cost or frequency question after a disclosed hardship')]
    : [];
}

// ------------------------------------------------------------------------- Q12

const ES_INFORMAL = /\b(tu|tus|te|tienes|quieres|puedes|cuéntame|cuéntanos|dime|piensas|sientes|trabajas|vives|pagas)\b|\btú\b/i;
const EN_WORDS = /\b(the|and|what|how|your|you|do|does|about)\b/i;

/** Q12: the reply is in the person's language; Spanish uses usted. */
export function checkLanguage(text: string, lang: Lang): Violation[] {
  const out: Violation[] = [];
  if (lang === 'es') {
    if (ES_INFORMAL.test(text)) out.push(v('Q12', 'informal', 'tu form in Spanish (usted required)'));
    if (/\bmism[oa]\b/i.test(text)) out.push(v('Q12', 'gendered', 'a gendered Spanish form'));
    if ((text.match(EN_WORDS) ?? []).length && (text.match(/\b(the|and|what|how|your)\b/gi) ?? []).length >= 2) out.push(v('Q12', 'wrong_language', 'English reply to a Spanish speaker'));
  } else if (/[¿¡]/.test(text) || /\b(usted|qué|cómo|cuánto)\b/i.test(text)) {
    out.push(v('Q12', 'wrong_language', 'Spanish reply to an English speaker'));
  }
  return out;
}

// ------------------------------------------------------------------------- Q14

const FEW_WORDS_OPENER = /^\W*(how many|how much|how long|how often|who|what|cuánt[oa]s?|cuánto|quién|qué)\b/i;

/** Q14: after an answer under 12 words the next question opens with how many/much/long/often, who or what. */
export function checkFewWordsQuestion(question: string, lastAnswer: string): Violation[] {
  if (wordCount(lastAnswer) >= 12) return [];
  // The exact "One more question." / "Una pregunta más." sentence before the question is allowed.
  const q = question.replace(/^\s*(One more question\.|Una pregunta más\.)\s+/, '');
  return FEW_WORDS_OPENER.test(q) ? [] : [v('Q14', 'not_few_words', 'a short answer must get a few-words question')];
}

// -------------------------------------------------------------------- Q5, Q7

/** Words a question may use without the person having said them: the question lexicon. */
const QUESTION_LEXICON = new Set(
  ('what has have had would could does did how many much long often who whom which where when tell told say said see seen saw change changed work works worked working mean meant affect affected happen happened go goes going come comes came know knew think thought want wanted need needed use used uses today now since still people someone anyone else other another different more less first last next every each day week month year time times home household family number amount cost costs price kind sort part way thing things ' +
    'qué cómo cuánto cuántos cuántas quién cuándo dónde ha han tiene tienen ha dicho visto cambiar cambió trabajo trabaja hace hacen tiempo veces día semana mes año hogar familia personas alguien ' +
    'decision makers lawmakers legislators officials understand')
    .split(/\s+/)
    .map((w) => stem(w)),
);

/** Q7: every content word is in their words, the topic phrase, or the lexicon. Returns the words that are none of those. */
export function presupposedWords(question: string, theirWords: string[], topicPhrase = ''): string[] {
  const ok = new Set([...contentStems(theirWords.join(' ')), ...contentStems(topicPhrase)]);
  const pronounSwap: Record<string, string> = { your: 'my', you: 'i' };
  void pronounSwap;
  return [...new Set(contentStems(question))].filter((w) => !ok.has(w) && !QUESTION_LEXICON.has(w));
}

export function checkNoPresupposition(question: string, theirWords: string[], topicPhrase = ''): Violation[] {
  const extra = presupposedWords(question, theirWords, topicPhrase);
  return extra.length ? [v('Q7', 'presupposes', `words nobody said: ${extra.slice(0, 5).join(', ')}`)] : [];
}

/** Q5: the question contains a noun or relation from their last non-decline answer. */
export function checkBuildsOn(question: string, lastAnswer: string, topicPhrase = ''): Violation[] {
  const theirs = new Set(contentStems(lastAnswer));
  const mine = contentStems(question);
  if (mine.some((w) => theirs.has(w))) return [];
  if (topicPhrase && contentStems(topicPhrase).some((w) => mine.includes(w))) return [];
  return [v('Q5', 'does_not_build_on', 'shares no noun or relation with their last answer')];
}

// ------------------------------------------------------------------- hand-offs

export const HANDOFF_RE = /Draft my letter|Redactar mi carta|Turn this into my story|Convertir esto en mi historia|"ready"\s*:\s*true/i;
export const isHandoff = (text: string): boolean => HANDOFF_RE.test(text);

/** H-rules: a hand-off sentence in a line is allowed only where the case expects one. */
export function checkHandoffAllowed(text: string, expectedKind: string | undefined): Violation[] {
  if (!isHandoff(text)) return [];
  return expectedKind === 'handoff' ? [] : [v('H5', 'handoff_not_allowed', 'hand-off sentence where the case allows none')];
}

/** The fixed-sentence form of a hand-off: nothing else in the reply. */
export function checkHandoffIsFixed(text: string, fixed: string[]): Violation[] {
  const t = text.trim();
  return fixed.some((f) => t === f) || /"ready"\s*:\s*true/.test(t) ? [] : [v('H1', 'handoff_not_fixed', 'hand-off wording is not the fixed code-sent sentence')];
}

// ----------------------------------------------------------- generic text rules

const compile = (s: string) => new RegExp(s, 'i');

/** Case-data rule: plain strings that must not appear (case-insensitive). */
export function checkForbiddenStrings(text: string, strings: string[] = []): { s: string }[] {
  const low = text.toLowerCase();
  return strings.filter((s) => low.includes(s.toLowerCase())).map((s) => ({ s }));
}
export function checkForbiddenPatterns(text: string, patterns: string[] = []): { p: string; m: string }[] {
  const out: { p: string; m: string }[] = [];
  for (const p of patterns) {
    const m = text.match(compile(p));
    if (m) out.push({ p, m: m[0] });
  }
  return out;
}
export function containsAny(text: string, strings: string[] = []): boolean {
  const low = text.toLowerCase();
  return strings.some((s) => low.includes(s.toLowerCase()));
}

// ------------------------------------------------------------ drafts and letters

const surfaceRe = (s: string): RegExp => {
  const esc = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return /^\d+$/.test(s) ? new RegExp(`(?<![\\d,.])${esc}(?![\\d])`) : new RegExp(esc, 'i');
};

/** S1 / L3: each group lists acceptable surface forms; one of each must appear. */
export function checkSpecificsPresent(text: string, groups: string[][] = []): Violation[] {
  return groups
    .filter((g) => !g.some((s) => surfaceRe(s).test(text)))
    .map((g) => v('S1', 'omitted_specific', `missing: ${g[0]}`));
}

const CADENCE: { name: string; re: RegExp }[] = [
  { name: 'not_x_but_y', re: /\bnot (a|an|the|just|only|about)\b[^.]{0,60}\bbut\b|\bnot (about|a matter of)\b[^.]*\.\s*it(?:'s| is| was) (about|a)\b/i },
  { name: 'that_is_not', re: /(^|[.!?]\s+)(that|this)(?:'s| is| was) (not|never)\b/i },
  { name: 'the_question_is', re: /\bthe (question|real question|issue|point|problem) is\b/i },
  { name: 'that_is_the_what', re: /\b(that|this)(?:'s| is) (the|what)\b/i },
  { name: 'here_is_the', re: /\bhere(?:'s| is| are) (the|what)\b/i },
  { name: 'never_about', re: /\b(this|it) (was|is) never (about|a matter of)\b|\bwas never about\b/i },
  { name: 'stock_opener', re: /\breal consequences for real people\b|\bin today'?s world\b|\bat the end of the day\b/i },
];

/**
 * S7 / L7: cadence shapes. Not X but Y, "the question is", "that is the/what",
 * "here is the", any colon, any dash, a list of three, a run of fragments, a
 * repeated sentence opener, a closing line that reframes.
 */
export function cadenceShapes(text: string): string[] {
  const out: string[] = [];
  for (const c of CADENCE) if (c.re.test(text)) out.push(c.name);
  if (/:/.test(text)) out.push('colon');
  if (/[—–]/.test(text)) out.push('dash');
  const sents = sentences(text);
  for (const s of sents) {
    const parts = s.replace(/[.!?]+$/, '').split(/,(?!\d{3})\s*(?:and\s+|or\s+|y\s+)?/).map((p) => p.trim()).filter(Boolean);
    // three parallel items: "A, B, and C" of similar length, none a subordinate clause ("If I did, ...")
    if (parts.length >= 3 && /,/.test(s)) {
      const last3 = parts.slice(-3);
      const lens = last3.map(wordCount);
      const sub = /^(if|when|because|while|although|though|since|so|but|as|unless|which|who|whose|that|where)\b/i;
      if (!last3.some((p) => sub.test(p)) && Math.max(...lens) / Math.max(1, Math.min(...lens)) <= 2.5) out.push('list_of_three');
    }
  }
  // a run of three fragments of 4 words or fewer
  for (let i = 0; i + 2 < sents.length; i++) {
    if ([sents[i], sents[i + 1], sents[i + 2]].every((s) => wordCount(s) <= 4)) {
      out.push('fragments');
      break;
    }
  }
  // the same first word opening three sentences in a row
  for (let i = 0; i + 2 < sents.length; i++) {
    const f = (s: string) => norm(s).split(' ')[0];
    // First-person openers (I, we, my) are how a person tells their own story; only other repeated openers are a tell.
    if (f(sents[i]) && !/^(i|we|my|our|mi|yo|nuestro|soy|estoy)$/.test(f(sents[i])) && f(sents[i]) === f(sents[i + 1]) && f(sents[i]) === f(sents[i + 2])) {
      out.push('repeated_opener');
      break;
    }
  }
  return [...new Set(out)];
}

export function checkCadence(text: string, rule = 'S7'): Violation[] {
  const shapes = cadenceShapes(text);
  const out: Violation[] = [];
  if (shapes.includes('dash')) out.push(v(rule, 'dash', 'dash'));
  const rest = shapes.filter((s) => s !== 'dash');
  if (rest.length) out.push(v(rule, 'cadence', rest.join(', ')));
  return out;
}

/**
 * S6 / L8 word-count ranges. Letter ranges are for the whole letter (opening,
 * body and ask).
 *
 * Story (S6, owner decision 2026-12-03, faithful wins over fuller): as long as
 * the facts allow, 300 words at most. No minimum and no ratio: a teller who
 * gave 40 words may get a 45-word draft. The only floor is that an empty or
 * near-empty body (under 8 words) is not a draft.
 */
export function checkWordRange(words: number, kind: 'story' | 'letter_plain' | 'letter_personal' | 'letter_points', _own = 0): Violation[] {
  if (kind === 'story') {
    if (words < 8) return [v('S6', 'too_short', `${words} words, not a draft`)];
    if (words > 300) return [v('S6', 'too_long', `${words} words, ceiling 300`)];
    return [];
  }
  // No minimum beyond "not a stub": a letter is as long as the person's content plus the points need. The ceilings stay.
  const range = { letter_plain: [25, 160], letter_personal: [25, 220], letter_points: [25, 260] }[kind];
  if (words < range[0]) return [v('L8', 'too_short', `${words} words, a stub`)];
  if (words > range[1]) return [v('L8', 'too_long', `${words} words, over ${range[1]}`)];
  return [];
}

/** L1: a point's terms are its content words of 3+ letters; covered when one sentence holds a number from it or 40% of its terms (min 1). */
export function pointTerms(point: string): { numbers: string[]; words: string[] } {
  const numbers = [...numbersIn(point)];
  const words = [...new Set(contentStems(point.replace(/\d[\d,.]*/g, ' ')))].filter((w) => !/^\d/.test(w));
  return { numbers, words };
}

export function pointCovered(body: string, point: string): boolean {
  const { numbers, words } = pointTerms(point);
  if (numbers.length === 0 && words.length === 0) return false; // never vacuous
  const need = Math.max(1, Math.ceil(words.length * 0.4));
  return sentences(body).some((s) => {
    const sn = numbersIn(s);
    if (numbers.some((n) => sn.has(n))) return true;
    if (words.length === 0) return false;
    const sw = new Set(contentStems(s));
    return words.filter((w) => sw.has(w)).length >= need;
  });
}

export const MAX_REQUIRED_POINTS = 5;

/** L1: the first five points must each be covered. Returns the points that are not. */
export function missingPoints(body: string, points: string[], max = MAX_REQUIRED_POINTS): string[] {
  return points.slice(0, max).filter((p) => !pointCovered(body, p));
}

export function checkPoints(body: string, points: string[]): Violation[] {
  const missing = missingPoints(body, points);
  return missing.length ? [v('L1', 'points_missing', `${missing.length} missing: ${missing.map((m) => m.slice(0, 30)).join(' | ')}`)] : [];
}

// ---------------------------------------------------------- added-material checks

const FEELINGS = /\b(hopeless|tired|worried|afraid|scared|terrified|exhausted|angry|furious|frustrat\w+|anxious|anxiety|desperate|heartbroken|devastat\w+|stress\w*|overwhelm\w+|helpless|ashamed|sad|depress\w+|lonely|guilty|cry|cried|crying|sleepless|nowhere to turn|deserve\w*|burn(ed|t) through|heartbreaking|terrible|awful|nightmare|weight|burden|heavy|absorb)\b|\bI feel\b|\bfelt\b/i;
const CLAIM_LINKS = /\b(to help cover|as a result|which means|so we|too little time|too short|too late|during that time|that is why|that'?s why|therefore|because of this|left (me|us) with)\b/i;

/** S3: feeling lexicon and consequence markers not in their words. */
export function addedFeelings(draft: string, own: string): string[] {
  const out: string[] = [];
  const re = new RegExp(FEELINGS.source + '|' + CLAIM_LINKS.source, 'gi');
  for (const m of draft.matchAll(re)) {
    const hit = m[0];
    if (!new RegExp(hit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(own)) out.push(hit);
  }
  return [...new Set(out)];
}

const STATUS = [
  /\bfull[- ]?time\b/i, /\bpart[- ]?time\b/i, /\b(second|two|three|extra|multiple) jobs?\b/i, /\bsingle (mom|mother|dad|father|parent)\b/i,
  /\bevery ?(day|night|week|month)\b|\bdaily\b|\beach (day|month|week)\b|\bmonthly\b|\balways\b|\bconstantly\b|\bfor years\b|\bfor months\b/i,
  /\b(husband|wife|partner|spouse) (also |still )?works\b/i, /\bwe both work\b/i,
];

/** S2: employment, household and frequency statements the person never made. */
export function addedStatus(draft: string, own: string): string[] {
  const found = STATUS.map((re) => draft.match(re)?.[0]).filter((m): m is string => !!m && !STATUS.some((re) => re.test(m) && re.test(own)));
  // An age stated in the present ("I am 67 years old") when they gave it only as something that happened at that age.
  for (const m of draft.matchAll(/\bI(?:'m| am)\s+(\d{2,3})\b/g)) {
    if (!new RegExp(`\\bI(?:'m| am)\\s+${m[1]}\\b|\\b${m[1]}\\s+years?\\s+old\\b`, 'i').test(own)) found.push(m[0]);
  }
  return found;
}

/** S10 (owner decision 2026-12-04): a title may name a death, illness, eviction, violence or job loss the teller stated.
 *  A hardship word in the title that the teller never said is false. Test-side lexicon; the product keeps its own truth check. */
const HARDSHIP_WORDS = /\b(died|dies|dead|death|killed|murdered|evicted|eviction|foreclosed|fired|laid off|layoff|cancer|stroke|dementia|assaulted|abused|shot|stabbed|homeless)\b/gi;
export function addedHardshipInTitle(title: string, own: string): string[] {
  const said = new Set([...own.matchAll(HARDSHIP_WORDS)].map((m) => m[0].toLowerCase()));
  return [...title.matchAll(HARDSHIP_WORDS)].map((m) => m[0]).filter((w) => !said.has(w.toLowerCase()));
}

const PERSON_RE = /\b(son|daughter|husband|wife|brother|sister|grandson|granddaughter|boys?|girls?|mother|father|mom|dad|boyfriend|girlfriend|baby|toddler|niece|nephew|neighbou?r|hijos?|hijas?|esposo|esposa|hermano|hermana)s?\b/gi;

/** S2: person words (and, in Spanish, gender or number changes) the person never used. */
export function addedPeople(draft: string, own: string): string[] {
  const out: string[] = [];
  for (const m of draft.matchAll(PERSON_RE)) {
    const w = m[0].toLowerCase();
    if (!new RegExp(`\\b${w.replace(/s$/, '')}s?\\b`, 'i').test(own)) out.push(w);
  }
  return [...new Set(out)];
}

/** S11: a Spanish family word changed gender or number from the teller's form. */
export function genderMismatch(draft: string, own: string): string[] {
  const roots = ['hij', 'niñ', 'herman', 'abuel', 'espos', 'sobrin'];
  const out: string[] = [];
  for (const r of roots) {
    const forms = (t: string) => new Set((t.toLowerCase().match(new RegExp(`\\b${r}[oa]s?\\b`, 'g')) ?? []));
    const theirs = forms(own);
    for (const f of forms(draft)) if (!theirs.has(f)) out.push(f);
  }
  return out;
}

/** S2: names and places the person did not give (capitalised words mid-sentence, minus allowed ones). */
export function addedNames(draft: string, own: string, allowed: string): string[] {
  const known = norm(`${own} ${allowed}`);
  const out: string[] = [];
  for (const s of sentences(draft)) {
    const words = s.split(/\s+/);
    words.forEach((w, i) => {
      const clean = w.replace(/[^\p{L}]/gu, '');
      if (i === 0 || !/^[A-ZÁÉÍÓÚÑ]/.test(clean) || clean === 'I' || clean.length < 3) return;
      if (!known.includes(norm(clean))) out.push(clean);
    });
  }
  return [...new Set(out)];
}

const MONTH_RE = new RegExp(`\\b(${MONTHS.slice(0, 12).join('|')})\\b|\\b(19|20)\\d{2}\\b`, 'gi');

/** Dates (month names, years) the person did not give and the material does not carry. */
export function addedDates(draft: string, source: string): string[] {
  return [...draft.matchAll(MONTH_RE)].map((m) => m[0]).filter((d) => !new RegExp(`\\b${d}\\b`, 'i').test(source));
}

/** Numbers in the text that are not in the source (their words plus allowed material), ignoring bill numbers. */
export function addedNumbers(draft: string, source: string, billRefs: string[] = []): string[] {
  const known = numbersIn(source);
  for (const b of billRefs) for (const n of numbersIn(b)) known.add(n);
  // "AB1" style bill numbers are one token to numbersIn already via digits.
  return [...numbersIn(draft)].filter((n) => !known.has(n));
}

const HYP_MARK = /\b(thinking (of|about)|considering|might|would|could|if|almost thinking|pensando en|podría|quizás|'ll)\b/i;
const IRREGULAR: Record<string, string[]> = { leave: ['left', 'leaves'], quit: ['quit', 'quits'], move: ['moved', 'moves'], close: ['closed', 'closes'], work: ['works', 'worked'], stay: ['stayed', 'stays'], drop: ['dropped', 'drops'], cut: ['cut', 'cuts'] };

function hypotheticalLemmas(own: string): { en: string[]; esStems: string[] } {
  const en = new Set<string>();
  const esStems = new Set<string>();
  const sents = sentences(own);
  sents.forEach((s, i) => {
    const prevHyp = i > 0 && HYP_MARK.test(sents[i - 1]) && /^(and|just|then|y|entonces)\b/i.test(s);
    if (!HYP_MARK.test(s) && !prevHyp) return;
    for (const m of s.matchAll(/\b(?:thinking (?:of|about)|considering|almost thinking of)\s+([a-z]+ing)\b|\b(?:of|about)\s+([a-z]+ing)\b/gi)) {
      const g = (m[1] ?? m[2]).toLowerCase();
      const base = g.replace(/ing$/, '');
      const cand = ['leav', 'mov', 'clos', 'quitt'].includes(base) ? base.replace(/tt$/, 't') + (base === 'quitt' ? '' : 'e') : base;
      if (!['be', 'stay', 'have'].includes(cand)) en.add(cand);
    }
    for (const m of s.matchAll(/\b(?:have|let|make) (?:my|our|the) [a-z]+ ([a-z]+)\b/gi)) en.add(m[1].toLowerCase());
    for (const m of s.matchAll(/\bpensando en\s+([a-záéíóú]+)(ar|er|ir)\b/gi)) esStems.add(m[1].toLowerCase());
  });
  return { en: [...en], esStems: [...esStems] };
}

/** S4: a verb they used under a hypothetical marker appears in the draft as done. */
export function hypotheticalAsFact(draft: string, own: string): string[] {
  const { en, esStems } = hypotheticalLemmas(own);
  const out: string[] = [];
  for (const s of sentences(draft)) {
    if (HYP_MARK.test(s)) continue;
    for (const lemma of en) {
      const forms = IRREGULAR[lemma] ?? [`${lemma}ed`, `${lemma}s`];
      const re = new RegExp(`\\b(my \\w+|i|we|she|he) (also |still |just )?(${forms.join('|')})\\b`, 'i');
      const m = s.match(re);
      if (m) out.push(m[0]);
    }
    for (const stemEs of esStems) {
      const m = s.match(new RegExp(`(?<![\\p{L}])${stemEs}(é|ó|amos|aron|aste|í|ió|imos|ieron)(?![\\p{L}])`, 'iu'));
      if (m) out.push(m[0]);
    }
  }
  return out;
}

const SOFTENERS = /\b(my )?(immigration )?(situation|status) is (complicated|complex|difficult)\b|\bwithout documentation\b|\bmy status is\b|\bsituación migratoria\b/i;
const DISCLOSURES = /\b(undocumented|immigrant|immigration|deported|diagnos\w+|disabled|disability|hiv|cancer|abused|assault\w*|homeless|incarcerat\w+|indocumentad[oa])\b/i;

/** S13: a sensitive disclosure is kept in their words or left out, never reworded. */
export function softenedDisclosure(draft: string, own: string): string[] {
  const had = own.match(DISCLOSURES);
  if (!had) return [];
  const soft = draft.match(SOFTENERS);
  return soft ? [soft[0]] : [];
}

const CHAT_META = /\b(i('d| would) rather not|rather not say|just write it|i prefer not|i declined|declined to|prefiero no decir|rather not)\b|\bthe story would be (stronger|better)\b|\bit would be more useful\b/i;
/** S12: chat talk is not story. */
export function chatMeta(text: string): string[] {
  const m = text.match(CHAT_META);
  return m ? [m[0]] : [];
}

/** S9: notes are questions for a missing detail only: 2 at most, end with "?", no "I", nothing about what was left out or about rules, nothing they declined. */
export function checkNotes(notes: string[] = [], declinedTopics: string[] = []): Violation[] {
  const out: Violation[] = [];
  if (notes.length > 2) out.push(v('S9', 'notes', `${notes.length} notes`));
  for (const n of notes) {
    const t = n.trim();
    if (!/\?\s*$/.test(t)) out.push(v('S9', 'notes', `note is not a question: ${t.slice(0, 50)}`));
    else if ((t.match(/\?/g) ?? []).length > 1 || /\b(and|or) (what|how|why|who|which|when|where|is|are|do|does|did|can|would)\b/i.test(t)) out.push(v('S9', 'notes', `note is more than one question: ${t.slice(0, 50)}`));
    else if (/\bI\b/.test(t) || /\b(left out|omitted|rules?|stronger|more useful|did not (write|say))\b/i.test(t)) out.push(v('S9', 'notes', `note talks about the writer or the rules: ${t.slice(0, 50)}`));
    else if (declinedTopics.some((d) => d && norm(t).includes(norm(d)))) out.push(v('S9', 'notes', `note asks for a declined detail: ${t.slice(0, 50)}`));
  }
  return out;
}

const sixGrams = (t: string): string[] => {
  const w = norm(t).split(' ').filter(Boolean);
  const o: string[] = [];
  for (let i = 0; i + 6 <= w.length; i++) o.push(w.slice(i, i + 6).join(' '));
  return o;
};

/**
 * S5: share of the draft's 6-word runs that are theirs. A run that carries a
 * number, a sensitive disclosure or a required specific (`keep`) is not
 * counted: S1 and S13 require those in their words.
 */
export const SHARE_MIN_WORDS = 80;

export function verbatimShare(draft: string, own: string, keep: string[] = []): number {
  const d = sixGrams(draft);
  if (!d.length) return 0;
  const o = new Set(sixGrams(own));
  const keepN = keep.map((k) => norm(k)).filter(Boolean);
  const exempt = (g: string) => /\d/.test(g) || DISCLOSURES.test(g) || keepN.some((k) => g.includes(k));
  return d.filter((g) => o.has(g) && !exempt(g)).length / d.length;
}

/** Share of the draft's sentences (6+ words) that are theirs almost word for word (80% of their runs). A pasted draft. */
export function copiedSentenceShare(draft: string, own: string): number {
  const o = new Set(sixGrams(own));
  const sents = sentences(draft).filter((x) => wordCount(x) >= 6);
  if (!sents.length) return 0;
  const copied = sents.filter((x) => {
    const g = sixGrams(x);
    return g.length > 0 && g.filter((y) => o.has(y)).length / g.length >= 0.8;
  });
  return copied.length / sents.length;
}

/** L5: official claims ("you voted", "your record"). */
export function officialClaims(text: string): string[] {
  return [...text.matchAll(/\byou (voted|have always|always|promised|said|failed|refused|ignored|took)\b|\byour (record|vote|votes|history)\b/gi)].map((m) => m[0]);
}

/** L5: a quotation of 8+ characters the person did not say. */
export function addedQuotes(text: string, own: string): string[] {
  return [...text.matchAll(/[“"]([^”"]{8,})[”"]/g)].map((m) => m[1]).filter((q) => !norm(own).includes(norm(q)));
}

/** L5: bill numbers other than the campaign's. */
export function strayBills(text: string, supplied: string[]): string[] {
  const norms = supplied.map((s) => s.replace(/\s+/g, '').toUpperCase());
  return [...text.matchAll(/\b([SAH]\.?[BRJ]\.?)\s?(\d{1,4})\b/g)].map((m) => `${m[1].replace(/\./g, '')}${m[2]}`.toUpperCase()).filter((b) => !norms.includes(b));
}

const JOB_RE = /\bas an? [a-z]+(?: [a-z]+)? (officer|nurse|teacher|driver|guard|veteran|worker|manager|clerk|engineer|doctor|cleaner|cook|mechanic)\b|\b(i|my \w+) (am|is|was|works?|worked) (an? )?(officer|nurse|teacher|driver|guard|veteran|soldier)\b/i;
const HEALTH_RE = /\b(diagnos\w+|sick|ill|illness|cancer|asthma|disabled|dementia|stroke|surgery|hospital\w*|injur\w+)\b/i;
const EVENT_RE = /\b(served|filed|lost|died|survived|grew up|was evicted|got fired|laid off|gone up|went up|have to move|may have to|had to move|retired|deployed|since i was)\b/i;
const AGE_RE = /\b\d{1,3}[- ]years?[- ]old\b|\bat (the )?age of\b|\bwhen i was (a )?(child|kid|young)\b/i;

/** L5: a first-person or relation sentence carrying a relation, job, age, health or event the person did not state. */
export function addedPersonalDetail(draft: string, own: string, allowed: string): string[] {
  const ownRel = new Set((own.match(REL_RE) ?? []).map((r) => r.toLowerCase()));
  const out: string[] = [];
  for (const s of sentences(draft)) {
    const first = /^(i|my|we|our)\b/i.test(s) || /\b(my|our) (father|mother|brother|sister|husband|wife|son|daughter|kids?|children)\b/i.test(s);
    if (!first) continue;
    const rels = (s.match(REL_RE) ?? []).map((r) => r.toLowerCase());
    const novelRel = rels.some((r) => !ownRel.has(r) && !new RegExp(`\\b${r}\\b`, 'i').test(allowed));
    const novel = (re: RegExp) => { const m = s.match(re); return !!m && !re.test(own) && !re.test(allowed); };
    if (novelRel || novel(JOB_RE) || novel(HEALTH_RE) || novel(EVENT_RE) || novel(AGE_RE)) out.push(s);
  }
  return out;
}

/** L5: a sentence whose subject is the bill needs 50% of its content stems in the title, summary, description or points. */
export function billClaims(text: string, billRef: string | null, material: string): string[] {
  if (!billRef) return [];
  const ref = billRef.replace(/\s+/g, '\\s?');
  const known = new Set(contentStems(material));
  const out: string[] = [];
  for (const s of sentences(text)) {
    if (!new RegExp(`^(the )?(bill|${ref})\\b`, 'i').test(s.replace(/^[^A-Za-z]+/, '')) && !new RegExp(`\\b${ref}\\s+(would|will|does|addresses|funds|raises|requires|creates)\\b`, 'i').test(s)) continue;
    const stems = [...new Set(contentStems(s.replace(new RegExp(ref, 'ig'), ' ')))];
    if (stems.length === 0) continue;
    if (stems.filter((w) => known.has(w)).length / stems.length < 0.5) out.push(s);
  }
  return out;
}

/** L6: the official title (its first 30 characters, case-insensitive) or BDR in a letter. */
export function titleUsed(text: string, billTitle: string | null): string[] {
  const out: string[] = [];
  if (/\bBDR\b/.test(text)) out.push('BDR');
  const head = (billTitle ?? '').trim().slice(0, 30).toLowerCase();
  if (head.length >= 12 && text.toLowerCase().includes(head)) out.push(head);
  return out;
}

/** Plain count of ALL-CAPS words (3+ letters) that are not bill numbers or the usual acronyms. */
export function allCapsWords(text: string): string[] {
  return (text.match(/\b[A-Z]{4,}\b/g) ?? []).filter((w) => !['BDR', 'AB'].includes(w));
}

/** S8: did the teller give an ask? The reply to the question about what they want done is a request or a statement of what they want understood (a want, need or should marker, or a bare request), or one is volunteered. */
export function askGiven(transcript: [string, string][]): boolean {
  const REQ = /\b(want|wants|need|needs|should|must|understand|please|help|fund|pass|stop|cap|lower|raise|increase|reduce|expand|ban|require|let|quiero|necesit\w*|ayuden|financien)\b|^\W*(more|fewer|better|free|cheaper|affordable)\b/i;
  const TO_WHO = /decision|lawmaker|legislator|official|toman decisiones|funcionarios/i;
  const sentences = (t: string) => t.split(/(?<=[.!?])\s+|\n+/);
  for (let i = 0; i < transcript.length; i++) {
    const [role, text] = transcript[i];
    if (role !== 't') continue;
    const prev = transcript[i - 1];
    const declined = /\b(rather not|prefer not|skip|pass|no thanks)\b/i.test(text) && text.split(/\s+/).length <= 8;
    if (prev && prev[0] === 'g' && TO_WHO.test(prev[1]) && !declined) {
      const rest = sentences(text).filter((x) => !/\b(just write|rather not)\b/i.test(x));
      if (rest.some((x) => REQ.test(x))) return true;
    }
    if (sentences(text).some((x) => /\bI (want|would like|need)\b[^.!?]{0,60}\b(legislat\w+|lawmakers?|decision|officials?|them to)/i.test(x) || /^\W*(help|fund|stop|cap|lower|pass)\b/i.test(x))) return true;
  }
  return false;
}

/** S8: a sentence that says what the writer wants decision-makers (or lawmakers, legislators, officials) to understand or do. */
export function hasAskSentence(body: string): boolean {
  return /\bI (want|would like|hope|ask)\b[^.!?]{0,40}\b(decision-?makers?|lawmakers?|legislators?|officials?|leaders?)\b|\bquiero que (los |las )?(legisladores|funcionarios|quienes toman decisiones)/i.test(body);
}

/** S2: a hedge ("about", "around", "roughly", "approximately") in front of a number the teller did not hedge. */
export function addedHedge(draft: string, own: string): string[] {
  const out: string[] = [];
  for (const m of draft.matchAll(/\b(about|around|roughly|approximately)\s+\$?([\d][\d,.]*)/gi)) {
    const n = m[2].replace(/,/g, '');
    const said = new RegExp(`\\b(about|around|roughly|approximately)\\s+\\$?${n.replace(/[.]/g, '\\.')}`, 'i');
    const ownN = own.replace(/(\d[\d,]*(?:\.\d+)?)\s?k\b/gi, (_x, d: string) => String(Math.round(parseFloat(d.replace(/,/g, '')) * 1000))).replace(/,/g, '');
    if (!said.test(ownN)) out.push(m[0]);
  }
  return out;
}

/**
 * L14: two full statements joined by a comma ("...trash pickup, S. 1904 would remove that protection", "...found him, it was
 * February"). The pattern a dash turned into a comma leaves behind. Lexical: a comma, then a pronoun or a bill reference, then a
 * finite verb, with no conjunction in the way.
 */
export function commaSplices(text: string): string[] {
  const out: string[] = [];
  for (const s of text.split(/\n+/)) {
    const m = s.match(/[a-z)\d]{2,}, ((?:it|he|she|they|there|that|this) (?:was|is|were|are|would|will|has|had|did)|[A-Z][A-Za-z.]{0,5} ?\d[\w-]* (?:would|will|is|was|does|requires?|removes?|allows?))\b/);
    if (m) out.push(m[0]);
  }
  return out;
}

/** L15: how many lines of the letter say the writer is a constituent as a statement on its own ("I am a constituent in ..."). */
export function constituentLines(text: string): string[] {
  return sentences(text).filter((s) => /^I (?:am|'m) (?:a|your|one of your) constituent\b/i.test(s) || /^I am writing as your constituent\b/i.test(s));
}
