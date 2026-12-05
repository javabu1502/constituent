/**
 * What makes a story draft unfaithful, found in code. A draft says only what
 * the teller said, at whatever length that is. These detectors find the
 * sentences, hedges, counts, ask lines, titles and notes that add something,
 * so the compose step can name them once and then drop them.
 */
import { numbersIn } from './story-numbers';
import { classifyAnswer } from './copy/storyteller';
import { splitSentencesRaw } from './sentences';
import { looksSpanish } from './interview-handoff';

export const splitSentences = (text: string): string[] => splitSentencesRaw(text, { loose: true, newlines: true });

const FUNCTION = new Set(
  ('i me my mine myself we us our ours you your he she it its they them their theirs his her him this that these those the a an and but or nor so if when while whenever what who whom whose how why where which whether no not yes am is are was were be been being do does did done doing have has had having will would shall can could should may might must of to in on at for with from by as about into onto than then there here also just very too really only even still already all any some more most much many each every own same other such up out off over under again once get gets got getting go goes going gone went come came make makes made take takes took taken say says said tell told let lets put keep kept like want wants need needs thing things way ways lot because since until after before during though although however yet both either neither per via a bit little own one two three four five six seven eight nine ten now today ever never always often back away down around part')
    .split(' ')
    .concat(
      'yo mi mis me nosotros nuestro nuestra nuestros nuestras usted ustedes su sus él ella ellos ellas esto esta este estos estas el la los las un una y o pero si cuando que quien como donde no sí es son era fue ser estar está están he ha han hay de del en con por para al lo le les se muy más ya solo también porque'.split(' '),
    ),
);

/** A rough stem: enough that work, works, worked and working meet. */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/['’]s$/, '').replace(/[^\p{L}\p{N}]/gu, '');
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith('es') && w.length > 4 && /(s|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) w = w.slice(0, -1);
  if (w.endsWith('e') && w.length > 4) w = w.slice(0, -1);
  if (/(.)\1$/.test(w) && w.length > 4) w = w.slice(0, -1);
  return w;
}

const wordsOf = (t: string): string[] => (t || '').toLowerCase().replace(/\bcan['’]?t\b/g, 'cannot').match(/[\p{L}][\p{L}'’-]*/gu) ?? [];

/** The content stems of a text: no function words, no topic words. */
export function contentStems(text: string, topic: ReadonlySet<string> = new Set()): string[] {
  return wordsOf(text)
    .filter((w) => w.length >= 3 && !FUNCTION.has(w))
    .map(stem)
    .filter((s) => s.length >= 3 && !topic.has(s));
}

/** The campaign's own words (headline, prompt): they say nothing about the teller. */
export function topicStems(topicText: string[] | string): Set<string> {
  const joined = Array.isArray(topicText) ? topicText.join(' ') : topicText;
  return new Set(wordsOf(joined).filter((w) => w.length >= 3 && !FUNCTION.has(w)).map(stem));
}

// Evaluation and feeling words. Flagged only when the teller did not use the word.
const EVALUATIVE = new RegExp(
  String.raw`\b(weight|weighs|weighing|heavy|burden\w*|simple|complicated|difficult|tough|rough|struggl\w*|strain\w*|stress\w*|worr\w*|anxi\w+|afraid|scared|fear\w*|exhaust\w*|tired|overwhelm\w*|helpless\w*|hopeless\w*|desperat\w*|heartbreak\w*|devastat\w*|painful|pain|sad|lonely|guilt\w*|ashamed|proud|pride|grateful|thankful|frustrat\w*|angry|furious|upset|terrible|awful|nightmare|unfair|deserv\w*|important|crucial|critical|serious\w*|absorb\w*|trapped|stuck|nowhere to turn|enormous|huge|massive|crushing|impossible|unsustainable|dedicat\w*|sacrific\w*|meaningful|hurt\w*|suffer\w*|surviv\w*|dignity|real weight|too much|too little|too late|too short|hardship|toll|stakes|reality)\b|\bI feel\b|\bfelt\b`,
  'gi',
);

// A purpose, motive or link the teller did not make.
const LINKS: { label: string; re: RegExp }[] = [
  { label: 'to help cover', re: /\bto help (cover|pay|make|afford)\b/i },
  { label: 'to make ends meet', re: /\bmake ends meet\b/i },
  { label: 'in order to', re: /\bin order to\b/i },
  { label: 'so that', re: /\bso that\b/i },
  { label: 'as a result', re: /\bas a result\b|\bwhich means\b|\bbecause of this\b|\bthat is why\b|\bthat's why\b|\bpart of why\b/i },
  { label: 'while I', re: /\bwhile I (kept|was|continued|searched|looked)\b/i },
  { label: 'trying to keep', re: /\btrying to keep\b|\bthe one (who|trying)\b/i },
  { label: 'so it was', re: /\bso (that|it|this) was\b|\bnot a simple\b/i },
];

const roots = (words: string[]) => new Set(words.map((w) => w.slice(0, 5)));

/** Evaluation and feeling words, and links, in a sentence that the teller never used. */
export function addedEvaluation(sentence: string, tellerText: string, opts: { skipLinks?: boolean } = {}): string[] {
  const out: string[] = [];
  const theirs = tellerText.toLowerCase();
  const theirRoots = roots(wordsOf(tellerText));
  for (const m of sentence.matchAll(EVALUATIVE)) {
    const hit = m[0].toLowerCase();
    const said = hit.includes(' ') ? theirs.includes(hit) : theirRoots.has(hit.slice(0, 5));
    if (said) continue;
    out.push(m[0]);
  }
  for (const l of opts.skipLinks ? [] : LINKS) {
    const m = sentence.match(l.re);
    if (m && !l.re.test(tellerText)) out.push(m[0]);
  }
  return [...new Set(out)];
}

// Short sentences that place the teller ("I am a working parent.") need no word of theirs.
const PLACING = /^\W*(i am|i'm|soy)\b/i;

const ASK_FRAME = new Set('want wants hope decision maker makers legislator legislators lawmaker lawmakers official officials understand know hear please quiero'.split(' ').map(stem));
export const ASK_SENTENCE_RE = /\bI (want|would like|hope|ask|urge|need)\b[^.!?]{0,40}\b(decision-?makers?|lawmakers?|legislators?|officials?|leaders?|policy ?makers?|those in power|you|them|everyone|the state|the government|people|to understand)\b|\b(decision-?makers?|lawmakers?|legislators?|policy ?makers?)\b[^.!?]{0,30}\b(should|must|need to|understand|know|act|do something|fix)\b|\bquiero que (los |las )?(legisladores?|funcionarios|quienes toman decisiones|tomadores)/i;

/** A sentence of the draft that restates the teller's ask: it shares most of its content with what they said they want. */
export function isAskRestatement(sentence: string, askText: string): boolean {
  if (!askText.trim()) return false;
  const a = new Set(contentStems(askText));
  const sset = new Set(contentStems(sentence));
  if (a.size < 2 || sset.size === 0) return false;
  const shared = [...sset].filter((x) => a.has(x)).length;
  return shared >= 2 && (shared / a.size >= 0.5 || shared / sset.size >= 0.6);
}

export interface UnsupportedSentence {
  sentence: string;
  reason: string;
}

/**
 * Sentences of a draft that add something. A sentence is flagged when it has
 * no content word drawn from the teller's messages (function words and the
 * campaign's topic words do not count), when it uses an evaluation or feeling
 * word or a motive link they did not, and, for the ask line, when most of its
 * content is new.
 */
export function unsupportedSentences(body: string, tellerText: string, topic: ReadonlySet<string> = new Set(), askText = ''): UnsupportedSentence[] {
  const theirs = new Set(contentStems(tellerText));
  const out: UnsupportedSentence[] = [];
  for (const sentence of splitSentences(body)) {
    // The teller's own ask may be joined with a plain "so that": a link in it is not a reason to flag the ask.
    const ev = addedEvaluation(sentence, tellerText, { skipLinks: !!askText && isAskRestatement(sentence, askText) });
    if (ev.length) {
      out.push({ sentence, reason: `"${ev.slice(0, 3).join('", "')}" is not something they said` });
      continue;
    }
    const stems = contentStems(sentence, topic);
    const own = stems.filter((s) => theirs.has(s));
    const nums = numbersIn(sentence);
    const theirNums = numbersIn(tellerText);
    const carriesNumber = [...nums].some((n) => theirNums.has(n));
    if (carriesNumber) continue;
    if (ASK_SENTENCE_RE.test(sentence)) {
      const novel = stems.filter((s) => !theirs.has(s) && !ASK_FRAME.has(s));
      if (novel.length >= 2 && novel.length / Math.max(1, stems.filter((s) => !ASK_FRAME.has(s)).length) > 0.5) {
        out.push({ sentence, reason: `its content ("${novel.slice(0, 4).join('", "')}") is not what they asked for` });
      }
      continue;
    }
    if (stems.length === 0) continue;
    if (own.length === 0 && !(PLACING.test(sentence) && sentence.split(/\s+/).length <= 8)) {
      out.push({ sentence, reason: 'nothing in it comes from their words' });
    }
  }
  return out;
}

/** Sentences that state an ask ("I want decision-makers to ..."). */
export function askSentences(body: string): string[] {
  return splitSentences(body).filter((s) => ASK_SENTENCE_RE.test(s));
}

const HEDGE = /\b(about|around|roughly|approximately|nearly|almost|over|more than|close to)\s+(\$?\d[\d,.]*k?|(?:[a-z]+[\s-]){0,3}(?:hundred|thousand|grand|k|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety))\b/gi;

/** Numbers the draft hedges ("about $1,350") that the teller did not hedge. */
export function addedHedges(draft: string, tellerText: string): string[] {
  const hedged = (t: string) => {
    const set = new Set<string>();
    for (const m of t.matchAll(HEDGE)) for (const n of numbersIn(m[2])) set.add(n);
    return set;
  };
  const theirs = hedged(tellerText);
  const out: string[] = [];
  for (const m of draft.matchAll(HEDGE)) {
    const nums = [...numbersIn(m[2])];
    if (nums.length && nums.every((n) => !theirs.has(n))) out.push(m[0]);
  }
  return out;
}

const COUNT_WORDS = 'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty';
const COUNT_NOUN = new RegExp(`\\b(\\d{1,3}|${COUNT_WORDS})\\s+(?:more\\s+|little\\s+|young\\s+|other\\s+)?([\\p{L}]+)`, 'giu');
const UNIT_NOUNS = new Set('day days week weeks month months year years hour hours minute minutes dollar dollars buck bucks percent time times mile miles a am pm'.split(' '));

/** "eight babies" the teller said, written as "eight families" in the draft:
 *  the count with a different noun than the one they used. Returns the pair
 *  as the draft has it and the noun they used. */
export function changedCountedNouns(draft: string, tellerText: string): { draft: string; theirs: string }[] {
  const theirPairs = new Map<string, Map<string, string>>();
  for (const m of tellerText.matchAll(COUNT_NOUN)) {
    const n = [...numbersIn(m[1])][0] ?? m[1];
    const noun = stem(m[2]);
    if (!theirPairs.has(n)) theirPairs.set(n, new Map());
    theirPairs.get(n)!.set(noun, m[2]);
  }
  const out: { draft: string; theirs: string }[] = [];
  for (const m of draft.matchAll(COUNT_NOUN)) {
    const n = [...numbersIn(m[1])][0] ?? m[1];
    const noun = stem(m[2]);
    const said = theirPairs.get(n);
    if (!said || said.has(noun) || UNIT_NOUNS.has(m[2].toLowerCase()) || FUNCTION.has(m[2].toLowerCase())) continue;
    if ([...said.keys()].some((s) => UNIT_NOUNS.has(s))) continue;
    out.push({ draft: m[0], theirs: [...said.values()][0] });
  }
  return out;
}

/** Their stated age restated as "I am 67 years old" when they said it only as
 *  something that happened at 67. A direct "I am 67" or "67 years old" passes. */
export function addedPresentAge(draft: string, tellerText: string): string[] {
  const out: string[] = [];
  for (const m of draft.matchAll(/\bI(?:'m| am)\s+(\d{2,3})(?:\s+years?\s+old)?\b/gi)) {
    const n = m[1];
    const said = new RegExp(`\\bI(?:'m| am)\\s+${n}\\b|\\b${n}\\s+years?\\s+old\\b|\\bage\\s+${n}\\b|\\baged\\s+${n}\\b`, 'i');
    if (!said.test(tellerText)) out.push(m[0]);
  }
  return out;
}

/** Title problems: a number or duration bound to words the teller did not
 *  bind it to ("Infant room closed four months" when the jobs were posted
 *  four months), and an evaluation word they never used. */

/** A stem the set has, or one a typo away from one it has ("hosptial" and "hospital"). */
function hasNear(set: ReadonlySet<string>, st: string): boolean {
  if (set.has(st) || set.has(`${st}e`) || (st.endsWith('e') && set.has(st.slice(0, -1)))) return true;
  if (st.length < 5) return false;
  const near = (a: string, b: string): boolean => {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (i === a.length || i === b.length) return true;
    return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  };
  for (const w of set) if (near(st, w)) return true;
  return false;
}

/** A hardship claim in a title has to be one the teller made: each family is the words for it in either language, and the
 *  teller's turns must hold a word of the same family. */
const HARDSHIP_CLAIMS: { label: string; re: RegExp }[] = [
  { label: 'died', re: /(?<![\p{L}])(died|dies|dead|death|passed away|passed on|passed|killed|murdered|lost (?:him|her|my (?:husband|wife|son|daughter|mother|father|brother|sister|baby|partner))|murió|murio|muerte|falleci\w*|murieron|perdí a)(?![\p{L}])/iu },
  { label: 'evicted', re: /\b(evict\w*|foreclos\w*|desalojad\w*|desalojo|desahuci\w*)/i },
  { label: 'diagnosed', re: /\b(diagnos\w*|diagnostic\w*)/i },
  { label: 'fired', re: /(?<![\p{L}])(fired|laid off|layoffs?|let go|terminated|lost (?:my|his|her|our) job|despedid\w*|despidieron|perdí (?:mi|el) (?:trabajo|empleo))(?![\p{L}])/iu },
  { label: 'assaulted', re: /\b(assault\w*|attacked|raped|beaten|abused|agredid\w*|asalt\w*|violad\w*)/i },
];

/** A teller sentence that gives a number as a quote or an expectation, not as what happened. */
const NUMBER_QUOTE_RE = /\b(told|tell|said|says|quoted|promised|promise|estimated|estimate|expected|supposed|would|should|shouldn't|must|ought|meant|going to|was to|were to|prometieron|dijeron|deber[ií]a|debe|deben)\b/i;

/** "Nine weeks is too long.": the number leads a general statement, not an event. */
const NUMBER_LED_RE = /^\W*\$?[\d,.]+\s+\w+\s+(?:is|are|was|were)\b|^\W*(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\s+\w+\s+(?:is|are|was|were|es|son)\b/i;

/** The number is given as what they were told or what should be: a marker (told, would, should...) in the few words before it or the
 *  word after it, or a sentence the number leads ("Nine weeks is too long."). A marker elsewhere in the sentence does not count:
 *  "fail two cheaper drugs before it would cover the one" gives "two" as what happened. */
function quotedNumber(clause: string, n: string): boolean {
  if (NUMBER_LED_RE.test(clause)) return true;
  const words = clause.split(/\s+/).filter(Boolean);
  const at = words.findIndex((w) => numbersIn(w.replace(/[,.;:!?]+$/, '')).has(n));
  if (at < 0) return NUMBER_QUOTE_RE.test(clause);
  return NUMBER_QUOTE_RE.test(words.slice(Math.max(0, at - 6), at).join(' ')) || NUMBER_QUOTE_RE.test(words.slice(at + 1, at + 2).join(' '));
}

const ABSENCE_NEG = /(?<![\p{L}-])(without|no|nadie|sin)(?![\p{L}-])/giu;
const ABSENCE_SKIP = new Set(['longer', 'more', 'matter', 'doubt', 'sooner', 'one', 'other']);

/** "Without warning", "no help", "nadie lo sabía", "sin aviso": an absence the title claims. Each is returned with the clause it
 *  sits in (to the next comma or the end) and whether the teller's words hold the thing it says is missing. */
export function absenceClaims(title: string, tellerText: string): { shape: string; clause: string; supported: boolean }[] {
  const out: { shape: string; clause: string; supported: boolean }[] = [];
  const theirStems = new Set(contentStems(tellerText));
  const spanish = looksSpanish(title) || /[áéíóúñ¿¡]/i.test(title);
  for (const m of (title || '').matchAll(ABSENCE_NEG)) {
    const neg = m[1].toLowerCase();
    // Spanish "no" is ordinary negation of a verb ("no veía"), not a claim that something was absent.
    if (neg === 'no' && spanish) continue;
    const rest = (title || '').slice((m.index ?? 0) + m[0].length);
    const clause = (m[0] + rest.split(/[,;:.!?]/)[0]).trim();
    const next = rest.trim().split(/\s+/).slice(0, 2).map((x) => x.replace(/[^\p{L}'’-]/gu, '')).filter(Boolean);
    if (next.some((x) => ABSENCE_SKIP.has(x.toLowerCase()))) continue;
    const stems = contentStems(next.join(' '));
    if (!stems.length) continue;
    const supported = stems.every((st) => hasNear(theirStems, st));
    out.push({ shape: clause.slice(0, 60), clause, supported });
  }
  return out;
}

export function titleProblems(title: string, tellerMsgs: string[], topic: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  const tellerText = tellerMsgs.join('\n');
  const ev = addedEvaluation(title, tellerText);
  for (const h of HARDSHIP_CLAIMS) {
    const hit = (title || '').match(h.re);
    if (hit && !h.re.test(tellerText)) out.push(`the title says "${hit[0]}", which they did not say`);
  }
  if (ev.length) out.push(`"${ev[0]}" is not something they said`);
  for (const a of absenceClaims(title, tellerText)) if (!a.supported) out.push(`the title adds "${a.shape}", which they did not say`);
  // The title goes through the same supported-facts check as the draft: an event or a link it adds ("after permits were filed",
  // "because of") is a claim they did not make. A new plain noun or a paraphrase is allowed.
  const theirStems = new Set(contentStems(tellerText));
  const tws = (title || '').split(/\s+/).filter(Boolean);
  tws.forEach((w, i) => {
    const bare = w.replace(/[^\p{L}'’-]/gu, '');
    const st = contentStems(bare, topic)[0];
    if (!st || hasNear(theirStems, st)) return;
    const afterLink = tws.slice(Math.max(0, i - 4), i).some((x) => /^(after|before|since|because|once|until|when|despite|tras|porque|desde|despu[eé]s)$/i.test(x.replace(/[^\p{L}]/gu, '')));
    const eventVerb = /^[a-z]{4,}ed$/i.test(bare);
    if (afterLink || eventVerb) out.push(`the title says "${bare}", which they did not say`);
  });
  // A month in the title has to sit with the same words in what they said ("half doses since March" when it was June).
  const MONTH = /^(january|february|march|april|may|june|july|august|september|october|november|december)$/i;
  const twm = (title || '').split(/\s+/).filter(Boolean);
  twm.forEach((tok, i) => {
    const bare = tok.replace(/[^\p{L}]/gu, '');
    if (!MONTH.test(bare) || (bare.toLowerCase() === 'may' && i > 0 && /^[a-z]/.test(tok) )) return;
    const near = contentStems(twm.slice(Math.max(0, i - 3), i + 3).join(' '), topic).filter((x) => x !== stem(bare));
    if (!near.length) return;
    let hit = false;
    tellerMsgs.forEach((msg, mi) => {
      const mw = msg.split(/\s+/);
      // The answer to a question about it sits in the message before: "taking half doses" then "since june".
      const before = new Set(contentStems(tellerMsgs[mi - 1] ?? ''));
      mw.forEach((w, j) => {
        if (w.replace(/[^\p{L}]/gu, '').toLowerCase() !== bare.toLowerCase()) return;
        const around = new Set([...contentStems(mw.slice(Math.max(0, j - 8), j + 9).join(' ')), ...before]);
        if (near.some((x) => around.has(x))) hit = true;
      });
    });
    if (!hit) out.push(`"${twm.slice(Math.max(0, i - 2), i + 2).join(' ')}" puts "${bare}" with words they did not put it with`);
  });
  // A number in the title has to be one they gave, and it has to count what they said it counts (a number moved from one
  // event to another is a false claim: "died waiting nine weeks" when nine weeks was the quoted wait and six was his).
  const tw = (title || '').split(/\s+/).filter(Boolean);
  const theirNums = numbersIn(tellerText);
  // Clause by clause: "on the list for six weeks, but they told him it would be nine weeks" gives each number its own clause.
  const tellerSents = tellerMsgs.flatMap((m) => splitSentences(m)).flatMap((x) => x.split(/,\s+|;\s+|\s+(?:but|and|pero)\s+/i)).map((x) => x.replace(/^\s*(?:but|and|pero|y)\s+/i, ''));
  const titleHasMarker = NUMBER_QUOTE_RE.test(title || '');
  tw.forEach((tok, i) => {
    const n = [...numbersIn(tok.replace(/[,.]$/, ''))][0];
    if (!n) return;
    if (!theirNums.has(n)) {
      out.push(`"${tok}" is not a number they gave`);
      return;
    }
    const where = tellerSents.filter((x) => numbersIn(x).has(n));
    if (!where.length) return;
    // (i) the words the title puts around it share a content word with a sentence where they gave it.
    const win = tw.slice(Math.max(0, i - 5), i + 6).filter((_, j) => j !== Math.min(i, 5)).join(' ');
    // Only the number's own unit ('years' after 'three') is left out of the words around it; another unit word ('day off') may bind it.
    const ownUnit = UNIT_NOUNS.has((tw[i + 1] ?? '').toLowerCase().replace(/[^\p{L}]/gu, '')) ? stem(tw[i + 1]) : '';
    const notUnit = (x: string) => x !== ownUnit;
    const near = contentStems(win, topic).filter(notUnit);
    // The campaign's own words (bill, fine) are left out of the first look so a topic word alone does not vouch for a number;
    // when that finds nothing, the same words may, since the teller's clause is often only "the bill was 52,000 dollars".
    const nearAll = contentStems(win).filter(notUnit);
    const matches = (words: string[]) => where.some((x) => { const set = new Set(contentStems(x)); return words.some((st) => hasNear(set, st)); });
    // "$100 a week": the amount and its rate, both in their clause.
    const rate = tw.slice(i + 1, i + 4).join(' ').toLowerCase().match(/^(?:an?|per|each|every)\s+(week|month|day|hour|year)\b|^(weekly|monthly|daily|hourly|yearly)\b/);
    const unit = rate ? (rate[1] ?? { weekly: 'week', monthly: 'month', daily: 'day', hourly: 'hour', yearly: 'year' }[rate[2]!]) : null;
    const rateOk = !!unit && /^[$€]|\d/.test(tok) && where.some((x) => x.toLowerCase().includes(unit!) || (unit === 'day' && /\bdaily\b/i.test(x)));
    // An amount that answers a question ("I owed one hundred eighty six dollars") has no context of its own in their clause. It is
    // misplaced only when the title's words belong to a different amount they gave ("a $9,400 helicopter bill" when the bill was $52,000).
    const money = /^[$€]/.test(tok) || /^dollars?\b/i.test(tw[i + 1] ?? '');
    const amountLike = (x: string) => /[$€]|\bdollars?\b|\bbucks\b/i.test(x) || [...numbersIn(x)].some((v) => Number(v) >= 50 && !/^(19|20)\d\d$/.test(v));
    const otherAmount = money && tellerSents.some((x) => amountLike(x) && !numbersIn(x).has(n) && (() => { const set = new Set(contentStems(x)); return nearAll.some((st) => hasNear(set, st)); })());
    const ok = !near.length || matches(near) || matches(nearAll) || rateOk || (money && !otherAmount);
    if (!ok) {
      out.push(`the title puts "${tok}" with words they did not put it with. They said: "${where[0].trim()}"`);
      return;
    }
    // (ii) a number they gave only as what they were told, or what should be, is not what happened.
    if (where.every((x) => quotedNumber(x, n)) && !titleHasMarker) {
      out.push(`the title states "${tok}" as what happened, but they gave it as what they were told or what should be. They said: "${where[0].trim()}"`);
    }
  });
  return out;
}

/** What the teller said, for the draft: no decline, no "just write it". A
 *  message that is only a decline is dropped; "just write it. more slots" keeps
 *  "more slots". The "Rather not say" button is handled by the caller. */
export function tellerDraftMessages(msgs: string[]): string[] {
  const out: string[] = [];
  for (const m of msgs) {
    const kind = classifyAnswer(m);
    if (kind === 'decline') continue;
    if (kind === 'write_it') {
      const keep = splitSentences(m).filter((s) => classifyAnswer(s) !== 'write_it' && classifyAnswer(s) !== 'decline' && !/\b(just write|you write|write it|honestly can you)\b/i.test(s));
      if (keep.length) out.push(keep.join(' '));
      continue;
    }
    out.push(m);
  }
  return out;
}

const CHAT_TALK = /\b(i(?:'d| would) rather not|i prefer not to|rather not say|just write it|i (?:declined|skipped) (?:that|this|the|your|a) question|i (?:declined|skipped) it|prefiero no)\b/i;
/** A draft sentence that is chat with the guide, not part of the story. A sentence that carries a number the teller gave is
 *  a fact of theirs, never chat ("I skipped the October visit and ran out of my medication for eleven days"). */
export const isChatTalk = (sentence: string, tellerText = ''): boolean => {
  if (!CHAT_TALK.test(sentence)) return false;
  if (tellerText) {
    const theirs = numbersIn(tellerText);
    if ([...numbersIn(sentence)].some((n) => theirs.has(n))) return false;
  }
  return true;
};

const INTERROGATIVE_JOIN = /\b(and|or)\s+(what|how|why|who|which|when|where|is|are|do|does|did|can|could|would|will|should|was|were)\b/i;

export interface NoteContext {
  tellerText: string;
  /** Every guide question already asked. */
  guideQuestions: string[];
  /** Guide questions the teller declined or skipped. */
  declined: string[];
}

/** Notes to the teller: at most two, each one question about a missing
 *  specific, never about something they declined, skipped or already answered. */
export function cleanNotes(notes: string[], ctx: NoteContext): string[] {
  const theirs = new Set(contentStems(ctx.tellerText));
  const earlier = [...ctx.guideQuestions, ...ctx.declined].map((q) => new Set(contentStems(q)));
  const kept: string[] = [];
  for (const raw of notes) {
    const n = raw.trim();
    if (!n) continue;
    if ((n.match(/\?/g) ?? []).length !== 1 || !/\?\s*$/.test(n)) continue;
    if (INTERROGATIVE_JOIN.test(n) || /,\s*(what|how|why|who|which|is|are|do|does)\b/i.test(n)) continue;
    if (/\b(for example|such as|e\.g\.|or something else)\b/i.test(n)) continue;
    if (/\bI\b/.test(n) || /\b(left out|omitted|rules?|stronger|more useful|did not (write|say)|guidelines?|instructions?)\b/i.test(n)) continue;
    const ns = contentStems(n);
    if (ns.length === 0) continue;
    // A question about something they said (every word theirs) asks for nothing missing.
    if (ns.every((s) => theirs.has(s))) continue;
    // Asked before and declined, skipped or answered.
    const overlaps = earlier.some((q) => {
      const both = ns.filter((s) => q.has(s)).length;
      return both >= 2 && both / ns.length >= 0.5;
    });
    if (overlaps) continue;
    kept.push(n);
    if (kept.length === 2) break;
  }
  return kept;
}

/** True when a note would be dropped by `cleanNotes` (for the harness). */
export function notesNeedCleaning(notes: string[], ctx: NoteContext): boolean {
  return cleanNotes(notes, ctx).length < notes.filter((n) => n.trim()).length;
}
