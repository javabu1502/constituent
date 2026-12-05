/**
 * Subject lines for letters to state legislators and local officials (the ones that go by email).
 * Pure and client-safe. Federal recipients (CWC, web form) never come through here.
 *
 * 1. The person's own drafted subject is kept only when every content word and number in it comes from what they said, the bill
 *    reference, the campaign topic or the stance verb. When unsure, it is not kept (personalSubject returns null).
 * 2. A kept subject that does not name the bill gets the reference in front ("SB 121: ...").
 * 3. Otherwise a plain subject from a small pool, picked from a hash of the sender so one person always gets the same one and
 *    different people spread across the pool.
 */

export type SubjectLang = 'en' | 'es';
export type SubjectVerb = 'support' | 'oppose' | 'cosponsor' | null;

const MAX_LEN = 90;

// Connecting and light words are never claims: articles, prepositions, conjunctions, pronouns, auxiliaries, and light verbs
// (be, have, do, get, come, go, make, take, give, keep, let, put, say, see, need, want) with their forms. English, then Spanish.
const LIGHT_WORDS = new Set(
  ('a an the and or but nor so yet of to in on at by for from with without within into onto over under about above across after against along among around as before behind below beside between beyond during except inside near off out outside past since through throughout till until up upon via while than then that this these those it its itself ' +
    'is are was were be been being am isn aren wasn weren do does did done doing don didn doesn has have had having hasn haven hadn will would shall should can could may might must ought not no yes t s d ll re ve m ' +
    'i me my mine myself we us our ours ourselves you your yours he him his she her hers they them their theirs who whom whose which what when where why how whether ' +
    'there here very just also too if up all any each some more most such only own same other another both few much many one ever never now still again even ' +
    'get gets got gotten getting come comes came coming go goes went gone going make makes made making take takes took taken taking give gives gave given giving keep keeps kept keeping let lets letting put puts putting say says said saying see sees saw seen seeing need needs needed needing want wants wanted wanting ' +
    'toward towards onto upon via per amid despite beside besides beneath underneath alongside unlike ' +
    'please thank thanks vote support oppose cosponsor ' +
    'cost costs costing spend spends spending spent pay pays paying paid ' +
    'el la los las un una unos unas y o pero ni que de del al a en con sin por para sobre entre hasta desde como cuando donde mientras si no hacia contra durante tras segun ante bajo ' +
    'yo mi mis me nos nuestro nuestra nuestros nuestras tu tus su sus se le les lo es son era eran fue fueron ser estar esta estan estoy esto eso este ese ' +
    'ha han he hemos hay haber tiene tienen tengo tener hace hacer hago va van voy ir quiero quiere necesito necesita favor apoye apoyo vote ' +
    'muy mas tambien ya aun solo todo toda todos todas').split(' ')
);

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, million: 1000000,
};

const HARDSHIP = /\b(?:die[sd]?|dying|death|deaths|dead|deceased|funeral|passed away|cancer|illness|ill|sick|disease|terminal|diagnos\w*|hospice|stroke|suicide|suicidal|overdos\w*|shot|shooting|shootings|killed|killing|murder\w*|violen\w*|assault\w*|abus\w*|rape[sd]?|stabb\w*|victim\w*|burying|buried|grief|grieving|tragedy|tragic)\b/i;
const ACCUSATION = /\b(?:lied|lie|lies|lying|liar|liars|corrupt\w*|betray\w*|shame|shameful|failed|failing|failure|ignor\w*|refus\w*|criminal\w*|crimin\w*|greed\w*|steal\w*|stole|fraud\w*|bribe\w*|coward\w*|hypocrit\w*|disgrace\w*|disgust\w*|you (?:have|are|did|do|don't|never|won't|will)|your (?:failure|lies|greed|silence))\b/i;
const TITLED_NAME = /\b(?:Sen(?:ator)?|Rep(?:resentative)?|Mr|Mrs|Ms|Dr|Gov(?:ernor)?|Mayor|President|Speaker|Chair(?:man|woman)?|Commissioner|Councilm\w+|Judge)\.?\s+[A-Z][a-z]+/;

// Irregular past forms, so "fell" and "fall" are one word. Applied on both sides.
const IRREGULAR: Record<string, string> = {
  fell: 'fall', fallen: 'fall', lost: 'lose', paid: 'pay', spent: 'spend', bought: 'buy', sold: 'sell', brought: 'bring',
  left: 'leave', built: 'build', broke: 'break', broken: 'break', drove: 'drive', driven: 'drive', began: 'begin', begun: 'begin',
  grew: 'grow', grown: 'grow', wrote: 'write', written: 'write', rode: 'ride', ridden: 'ride', ran: 'run', ate: 'eat', eaten: 'eat',
  stole: 'steal', stolen: 'steal', froze: 'freeze', frozen: 'freeze', found: 'find', thought: 'think', told: 'tell',
  taught: 'teach', caught: 'catch', fought: 'fight', sent: 'send', met: 'meet', kept: 'keep', felt: 'feel', held: 'hold', stood: 'stand',
  nearly: 'almost',
  // Only matched against a verb the person used themselves (both sides are stemmed): "knew" stands when they wrote "know".
  knew: 'know', known: 'know', went: 'go', got: 'get', gotten: 'get', wore: 'wear', worn: 'wear', hid: 'hide', hidden: 'hide', slept: 'sleep',
  woke: 'wake', chose: 'choose', chosen: 'choose', drew: 'draw', threw: 'throw', spoke: 'speak', spoken: 'speak', forgot: 'forget', understood: 'understand',
  led: 'lead', fed: 'feed', meant: 'mean', dealt: 'deal', heard: 'hear', sat: 'sit', shook: 'shake', swore: 'swear', bled: 'bleed', sought: 'seek',
};

/** One stemmer, used on both sides. */
export function stem(w: string): string {
  let s = w.toLowerCase().replace(/[\u2019']s$/, '').replace(/[^a-z0-9]/g, '');
  if (IRREGULAR[s]) s = IRREGULAR[s];
  if (/^\d+$/.test(s)) return s;
  if (s.length > 4 && s.endsWith('ies')) s = s.slice(0, -3) + 'y';
  else if (s.length > 4 && /(?:ches|shes|sses|xes|zes)$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  else if (s.length > 5 && s.endsWith('ly')) s = s.slice(0, -2);
  if (s.length > 4 && /(.)\1$/.test(s) && !/(?:ss|ll|ff|zz)$/.test(s)) s = s.slice(0, -1);
  if (s.length > 3 && s.endsWith("e")) s = s.slice(0, -1);
  return s;
}

const INFLECTION = /^(?:s|es|d|ed|ing|ly|er|ers|est|ment|ments|al|ion|ions|ive|ful|less|ness|ity|y|ies|[a-z](?:ed|ing|er|ers))$/;

/** Two words are the same word when they share a stem, or one is the other plus an ordinary ending (at least four shared letters). */
export function sameWord(a: string, b: string): boolean {
  const x = a.toLowerCase(), y = b.toLowerCase();
  if (x === y) return true;
  if (/^\d/.test(x) || /^\d/.test(y)) return false;
  if (stem(x) === stem(y)) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 4 && long.startsWith(short) && INFLECTION.test(long.slice(short.length));
}

/** "unable to hear", "cannot hear" and "can't hear" are one claim. */
function normalizeCapability(text: string): string {
  return text
    .replace(/[\u2019]/g, "'")
    // "88-year-old" and "88 years old" are the number 88: the age words carry no claim of their own.
    .replace(/\b(\d+)[-\s]*years?[-\s]*old\b/gi, '$1')
    // "tested positive for arsenic" says the person has arsenic, the same claim as "the water had arsenic".
    .replace(/\btest(?:s|ed|ing)?\s+positive\s+for\b/gi, ' has ')
    .replace(/\b(?:am |is |are |was |were )?(?:unable to|not able to|cannot|can't|can not|couldn't|could not|won't be able to)\s+(\w+)/gi, (_m, v: string) => ` cant${v.toLowerCase()} `)
    .replace(/\b(?:unable|cannot|can't|can not)\b/gi, ' cant ');
}

/** "seven hundred eighty five", "twenty-five", "one thousand two hundred" as one digit string, so a spelled amount equals the same amount in digits. */
function spelledNumbersToDigits(text: string): string {
  const SCALE: Record<string, number> = { hundred: 100, thousand: 1000, million: 1000000 };
  return text.replace(/\b(?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|and)(?:[\s-]+|\b)){2,}/gi, (run) => {
    const words = run.toLowerCase().split(/[\s-]+/).filter(Boolean);
    while (words[0] === 'and') words.shift();
    while (words[words.length - 1] === 'and') words.pop();
    if (words.length < 2 || !words.some((w) => w in NUMBER_WORDS)) return run;
    let total = 0, current = 0;
    for (const w of words) {
      if (w === 'and') continue;
      if (w in SCALE) { current = (current || 1) * SCALE[w]; if (SCALE[w] >= 1000) { total += current; current = 0; } }
      else current += NUMBER_WORDS[w];
    }
    return ` ${total + current} `;
  });
}

/** The claim words of a text: numbers by value (digits or words); light words dropped; everything else lowercase. */
export function claimWords(text: string): string[] {
  const t = spelledNumbersToDigits(normalizeCapability(text)).replace(/\bAve\b\.?/g, 'Avenue').replace(/\bSt\b\.?/g, 'Street').replace(/\bRd\b\.?/g, 'Road').replace(/\bBlvd\b\.?/g, 'Boulevard').replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/(\d)\s*k\b/gi, (_m, d) => `${d}000`);
  const out: string[] = [];
  // Contractions are their expansions: "don't" is "do not", "I'm" is "I", "they've" is "they".
  const expanded = t.replace(/[\u2019]/g, "'").replace(/\bwon't\b/gi, 'will not').replace(/\b(\w+)n't\b/gi, '$1 not').replace(/\b(\w+)'(?:m|ve|ll|re|d)\b/gi, '$1');
  for (const raw of expanded.normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/\d+(?:\.\d+)?|[A-Za-z]+(?:'[a-z]+)?/g) ?? []) {
    const lower = raw.toLowerCase();
    if (/^\d/.test(lower)) { out.push(String(Number(lower))); continue; }
    if (lower in NUMBER_WORDS) { out.push(String(NUMBER_WORDS[lower])); continue; }
    const base = lower.replace(/'s$/, '');
    if (LIGHT_WORDS.has(base) || LIGHT_WORDS.has(lower)) continue;
    out.push(base);
  }
  return out;
}

export interface SubjectTruthContext {
  /** Everything the person wrote themselves: chat turns, their own words, their why. */
  supporter: string;
  billRef?: string | null;
  /** Campaign topic: the headline, the bill's title, the issue the person picked. */
  topic?: string;
  /** Where they live (their city is theirs to state). */
  city?: string;
  /** Names that may appear: the bill's sponsors. */
  sponsors?: string[];
  /**
   * The fairer test for state and local mail only: reject only a number, a name, a place or a claim found in neither the person's
   * words nor the campaign material; an ordinary connecting word ("nearest", "still", "again", "hit") never rejects. Absent or false
   * is the strict test every other caller, Congress included, has always had.
   */
  fair?: boolean;
}

// Ordinary words that join or colour a sentence and state nothing of their own. Only the fair test reads this list.
const CONNECTING = new Set(
  ('nearest closest farthest furthest least best worst soon already ago away back long last next first second every almost nearly hit hits hard stuck left right ' +
    'big small high low old new real whole half enough once twice again still yet always often sometimes today tonight yesterday tomorrow week weeks month months year years day days ' +
    'lot lots bit bunch mile miles way ways time times thing things people everyone anyone someone nobody nothing something anything').split(' '),
);

/** A word that only connects: on the list, or an ordinary -est/-er/-ly form of a light word. */
function connecting(w: string): boolean {
  if (CONNECTING.has(w)) return true;
  for (const suf of ['est', 'er', 'ly', 's']) if (w.length > suf.length + 2 && w.endsWith(suf) && (LIGHT_WORDS.has(w.slice(0, -suf.length)) || CONNECTING.has(w.slice(0, -suf.length)))) return true;
  return false;
}

const FAMILY_CLAIM = /\b(?:my|our)\s+(?:dad|father|mom|mother|husband|wife|son|daughter|brother|sister|grandfather|grandmother|grandpa|grandma|partner|uncle|aunt|kids?|child|children|boyfriend|girlfriend)\b/i;

/**
 * The fair test: of the words the person did not use, what is left that states something. A number is always a claim, so is a
 * capitalised word after the first (a name or a place), and so is a family claim with any new word in it. Ordinary connecting words
 * never are, and one plain word of the model's own is not a claim by itself.
 */
function fairProblems(subject: string, missing: string[]): string[] {
  const unique = [...new Set(missing)];
  const caps = new Set((subject.replace(/^\s*\S+/, '').match(/\b[A-Z][A-Za-z]+\b/g) ?? []).map((w) => w.toLowerCase().replace(/'s$/, '')));
  const hard = unique.filter((w) => /^\d/.test(w) || caps.has(w));
  const plain = unique.filter((w) => !/^\d/.test(w) && !caps.has(w) && !connecting(w));
  const family = FAMILY_CLAIM.test(subject);
  return [...hard, ...(plain.length >= 2 || (family && plain.length >= 1) ? plain : [])];
}

/** Empty when the subject is true to the person; otherwise the reasons it is not kept. */
export function subjectProblems(subject: string, ctx: SubjectTruthContext): string[] {
  const s = subject.trim();
  const problems: string[] = [];
  if (s.length < 8) problems.push('too short');
  if (s.length > MAX_LEN) problems.push('over 90 characters');
  if (/\?/.test(s) || /^(?:why|how|what|when|who|where|which|do|does|did|is|are|was|were|will|would|can|could|should|have|has)\b/i.test(s)) problems.push('a question');
  if (/!/.test(s)) problems.push('exclamation');
  if (/[—–]|\s-{1,2}\s|--/.test(s)) problems.push('dash');
  if (ACCUSATION.test(s)) problems.push('accusation');
  if (HARDSHIP.test(s)) problems.push('hardship word');
  const sponsorText = (ctx.sponsors ?? []).join(' ').toLowerCase();
  if (TITLED_NAME.test(s)) {
    const m = s.match(TITLED_NAME)![0].toLowerCase();
    if (!sponsorText || !sponsorText.includes(m.split(/\s+/).pop()!)) problems.push('names a person');
  }
  // Two capitalized words in a row after the first word read as a person's name unless they are a place or topic the person owns.
  const allowedText = `${ctx.topic ?? ''} ${ctx.city ?? ''} ${ctx.billRef ?? ''}`.toLowerCase();
  for (const m of s.slice(1).matchAll(/\b([A-Z][a-z]{2,})\s+([A-Z][a-z]{2,})\b/g)) {
    const pair = `${m[1]} ${m[2]}`.toLowerCase();
    const place = /^(?:street|st|avenue|ave|road|rd|drive|boulevard|blvd|lane|way|park|lake|valley|county|city|hospital|school|center|river|creek|bridge|heights|springs)$/i.test(m[2]) && ctx.supporter.toLowerCase().includes(pair);
    if (!place && !allowedText.includes(pair) && !sponsorText.includes(m[2].toLowerCase())) { problems.push('names a person'); break; }
  }
  const have = claimWords(`${ctx.supporter} ${ctx.topic ?? ''} ${ctx.city ?? ''} ${ctx.billRef ?? ''} ${(ctx.sponsors ?? []).join(' ')}`);
  const haveNums = new Set(have.filter((w) => /^\d/.test(w)));
  const missing = claimWords(s).filter((w) => (/^\d/.test(w) ? !haveNums.has(w) : !have.some((h) => sameWord(w, h))));
  if (ctx.fair) {
    const hard = fairProblems(s, missing);
    if (hard.length) problems.push(`not theirs: ${hard.join(', ')}`);
    return problems;
  }
  if (missing.length) problems.push(`not theirs: ${[...new Set(missing)].join(', ')}`);
  return problems;
}

/** The drafted subject when it is true to the person, else null with the reason. */
export function personalSubject(raw: string | null | undefined, ctx: SubjectTruthContext): { subject: string | null; reason: string } {
  const s = (raw ?? '').replace(/^["'\s]+|["'\s]+$/g, '').replace(/\s+/g, ' ');
  if (!s) return { subject: null, reason: 'none drafted' };
  const problems = subjectProblems(s, ctx);
  return problems.length ? { subject: null, reason: problems.join('; ') } : { subject: s, reason: 'true to their words' };
}

const normRef = (r: string) => r.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A personal subject with the bill reference in front when it does not name the bill. Null when it would not fit. */
export function withBillRef(personal: string, billRef: string | null | undefined): string | null {
  if (!billRef) return personal;
  if (normRef(personal).includes(normRef(billRef))) return personal;
  const out = `${billRef}: ${personal.replace(/\s*:\s*/g, ', ')}`;
  return out.length <= MAX_LEN ? out : null;
}

/** Deterministic, well-mixed 32-bit hash (FNV-1a with a final avalanche). */
export function subjectHash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0; h ^= h >>> 16;
  return h >>> 0;
}

function clipWords(text: string, max: number): string {
  // A headline with a colon keeps its first part, so the subject does not carry two colons.
  const head = text.split(':')[0];
  const t = (head.trim().length >= 4 ? head : text).replace(/[—–]/g, ',').replace(/\s+/g, ' ').trim().replace(/[.!?:;,]+$/, '');
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.5 ? cut.slice(0, sp) : cut).replace(/[,;:\s]+$/, '');
}
const lowerFirst = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);

type Variant = (x: { ref: string; topic: string; city: string }) => string | null;

// English pools, bill present. {ref} is the bill reference. Vote variants are left out for officials who do not vote on bills.
const EN_BILL: Record<'support' | 'oppose' | 'cosponsor', { plain: Variant[]; vote: Variant[] }> = {
  support: {
    plain: [
      ({ ref }) => `Please support ${ref}`,
      ({ ref }) => `I support ${ref}`,
      ({ ref }) => `A constituent in support of ${ref}`,
      ({ ref, topic }) => (topic ? `Support ${ref}, ${lowerFirst(topic)}` : null),
      ({ ref }) => `${ref}: please support`,
      ({ ref }) => `Constituent letter in support of ${ref}`,
      ({ ref, city }) => (city ? `A ${city} constituent in support of ${ref}` : null),
    ],
    vote: [
      ({ ref }) => `Vote yes on ${ref}`,
      ({ ref }) => `${ref}: please vote yes`,
      ({ ref }) => `Please vote yes on ${ref}`,
    ],
  },
  oppose: {
    plain: [
      ({ ref }) => `Please oppose ${ref}`,
      ({ ref }) => `I oppose ${ref}`,
      ({ ref }) => `A constituent in opposition to ${ref}`,
      ({ ref, topic }) => (topic ? `Oppose ${ref}, ${lowerFirst(topic)}` : null),
      ({ ref }) => `${ref}: please oppose`,
      ({ ref }) => `Constituent letter in opposition to ${ref}`,
      ({ ref, city }) => (city ? `A ${city} constituent in opposition to ${ref}` : null),
    ],
    vote: [
      ({ ref }) => `Vote no on ${ref}`,
      ({ ref }) => `${ref}: please vote no`,
      ({ ref }) => `Please vote no on ${ref}`,
    ],
  },
  cosponsor: {
    plain: [
      ({ ref }) => `Please cosponsor ${ref}`,
      ({ ref }) => `Cosponsor ${ref}`,
      ({ ref }) => `A constituent asks you to cosponsor ${ref}`,
      ({ ref, topic }) => (topic ? `Cosponsor ${ref}, ${lowerFirst(topic)}` : null),
      ({ ref }) => `${ref}: please cosponsor`,
      ({ ref }) => `Please add your name to ${ref}`,
      ({ ref, city }) => (city ? `A ${city} constituent asks you to cosponsor ${ref}` : null),
    ],
    vote: [],
  },
};

const ES_BILL: typeof EN_BILL = {
  support: {
    plain: [
      ({ ref }) => `Por favor apoye ${ref}`,
      ({ ref }) => `Apoyo ${ref}`,
      ({ ref }) => `Un constituyente a favor de ${ref}`,
      ({ ref, topic }) => (topic ? `Apoye ${ref}, ${lowerFirst(topic)}` : null),
      ({ ref }) => `${ref}: por favor apoye`,
      ({ ref }) => `Carta de un constituyente a favor de ${ref}`,
      ({ ref, city }) => (city ? `Un constituyente de ${city} a favor de ${ref}` : null),
    ],
    vote: [
      ({ ref }) => `Vote a favor de ${ref}`,
      ({ ref }) => `${ref}: por favor vote a favor`,
      ({ ref }) => `Por favor vote a favor de ${ref}`,
    ],
  },
  oppose: {
    plain: [
      ({ ref }) => `Por favor rechace ${ref}`,
      ({ ref }) => `Me opongo a ${ref}`,
      ({ ref }) => `Un constituyente en contra de ${ref}`,
      ({ ref, topic }) => (topic ? `Rechace ${ref}, ${lowerFirst(topic)}` : null),
      ({ ref }) => `${ref}: por favor rechace`,
      ({ ref }) => `Carta de un constituyente en contra de ${ref}`,
      ({ ref, city }) => (city ? `Un constituyente de ${city} en contra de ${ref}` : null),
    ],
    vote: [
      ({ ref }) => `Vote en contra de ${ref}`,
      ({ ref }) => `${ref}: por favor vote en contra`,
      ({ ref }) => `Por favor vote en contra de ${ref}`,
    ],
  },
  cosponsor: {
    plain: [
      ({ ref }) => `Por favor copatrocine ${ref}`,
      ({ ref }) => `Copatrocine ${ref}`,
      ({ ref }) => `Un constituyente le pide copatrocinar ${ref}`,
      ({ ref, topic }) => (topic ? `Copatrocine ${ref}, ${lowerFirst(topic)}` : null),
      ({ ref }) => `${ref}: por favor copatrocine`,
      ({ ref }) => `Por favor sume su nombre a ${ref}`,
      ({ ref, city }) => (city ? `Un constituyente de ${city} le pide copatrocinar ${ref}` : null),
    ],
    vote: [],
  },
};

// No bill: the campaign topic carries the subject. Open weigh-ins (no position) have their own pool.
const EN_TOPIC: Record<'support' | 'oppose' | 'open', Variant[]> = {
  support: [
    ({ topic }) => `In support: ${topic}`,
    ({ topic }) => `A constituent in support: ${topic}`,
    ({ topic }) => `I support this: ${topic}`,
    ({ topic }) => `${topic}: a constituent in support`,
    ({ topic }) => `Constituent letter in support: ${topic}`,
    ({ topic }) => `Writing in support: ${topic}`,
    ({ topic, city }) => (city ? `A ${city} constituent in support: ${topic}` : null),
  ],
  oppose: [
    ({ topic }) => `In opposition: ${topic}`,
    ({ topic }) => `A constituent in opposition: ${topic}`,
    ({ topic }) => `I oppose this: ${topic}`,
    ({ topic }) => `${topic}: a constituent in opposition`,
    ({ topic }) => `Constituent letter in opposition: ${topic}`,
    ({ topic }) => `Writing in opposition: ${topic}`,
    ({ topic, city }) => (city ? `A ${city} constituent in opposition: ${topic}` : null),
  ],
  open: [
    ({ topic }) => `From a constituent: ${topic}`,
    ({ topic }) => `Constituent letter: ${topic}`,
    ({ topic }) => `A constituent writes: ${topic}`,
    ({ topic }) => `${topic}: a constituent writes`,
    ({ topic }) => `Letter from a constituent: ${topic}`,
    ({ topic }) => `A constituent's view: ${topic}`,
    ({ topic, city }) => (city ? `From a ${city} constituent: ${topic}` : null),
  ],
};

const ES_TOPIC: typeof EN_TOPIC = {
  support: [
    ({ topic }) => `A favor: ${topic}`,
    ({ topic }) => `Un constituyente a favor: ${topic}`,
    ({ topic }) => `Apoyo esto: ${topic}`,
    ({ topic }) => `${topic}: un constituyente a favor`,
    ({ topic }) => `Carta de un constituyente a favor: ${topic}`,
    ({ topic }) => `Le escribo a favor: ${topic}`,
    ({ topic, city }) => (city ? `Un constituyente de ${city} a favor: ${topic}` : null),
  ],
  oppose: [
    ({ topic }) => `En contra: ${topic}`,
    ({ topic }) => `Un constituyente en contra: ${topic}`,
    ({ topic }) => `Me opongo a esto: ${topic}`,
    ({ topic }) => `${topic}: un constituyente en contra`,
    ({ topic }) => `Carta de un constituyente en contra: ${topic}`,
    ({ topic }) => `Le escribo en contra: ${topic}`,
    ({ topic, city }) => (city ? `Un constituyente de ${city} en contra: ${topic}` : null),
  ],
  open: [
    ({ topic }) => `De un constituyente: ${topic}`,
    ({ topic }) => `Carta de un constituyente: ${topic}`,
    ({ topic }) => `Un constituyente escribe: ${topic}`,
    ({ topic }) => `${topic}: un constituyente escribe`,
    ({ topic }) => `Carta de un constituyente sobre: ${topic}`,
    ({ topic }) => `La opinion de un constituyente: ${topic}`,
    ({ topic, city }) => (city ? `De un constituyente de ${city}: ${topic}` : null),
  ],
};

export interface PooledSubjectOptions {
  /** Email, else name: what makes the pick stable for one person. */
  senderKey: string;
  billRef: string | null;
  verb: SubjectVerb;
  /** The campaign's short topic (headline). */
  topic: string;
  /** The campaign's short topic phrase (the one the greeting uses), taken in the headline's place when the headline cannot be used whole. */
  topicPhrase?: string | null;
  city?: string;
  language?: SubjectLang;
  /** False for mayors, executives and others who do not vote on bills: "vote yes" variants are left out. */
  canVote?: boolean;
}

const SPANISH_ONLY = new Set(['el', 'la', 'los', 'las', 'de', 'del', 'que', 'y', 'en', 'un', 'una', 'es', 'por', 'para', 'con', 'mi', 'mis', 'su', 'sus', 'se', 'lo', 'al', 'pero', 'como', 'muy', 'sin', 'hay', 'nos', 'sobre', 'desde', 'hasta', 'donde', 'cada', 'agua', 'familias', 'segura', 'pozo', 'escuelas', 'maestros', 'casa', 'renta']);
const ENGLISH_ONLY = new Set(['the', 'and', 'of', 'to', 'in', 'is', 'that', 'for', 'with', 'my', 'our', 'are', 'was', 'this', 'have', 'has', 'not', 'but', 'they', 'we', 'you', 'it', 'on', 'be', 'from', 'at', 'as', 'their', 'because', 'when', 'would', 'about', 'should', 'stop', 'keep', 'new', 'more', 'no', 'free', 'fund', 'ban', 'end', 'make']);

/** Which language a short headline is in; null when it cannot tell (one or two neutral words). */
function headlineLanguage(text: string): SubjectLang | null {
  const words = text.toLowerCase().normalize('NFC').replace(/[^\p{L}\s']/gu, ' ').split(/\s+/).filter(Boolean);
  const accents = (text.match(/[\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1\u00bf\u00a1]/gi) ?? []).length;
  let es = Math.min(accents, 3), en = 0;
  for (const w of words) { if (SPANISH_ONLY.has(w)) es++; else if (ENGLISH_ONLY.has(w)) en++; }
  if (es >= 2 && es > en) return 'es';
  if (en >= 2 && en > es) return 'en';
  if (en >= 1 && es === 0 && words.length >= 3) return 'en';
  if (es === 1 && en === 0 && words.length >= 2 && accents > 0) return 'es';
  return null;
}

const QUESTION_START = /^(?:why|how|what|when|who|where|which|do|does|did|is|are|was|were|will|would|can|could|should|have|has|shall|may|might|que|qué|como|cómo|cuando|cuándo|donde|dónde|por qué|quien|quién|cual|cuál|debe|deber\u00eda)\b/i;

/**
 * The campaign headline as a subject can carry it: whole, never clipped, never a question, in the subject's language.
 * Null when it cannot, and every variant that would use it is skipped for that sender.
 */
export function usableHeadline(headline: string, language: SubjectLang | undefined, maxLen: number): string | null {
  const t = (headline ?? '').replace(/[\u2014\u2013]/g, ',').replace(/\s+/g, ' ').trim().replace(/[.!:;,]+$/, '');
  if (t.length < 4 || t.length > maxLen) return null;
  if (/[?:!]/.test(t) || QUESTION_START.test(t)) return null;
  const lang = headlineLanguage(t);
  if (lang && lang !== (language === 'es' ? 'es' : 'en')) return null;
  return t;
}

// A headline too long to carry whole is cut back only where a prepositional or relative tail begins, so what is left is a complete phrase.
const TAIL_STARTERS = new Set(['at', 'on', 'in', 'for', 'to', 'with', 'without', 'from', 'that', 'who', 'which', 'and', 'but', 'before', 'after', 'during', 'under', 'into', 'by', 'than', 'de', 'en', 'para', 'con', 'sin', 'que', 'y', 'pero', 'antes', 'despu\u00e9s']);

/** A short form of the headline for a subject: the longest head that ends where a tail begins and fits `maxLen`; null when none stands as a phrase (three words or more) or the headline is in another language. */
export function shortHeadline(headline: string, language: SubjectLang | undefined, maxLen: number): string | null {
  const t = (headline ?? '').replace(/[\u2014\u2013]/g, ',').replace(/\s+/g, ' ').trim().replace(/[.!:;,]+$/, '');
  if (t.length < 4 || /[?:!,]/.test(t) || QUESTION_START.test(t)) return null;
  const lang = headlineLanguage(t);
  if (lang && lang !== (language === 'es' ? 'es' : 'en')) return null;
  const words = t.split(' ');
  for (let n = words.length - 1; n >= 3; n--) {
    if (!TAIL_STARTERS.has(words[n].toLowerCase())) continue;
    const head = words.slice(0, n).join(' ');
    if (head.length <= maxLen) return head;
  }
  return null;
}

interface PoolSlot { text: string | null; usesTopic: boolean }
const TOPIC_MARK = '\u0001TOPIC\u0001';

function poolSlots(o: Omit<PooledSubjectOptions, 'senderKey'>): { slots: PoolSlot[]; alts: string[] } {
  const es = o.language === 'es';
  const city = clipWords(o.city ?? '', 30);
  const okText = (s: string | null) => (s && s.length <= MAX_LEN && !/[\u2014\u2013!?]/.test(s) ? s : null);
  const slots: PoolSlot[] = [];
  const extra: string[] = [];
  // The topic as far as the variant leaves room for it: the variant's own words come off the subject's limit first.
  const add = (v: Variant, ref: string, topicFor: (room: number) => string | null, cap: number) => {
    const probe = v({ ref, topic: TOPIC_MARK, city });
    if (probe === null) return;
    const usesTopic = probe.includes(TOPIC_MARK);
    if (!usesTopic) { const t = okText(probe); if (t) slots.push({ text: t, usesTopic: false }); return; }
    const topic = topicFor(Math.min(cap, MAX_LEN - (probe.length - TOPIC_MARK.length)));
    slots.push({ text: topic ? okText(v({ ref, topic, city })) : null, usesTopic: true });
  };
  // With a bill the plain lines name it, so a headline that does not fit is left out whole. With no bill the plain lines say nothing,
  // so a headline too long (or a phrase missing) may be cut back to a complete phrase.
  const topicFor = (room: number): string | null =>
    usableHeadline(o.topic, o.language, room) ?? usableHeadline(o.topicPhrase ?? '', o.language, room) ?? (o.billRef ? null : shortHeadline(o.topic, o.language, room));
  if (o.billRef) {
    const dir = o.verb === 'oppose' ? 'oppose' : o.verb === 'cosponsor' ? 'cosponsor' : 'support';
    const pool = (es ? ES_BILL : EN_BILL)[dir];
    for (const v of pool.plain) add(v, o.billRef, topicFor, 60);
    if (o.canVote !== false) for (const v of pool.vote) add(v, o.billRef, topicFor, 60);
  } else {
    const dir = o.verb === 'oppose' ? 'oppose' : o.verb === 'support' || o.verb === 'cosponsor' ? 'support' : 'open';
    for (const v of (es ? ES_TOPIC : EN_TOPIC)[dir]) add(v, '', topicFor, 70);
    // Plain lines that need no headline: what a sender gets when the headline cannot be used whole.
    const plain = (es ? ES_PLAIN : EN_PLAIN)[dir];
    for (const v of plain) { const t = okText(v({ ref: '', topic: '', city })); if (t) extra.push(t); }
  }
  return { slots, alts: [...slots.filter((x) => x.text && !x.usesTopic).map((x) => x.text as string), ...extra] };
}

const EN_PLAIN: Record<'support' | 'oppose' | 'open', Variant[]> = {
  support: [() => 'A constituent in support', ({ city }) => (city ? `A ${city} constituent in support` : null), () => 'Constituent letter in support'],
  oppose: [() => 'A constituent in opposition', ({ city }) => (city ? `A ${city} constituent in opposition` : null), () => 'Constituent letter in opposition'],
  open: [() => 'A letter from a constituent', ({ city }) => (city ? `A letter from a ${city} constituent` : null), () => 'Constituent letter'],
};
const ES_PLAIN: typeof EN_PLAIN = {
  support: [() => 'Un constituyente a favor', ({ city }) => (city ? `Un constituyente de ${city} a favor` : null), () => 'Carta de un constituyente a favor'],
  oppose: [() => 'Un constituyente en contra', ({ city }) => (city ? `Un constituyente de ${city} en contra` : null), () => 'Carta de un constituyente en contra'],
  open: [() => 'Carta de un constituyente', ({ city }) => (city ? `Carta de un constituyente de ${city}` : null), () => 'Un constituyente escribe'],
};

/** Every variant that can be sent, in pool order. A variant that would use a headline that cannot be used whole is not in the list. */
export function subjectPool(o: Omit<PooledSubjectOptions, 'senderKey'>): string[] {
  const es = o.language === 'es';
  const out = poolSlots(o).slots.filter((x) => x.text).map((x) => x.text as string);
  if (out.length === 0) return [es ? 'Carta de un constituyente' : 'A letter from a constituent'];
  return out;
}

/**
 * The pool variant for this sender: the same person always gets the same one. The pick is made over the whole pool, headline
 * variants included, so the spread across senders does not change; a sender whose pick would use a headline that cannot be used
 * whole is moved, by a second hash of the same key, to one of the variants that do not use it.
 */
export function pooledSubject(o: PooledSubjectOptions): string {
  const fallback = o.language === 'es' ? 'Carta de un constituyente' : 'A letter from a constituent';
  const { slots, alts } = poolSlots(o);
  if (slots.length === 0) return fallback;
  const key = `${o.senderKey.trim().toLowerCase()}|${o.billRef ?? ''}`;
  const pick = slots[subjectHash(key) % slots.length];
  if (pick.text) return pick.text;
  if (alts.length === 0) return fallback;
  return alts[subjectHash(`${key}|alt`) % alts.length];
}

// ---- Subjects that go to Congress -------------------------------------------------------------------------------------------------
// The delivery rules are coded in src/lib/cwc (length in FIELD_LIMITS, no name or street address in the subject in
// content.ts, the same pass in xml.ts). This module only keeps a subject inside them before it is shown, so the person sees
// what is delivered. The CWC validators themselves are exercised in the tests.

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const DASHES = /[\u2012\u2013\u2014\u2015\u2212]|\s-{1,2}\s|--/;

export interface SubjectSender { name?: string; street?: string }

const escapeRe = (v: string) => v.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/** Why a subject cannot go to a federal office as written; null when it can. */
export function federalSubjectProblem(subject: string, sender: SubjectSender = {}): string | null {
  const t = subject.trim();
  if (t.length < 6) return 'too short';
  if (t.length > 500) return 'too long';
  if (CONTROL.test(subject)) return 'control character';
  if (DASHES.test(subject)) return 'dash';
  if (/[<>]/.test(subject)) return 'markup';
  const name = (sender.name ?? '').trim();
  if (name.length >= 5 && new RegExp(escapeRe(name), 'i').test(t)) return 'sender name';
  const parts = name.split(/\s+/);
  if (parts.length > 1) {
    const full = `${parts[0]} ${parts[parts.length - 1]}`;
    if (full.length >= 5 && new RegExp(escapeRe(full), 'i').test(t)) return 'sender name';
  }
  const street = (sender.street ?? '').trim();
  if (street.length >= 6 && new RegExp(escapeRe(street), 'i').test(t)) return 'street address';
  return null;
}

/** The code-built subject for a letter with no bill: "From your constituent in {city}: {headline}", the headline cut at a word boundary. */
export function noBillFederalSubject(headline: string, city: string): string {
  const topic = clipWords(headline.replace(CONTROL, ' ').replace(/[<>]/g, ''), 60);
  const place = city.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  const lead = place ? `From your constituent in ${place}` : 'From your constituent';
  return topic ? `${lead}: ${topic}` : lead;
}

export const GENERIC_FEDERAL_SUBJECT = 'A letter from your constituent';
