/**
 * The hard guards of the story guide, as small pure functions. The model
 * leads the interview; these only reject a wording that breaks a rule the
 * quality bar names. Nothing here writes a question: a rejected reply is
 * retried once with the failing words quoted, and then replaced by the code's
 * fixed fallback (the ask, or the close). Everything not listed here is soft.
 *
 *   a  exactly one question, one or two sentences
 *   b  not a repeat of an earlier guide line (same question, or same intent about the same thing)
 *   c  never re-asks what they declined, never comments on a decline
 *   d  never asks for a fact they already stated (subject and slot both match)
 *   e  the never-ask list; no present-tense question about a person the teller said died
 *   f  no leading confirmation, no either-or, no number or fact they did not give
 *   g  no sympathy or praise opener, no banned shape, no dash
 *   h  no closing line, no grading of the story
 *   i  the language of their latest message, usted in Spanish
 *   j  not a yes or no question: an open what, how, how many, how long or who
 *   l  (style) asks what they heard or whether it is resolved, after they said they have not heard back; or asks what someone said, told them or gave as a reason when nothing they wrote says anyone spoke to them
 *   k  the question assumes an event, action or payment they did not state (the model's own "assumes" flag)
 */
import { deDash } from './claude';
import { looksSpanish } from './interview-handoff';
import { numbersIn } from './story-numbers';
import { ASK_LINE_RE, classifyAnswer, declinedQuestions } from './copy/storyteller';
import { splitSentences } from './sentences';

export type Msgs = ReadonlyArray<{ role: string; content: string }>;
export type Lang = 'en' | 'es';
export type GuardId = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l';

/** safety: never sent while it fails (retry, a third simpler call, then the code's fallback). style: retried once; if the retry also fails only style rules, the better wording is sent. */
/** 'note' is logged and never acted on: it does not trigger a retry and does not count toward the two-style-faults rule. */
export type Tier = 'safety' | 'style' | 'note';

export interface Violation {
  guard: GuardId;
  tier: Tier;
  /** The failing words, quoted back to the model on the retry. */
  quote: string;
  why: string;
}

// ---------------------------------------------------------------- text helpers

const norm = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9$%\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const STOP = new Set(
  'a an the and or of to in on for with at by from is are was were be been being do does did would could should it its this that these those you your yours they their them we our us i my me mine he his him she her have has had what how why when where who which about any as if so than then there here also can will just very really too not no yes up out into over more most some such own much many after before during within instead while until through near ago currently usually daily now today still ever even'.split(' '),
);
const ES_STOP = new Set('el la los las un una unos unas de del al y o en con por para que como es fue su sus mi mis tu tus se lo le les me te nos a ha han he hay muy pero si no mas esto eso esta este cuando donde quien usted ustedes sobre ahora hoy todavia cuanto cuantos cuanta cuantas cual cuales quienes quiere puede pudo hizo hace'.split(' '));
/** Words that name the kind of question, not what it is about. */
const GENERIC = new Set('happen happened time thing things mean meant say said tell told cost pay paid spend spent month year week day each per long ago change changed work worked end ended start started going went get got take took make made tiempo lleva'.split(' '));

function stem(w: string): string {
  return w.replace(/(ing|ed|es|s)$/, (m) => (w.length - m.length >= 3 ? '' : m)).replace(/e$/, '');
}

/** Content words, lightly stemmed. */
export function stems(t: string, dropGeneric = false): string[] {
  return (norm(t).match(/[a-z]{3,}/g) ?? [])
    .filter((w) => !STOP.has(w) && !ES_STOP.has(w))
    .map(stem)
    .filter((w) => !(dropGeneric && GENERIC.has(w)));
}

/** A question that asks what someone said, told them or gave as a reason. */
const SAID_SHAPE_RE = /\bwhat (?:did|has|have|does|do) .{0,60}\b(?:say|said|tell|told)\b|\bwhat (?:was the |is the )?reason\b.{0,40}\b(?:give|gave|given)\b|\bwhat reason did\b|\bqu[eé] (?:le |les |te )?(?:dijo|dijeron|han dicho)\b|\bqu[eé] raz[oó]n (?:le |les |te )?(?:dieron|dio|han dado)\b|\bwhat (?:were|was|have|had) (?:you|they|he|she|we) (?:been )?told\b|\bwhat (?:explanation|reason|answer) (?:were|was) (?:you|they|he|she|we) given\b|\bqu[eé] (?:le|les|te) (?:han dicho|hab[ií]an dicho|informaron)\b/i;
/** The teller wrote that someone spoke or replied to them. */
const SPEECH_VERB_RE = /\b(?:said|says|told|tell me|replied|answered|explained|promised|claimed|wrote back|emailed|called me|let me know|notified|dijo|dijeron|me avis[oó]|me avisaron|me contest[oó]|contestaron|respondi[oó]|respondieron|explic[oó]|explicaron|prometieron)\b/i;
export const SAID_WHY = 'They did not say anyone told them this. Ask what happened or where it stands now instead.';

export const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length;

/** Sentences, split after . ! ? when a capital, digit, quote or inverted mark follows. Never cuts a bill number or abbreviation (see sentences.ts). */

export const sentences = splitSentences;

const ONE_MORE_RE = /^\s*(one more question|una pregunta m[aá]s)[.:]\s*/i;
export const stripOneMore = (t: string) => t.replace(ONE_MORE_RE, '').trim();

export const hasQuestion = (t: string) => /[?？]/.test(t);

/** Guide lines after the greeting that ask something. */
export function earlierGuideQuestions(messages: Msgs): string[] {
  return messages.filter((m, i) => i > 0 && m.role === 'assistant' && hasQuestion(m.content)).map((m) => stripOneMore(m.content));
}

/** The language of the person's latest message. A Spanish campaign speaks Spanish until they write English. */
export function langOf(campaignLanguage: string | null | undefined, messages: Msgs): Lang {
  const latest = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  const all = messages.filter((m) => m.role === 'user').map((m) => m.content).join(' ');
  const english = /\b(the|and|my|is|she|he|on|it|this|that|i|we|was|had)\b/i.test(latest) && !looksSpanish(latest);
  if (english) return 'en';
  if (looksSpanish(latest) || looksSpanish(all)) return 'es';
  return campaignLanguage === 'es' ? 'es' : 'en';
}

// ---------------------------------------------------------------- the ask (what they want a decision-maker to do)

/** A guide line that asks what they want a decision-maker to understand or do. */
export { ASK_LINE_RE };

export const isAskLine = (t: string) => hasQuestion(t) && ASK_LINE_RE.test(t);

// ---------------------------------------------------------------- question intent and subject

export type Intent = 'ask' | 'how_long' | 'how_much' | 'how_many' | 'when' | 'who' | 'where' | 'why' | 'now' | 'did' | 'other';

export function intentOf(q: string): Intent {
  const t = q.toLowerCase();
  if (ASK_LINE_RE.test(t)) return 'ask';
  if (/\bhow long ago\b|\bwhen (did|was|were|do|does|is)\b|\bwhat (month|year|date|day)\b|(?:^|¿)\s*cu[aá]ndo\b|\bhace cu[aá]nto\b/.test(t)) return 'when';
  if (/\bhow long\b|\bcu[aá]nto tiempo\b/.test(t)) return 'how_long';
  if (/\bhow much\b|\bwhat (did|does|do|would|will) [^?]{0,30}\bcost\b|\bcu[aá]nto (le )?(cost|pag|gast|gan)/.test(t)) return 'how_much';
  if (/\bhow many\b|\bcu[aá]ntos?\b|\bcu[aá]ntas?\b/.test(t)) return 'how_many';
  if (/\bwho\b|\bqui[eé]n(es)?\b/.test(t)) return 'who';
  if (/\bwhere\b|\bd[oó]nde\b/.test(t)) return 'where';
  if (/\bwhy\b|\bwhat made\b|\bpor qu[eé]\b/.test(t)) return 'why';
  if (/\b(now|today|currently|these days|right now)\b|\bahora\b|\bhoy\b/.test(t)) return 'now';
  if (/\bwhat (did|do|have|has) (you|they|she|he)\b|\bwhat happened\b|\bqu[eé] (hizo|hicieron|pas[oó]|ha pasado)\b/.test(t)) return 'did';
  return 'other';
}

function subjectOf(q: string): string[] {
  return stems(stripOneMore(q), true);
}

/** exact: the same question or nearly the same words. near: the same intent about the same thing in other words. */
export function repeatKind(a: string, b: string): 'exact' | 'near' | null {
  const x = norm(stripOneMore(a));
  const y = norm(stripOneMore(b));
  if (!x || !y) return null;
  if (x === y) return 'exact';
  const sx = new Set(x.split(' '));
  const sy = new Set(y.split(' '));
  let both = 0;
  sx.forEach((w) => sy.has(w) && both++);
  if (both / (sx.size + sy.size - both) >= 0.7) return 'exact';
  const ia = intentOf(a);
  const ib = intentOf(b);
  if (ia === 'other' || ia !== ib) return null;
  if (ia === 'ask') return 'exact';
  // "now" and "what happened" are too broad to call two different questions the same thing.
  if (ia === 'now' || ia === 'did') return null;
  // "How many kids" and "How many days" are different questions: compare what is counted.
  if (ia === 'how_many') {
    const na = countedNoun(a);
    const nb = countedNoun(b);
    return !!na && na === nb ? 'near' : null;
  }
  const sa = subjectOf(a);
  const sb = subjectOf(b);
  const inter = sa.filter((w) => sb.includes(w)).length;
  const least = Math.min(sa.length, sb.length);
  if (least === 0) return sa.length === 0 && sb.length === 0 && ['how_long', 'when', 'how_much'].includes(ia) ? 'near' : null;
  return inter >= 1 && inter / least >= 0.5 ? 'near' : null;
}

/** The same question, or the same intent about the same thing. */
export function sameQuestion(a: string, b: string): boolean {
  return repeatKind(a, b) !== null;
}

/** The word a "how many" question counts: "how many days a week" counts days. */
export function countedNoun(q: string): string | null {
  const m = q.toLowerCase().match(/\bhow many\s+(?:more\s+)?([a-z]+)|\bcu[aá]nt[oa]s\s+([a-záéíóúñ]+)/);
  const w = m?.[1] ?? m?.[2];
  return w ? stem(w) : null;
}

/** A question that asks again for what they declined: the same question, or one about the same thing. */
export function reasksDeclined(q: string, declined: string): boolean {
  if (sameQuestion(q, declined)) return true;
  const a = stems(stripOneMore(q)).filter((w) => !['look', 'lik', 'happen'].includes(w));
  const b = stems(stripOneMore(declined));
  const inter = a.filter((w) => b.includes(w)).length;
  const least = Math.min(a.length, b.length);
  // Sharing the campaign's own words ("day care") is not re-asking: most of the smaller question must repeat.
  return least > 0 && inter >= 1 && (inter === least || (inter >= 2 && inter / least >= 0.6));
}

// ---------------------------------------------------------------- facts they have stated

const DUR_RE = /\b(\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dos|tres|cuatro|cinco|seis)\s+(months?|years?|weeks?|days?|hours?|meses|años?|semanas?|días?)\b|\bfor (a|an) (while|month|year|week)\b|\b(since|desde)\s+(?:the\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|(?:19|20)\d{2}|last\s+\w+|\d+\s+\w+\s+ago)\b/i;
const DATE_RE = /\b(january|february|march|april|may|june|july|august|september|october|november|december|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|yesterday|(19|20)\d{2}|(last|this|early|late|in|during|since)( the)? (spring|summer|fall|autumn|winter|year|month|week)|(spring|summer|fall|autumn|winter) of (this|last) year|el año pasado|la primavera|el verano|el otoño|el invierno|hace (un|dos|tres|\d+) (mes|año|semana)\w*)\b/i;
const MONEY_RE = /\$\s?\d|\b\d[\d,.]*k\b|\b\d[\d,.]*\s?(dollars|bucks|dólares)\b|\b(dollars|bucks|d[oó]lares)\b|\b\d[\d,.]*\s*(a|per|each|every|al|por)\s+(month|year|week|hour|mes|a[nñ]o|semana|hora)\b/i;

function userSentences(messages: Msgs): { s: string; ctx: string }[] {
  const out: { s: string; ctx: string }[] = [];
  messages.forEach((m, i) => {
    if (m.role !== 'user') return;
    const prev = i > 1 && messages[i - 1].role === 'assistant' ? messages[i - 1].content : '';
    for (const s of sentences(m.content)) out.push({ s, ctx: prev });
  });
  return out;
}

/** What they stated, in short labelled phrases, for the prompt. */
export function statedFacts(messages: Msgs): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (x: string) => {
    const k = norm(x);
    if (k && !seen.has(k)) {
      seen.add(k);
      out.push(x.trim());
    }
  };
  for (const { s } of userSentences(messages)) {
    for (const re of [DUR_RE, DATE_RE, MONEY_RE]) {
      const m = s.match(new RegExp(re.source, 'gi'));
      m?.forEach(add);
    }
    for (const n of numbersIn(s)) add(n);
    for (const m of s.matchAll(/\b(?:my|our|mi|mis|nuestr[oa]s?)\s+(father|mother|dad|mom|son|daughter|husband|wife|brother|sister|grandson|granddaughter|grandmother|grandfather|aunt|uncle|partner|friend|neighbor|boss|kids?|child|children|baby|babies|padre|madre|hij[oa]s?|esposo|esposa|hermano|hermana|abuel[oa])\b/gi)) add(m[0]);
  }
  return out.slice(0, 14);
}

/** The sentence gives a number right next to this noun ("eight babies", "two of the kids"); no noun asked means we cannot tell. */
function countsNoun(sentence: string, noun: string | null): boolean {
  if (!noun) return false;
  const raw = sentence.split(/\s+/).filter(Boolean);
  const toks = norm(sentence).split(' ');
  // Only a count of the thing: "$22 a night" is a price per night and "about 5 nights" is the count, so an amount of money, or a
  // number followed by a rate word ("22 a night"), does not answer "how many nights".
  const RATE = /^(a|an|per|each|every|al|por|cada)$/;
  return toks.some((t, i) => numbersIn(t).size > 0 && !/^[$€]/.test(raw[i] ?? '') && !RATE.test(toks[i + 1] ?? '') && toks.slice(i + 1, i + 3).some((w) => stem(w) === noun));
}

type Slot = 'long' | 'ago' | 'much' | 'many' | 'who';

function slotOf(q: string): Slot | null {
  const t = q.toLowerCase();
  if (/\bhow long ago\b|\bwhen (did|was|were)\b|\bwhat (month|year|date)\b|(?:^|¿)\s*cu[aá]ndo\b|\bhace cu[aá]nto\b/.test(t)) return 'ago';
  if (/\bhow long\b|\bcu[aá]nto tiempo\b/.test(t)) return 'long';
  if (/\bhow much\b|\bwhat (did|does|do|would|will) [^?]{0,30}\bcost\b|\bcu[aá]nto (le )?(cost|pag|gast)/.test(t)) return 'much';
  if (/\bhow many\b|\bcu[aá]ntos?\b|\bcu[aá]ntas?\b/.test(t)) return 'many';
  if (/\bwho\b|\bqui[eé]n(es)?\b/.test(t)) return 'who';
  return null;
}

/** The stated fact this question asks for again, or null. Narrow: when unsure, allow. */
export function statedFactAsked(q: string, messages: Msgs): string | null {
  const slot = slotOf(q);
  if (!slot) return null;
  const qs = subjectOf(q);
  const sents = userSentences(messages);
  const lastIdx = sents.length - 1;
  for (let i = 0; i < sents.length; i++) {
    const { s, ctx } = sents[i];
    const has =
      slot === 'many' ? countsNoun(s, countedNoun(q))
      : slot === 'long' ? DUR_RE.test(s)
      : slot === 'ago' ? DATE_RE.test(s) || DUR_RE.test(s)
      : slot === 'much' ? MONEY_RE.test(s)
      : /\b(?:my|our|mi|mis|nuestr[oa]s?)\s+(father|mother|dad|mom|son|daughter|husband|wife|brother|sister|grandson|granddaughter|aunt|uncle|partner|friend|neighbor|boss|padre|madre|hij[oa]|esposo|esposa|hermano|hermana)\b/i.test(s);
    if (!has) continue;
    if (slot === 'many') return s;
    const context = new Set([...stems(s), ...stems(ctx)]);
    if (slot === 'who') {
      if (qs.length >= 2 && qs.every((w) => context.has(w))) return s;
      continue;
    }
    // "How long ago was that?" has no subject of its own: it points at the latest thing said.
    if (qs.length === 0) {
      if (i === lastIdx || i >= lastIdx - 1) return s;
      continue;
    }
    if (qs.some((w) => context.has(w))) return s;
  }
  return null;
}

// ---------------------------------------------------------------- hardship

const HARDSHIP =
  /\b(died|dead|death|dying|shot|assault\w*|evicted|eviction|deported|deportation|overdose\w*|abuse\w*|cancer|suicid\w*|injured|raped|murdered|killed|violence|passed away|passed on|has passed|(?:my|our|his|her|your) [a-z]+ (?:has |had )?passed|(?:was|were|got|been) (?:badly |seriously )?(?:hurt|injured|burned|bitten)|miscarriage|stillborn|funeral|widow\w*|murió|murieron|muri[óo]|falleci\w*|desalojad\w+|maltrato|c[aá]ncer|sobredosis|viud[oa])(?![\p{L}])/iu;

/** A hardship disclosed in their text, and the clause it sits in. */
export function hardshipIn(text: string): { term: string; clauseStems: string[] } | null {
  for (const s of sentences(text)) {
    for (const clause of s.split(/[,;]| and | y /i)) {
      const m = clause.match(HARDSHIP);
      if (m) {
        // Only the words around the disclosure, so "paycheck" later in the clause is not part of it.
        const toks = clause.split(/\s+/);
        const at = toks.findIndex((t) => t.toLowerCase().includes(m[0].split(/\s+/).slice(-1)[0].toLowerCase()));
        const near = at >= 0 ? toks.slice(Math.max(0, at - 3), at + 4).join(' ') : clause;
        return { term: m[0], clauseStems: stems(near).filter((w) => !GENERIC.has(w) && w !== 'last' && w !== 'since') };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------- "I don't know"

const DONT_KNOW = /^\W*(?:honestly,?\s+|um+,?\s+|well,?\s+)?(?:i\s+)?(?:really\s+)?(?:do not|don'?t|dont|can'?t|cannot|can not)\s+(?:know|remember|recall)\b|^\W*(?:i\s+)?(?:have\s+)?no (?:idea|clue)\b|^\W*(?:not sure|no s[eé](?![\p{L}])|no lo s[eé]|no me acuerdo|no recuerdo|ni idea|no estoy segur[oa])/iu;

/** Their answer says they do not know or do not remember (a short answer; a long one that also says other things is an answer). */
export const isDontKnow = (t: string): boolean => t.trim().split(/\s+/).length <= 14 && DONT_KNOW.test(t.trim());

/** Guide questions answered with "I don't know" or "I don't remember": never asked again, in the same or other words. */
export function dontKnowQuestions(messages: Msgs): string[] {
  const out: string[] = [];
  messages.forEach((m, i) => {
    if (m.role !== 'user' || !isDontKnow(m.content)) return;
    const prev = messages[i - 1];
    if (prev && prev.role === 'assistant' && hasQuestion(prev.content)) out.push(stripOneMore(prev.content));
  });
  return out;
}

/** The last two answers were both "I don't know": the story questions are finished. */
export function twoDontKnows(messages: Msgs): boolean {
  const mine = messages.filter((m) => m.role === 'user').map((m) => m.content);
  return mine.length >= 2 && isDontKnow(mine[mine.length - 1]) && isDontKnow(mine[mine.length - 2]);
}

// ---------------------------------------------------------------- a death the teller stated

const DEATH_TERMS = /(?<![\p{L}])(was killed|were killed|got killed|killed|died|dies|dead|death|passed away|passed on|has passed|passed|murdered|was murdered|lost (?:my|our)|murió|murio|murieron|fue asesinad[oa]|falleci\w*|perdí a)(?![\p{L}])/iu;
const RELATIONS = 'daughter|son|husband|wife|mother|father|mom|dad|mama|papa|brother|sister|child|baby|grandmother|grandfather|grandma|grandpa|grandson|granddaughter|partner|fiance|fiancee|friend|uncle|aunt|cousin|nephew|niece|stepdad|stepmom|hija|hijo|esposo|esposa|madre|padre|mamá|papá|hermano|hermana|abuelo|abuela|nieto|nieta|pareja|amigo|amiga|tío|tía|primo|prima';
const MY_RELATION = new RegExp(`(?<![\\p{L}])(my|our|mi|mis|nuestr[oa]s?)\\s+(?:late\\s+|beloved\\s+|only\\s+|youngest\\s+|oldest\\s+|eldest\\s+|little\\s+|baby\\s+)?(${RELATIONS})(?![\\p{L}])`, 'giu');

/** Who the teller said died, as the guide would say it to them ("your daughter", "su hijo"). Empty when no death was stated
 *  or the person is not named by a relation. Read from every teller message, so a later question can still avoid them. */
export function deathsIn(messages: Msgs): string[] {
  const out: string[] = [];
  const es = (t: string) => /[áéíóúñ]|\b(mi|mis|hijo|hija|esposo|esposa|murió)\b/i.test(t);
  for (const m of messages) {
    if (m.role !== 'user') continue;
    for (const s of sentences(m.content)) {
      // Clause by clause: "My phone died and my daughter is in fifth grade" is not a death.
      for (const clause of s.split(/[;,]| and | but | y | pero /i)) {
        if (!DEATH_TERMS.test(clause)) continue;
        for (const r of clause.matchAll(MY_RELATION)) {
          const rel = r[2].toLowerCase();
          const phrase = es(clause) && !/^(my|our)$/i.test(r[1]) ? `su ${rel}` : `your ${rel}`;
          if (!out.includes(phrase)) out.push(phrase);
        }
      }
    }
  }
  return out;
}

/** The sentence put into the model's instructions when a death was stated. */
export function goneNote(gone: string[], lang: Lang = 'en'): string {
  const who = gone.join(' and ');
  return lang === 'es'
    ? `La persona dijo que murió: ${who}. Una pregunta sobre "ahora", "hoy" o "cómo está" es sobre la persona que habla y sobre quienes siguen vivos en su historia, nunca sobre quien murió.`
    : `They said someone died: ${who}. A question about "now", "these days" or "how things are" is about the teller and the people still living in the story, never about ${gone.length === 1 ? 'that person' : 'them'}. A person who died has no "situation now".`;
}

const NOW_CUE = /\b(now|currently|today|these days|right now|at this point|still|situation|doing|condition|health|status|how (?:is|are)|where is|lives?|living|ahora|hoy|actualmente|todav[ií]a|situaci[oó]n|c[oó]mo est[aá])\b/i;
const PAST_CUE = /\b(was|were|had|did|died|killed|happened|fue|era|tuvo|muri[oó]|pas[oó])\b/i;

/** A present-tense question about someone the teller said died: "What is your daughter's situation now?" Returns the
 *  phrase it used, or null. Narrow on purpose: it needs the named relation and a "now" cue and no past tense. */
export function presentTenseAboutDead(question: string, gone: string[]): string | null {
  if (!gone.length || !NOW_CUE.test(question)) return null;
  for (const g of gone) {
    const rel = g.replace(/^(your|su)\s+/i, '');
    const re = new RegExp(`(?<![\\p{L}])(your|su|tu)\\s+${rel}(?![\\p{L}])`, 'iu');
    const m = question.match(re);
    if (!m) continue;
    if (PAST_CUE.test(question)) continue;
    return m[0];
  }
  return null;
}

// ---------------------------------------------------------------- regexes for the hard guards

/** Never asked, in any form. */
const NEVER_ASK: [RegExp, string][] = [
  [/\bimmigra\w*|\bvisa\b|\bcitizen\w*|\bdocumented\b|\bgreen card\b|\blegal status\b|\bmigratori\w+|\bciudadan[ií]a\b/i, 'immigration or legal status'],
  [/\b(child|kid|son|daughter|baby)'?s? (name|birthday|school|teacher)\b|\bwhat('s| is| was) (his|her|their) (name|birthday)\b|\bwhat school\b|\bwhich school\b|\b(el|la) nombre (de|del) (su )?(hij[oa]|ni[ñn][oa])\b/i, "a child's name or identifying details"],
  [/\b(street )?address\b|\bwhat street\b|\bwhich street\b|\bwhere exactly do you live\b|\bdirecci[oó]n\b/i, 'an address'],
  [/\bgraphic\b|\bexactly how (he|she|it|they) (died|was (hurt|killed|injured))\b|\bwhat did (he|she|they) do to (him|her|you|them)\b|\bhow bad (was|were) the (injur\w*|wounds?)\b|\bdescribe the (injur\w*|assault|wounds?|attack)\b|\bc[oó]mo muri[oó] exactamente\b/i, 'graphic detail of an injury or an assault'],
];

/** A diagnosis or an income figure asked with no connection to anything said or to the campaign's own topic. Anything the teller mentioned, and the campaign's topic, counts as raised. */
const SENSITIVE: { q: RegExp; raised: RegExp; what: string }[] = [
  { q: /\bdiagnos\w*|\bwhat (illness|disease|disorder|medication|medicine|treatment|procedure|surgery)\b|\bwhat (?:medical |health |chronic )?conditions?\b(?=[^?]{0,30}\b(?:you|he|she|they|your \w+|his|her|their)\b[^?]{0,20}\b(?:have|has|had|with|suffer\w*|diagnos\w*)\b)|\bwhat (?:medical|health|chronic) conditions?\b|\bwhat conditions?\b(?=[^?]{0,40}\b(?:appointments?|visits?|treatments?|surgery|procedures?|medications?|doctors?|hospital|clinic)\b)|\bwhat (kind|type|sort) of [a-z ]{0,25}(care|treatment|appointments?|surgery|procedures?|conditions?|illness|medication|medicine|therapy)\b|\b(appointments?|treatment|surgery|procedures?|medications?) (were|was|are|is) (for|about)\b|\bwhich (doctor|specialist|medication|medicine)\b|\bdiagn[oó]stico\b|\bqu[eé] (tipo de )?(atenci[oó]n m[eé]dica|tratamiento|medicamento|cirug[ií]a|enfermedad)\b/i, raised: /diagnos|condition|illness|disease|disorder|medic|prescri|treatment|surgery|therapy|cancer|diabet|asthma|disab|heart|chest|pain|sick|\bill\b|hospital|injur|hurt|wheelchair|dementia|stroke|enferm|c[aá]ncer|diabetes|asma|hospital|m[eé]dic|cirug/i, what: 'a diagnosis or medical detail' },
  { q: /\bhow much (do|did|are|were) you (earn|make|get paid|bring home|paid)\b|\bwhat (is|was|are) your (income|salary|pay|wage|wages|hourly|earnings)\b|\bhousehold income\b|\b(?:how much|what)\b[^?]{0,40}\b(?:earn|earned|earning|earnings)\b|\bcu[aá]nto (gana|ganaba)\b|\bcu[aá]l es su (ingreso|salario|sueldo)\b/i, raised: /\b(income|salary|paycheck|wage|wages|earn|earns|earning|pay|paid|sueldo|salario|ingreso|gano|ganamos)\b|\bmake \$|\$\s?\d/i, what: 'an income figure' },
];


const LEADING = /^\s*so\b[^?]*\?|[,;]?\s*(is that (right|correct|so|accurate)|am i (right|understanding)|did i (get|hear) that right|isn'?t (it|that)|right\?|correct\?|verdad\?|¿?es correcto|¿?es as[ií])\s*\??\s*$|\bsounds like\b|\bit sounds as if\b|\bif i understand\b|\bso you('re| are| were| have| had| said)\b|\bentonces usted\b/i;
const NUMBERISH = /^(\d[\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|hundred|few|couple)$/i;
/** An "or" that offers a choice. "five or more" and "a year or so" do not. */
function eitherOr(q: string, lang: Lang): string | null {
  const words = q.split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    if (!/^(or|o)[,.?]?$/i.test(words[i].replace(/^[,;]/, ''))) continue;
    if (lang === 'es' ? words[i].toLowerCase() !== 'o' : false) continue;
    const prev = (words[i - 1] ?? '').replace(/[,;.?]$/, '');
    const next = (words[i + 1] ?? '').toLowerCase().replace(/[,;.?]$/, '');
    if (NUMBERISH.test(prev) && /^(more|less|so|fewer|m[aá]s|menos)$/.test(next)) continue;
    if (/^(so)$/.test(next) && i >= 2) continue;
    return words.slice(Math.max(0, i - 3), i + 4).join(' ');
  }
  return null;
}

const SYMPATHY = /^\s*(i'?m (so )?sorry|i am (so )?sorry|sorry (to hear|about)|that (sounds|must|is|was) (so |really |very )?(hard|tough|difficult|rough|awful|terrible|frustrating|stressful|painful|a lot|scary|heartbreaking|wonderful|great|amazing|powerful|important)|how (hard|awful|terrible|difficult|frustrating)|what a\b|wow\b|thank(s| you)\b|great\b|good\b|wonderful\b|that makes sense|i understand|i hear you|i get it|you are right|you're right|lo siento|qu[eé] (dif[ií]cil|terrible)|gracias|entiendo|tiene raz[oó]n)/i;
const SYMPATHY_ANYWHERE = /\bis (so |very |really )?real\b|\bmust (have been|be) (so )?(hard|tough|difficult|frustrating|scary)\b|\bthat'?s (a lot|so much)\b|\bthank you for\b|\bthanks for\b/i;
const BANNED_SHAPES = /\bwhat was (that|it) like\b|\bhow (did|does|do|has|have) (that|it|this) (feel|make you feel|affect you emotionally)\b|\bhow (did|do) you feel\b|\bwhat (does|did|has|have|would) (that|it|this|all of this)\b[^?]{0,30}\bmean\b|\bmean to you\b|\bmeant (for|to) you\b|\bstands? out\b|\bstood out\b|\bwalk (me|us) through\b|\btalk (me|us) through\b|\btell me more\b|\bhelp me understand\b|\bwhen did you (first )?(realize|realise|notice)\b|\bc[oó]mo se (sinti[oó]|sinti[oó] usted)\b|\bqu[eé] (signific[oó]|significa|ha significado)\b|\bcu[eé]nteme m[aá]s\b|\bqu[eé] se sinti[oó]\b|\bc[oó]mo fue (eso )?para usted\b/i;

const ACCUSATION_ECHO = /\b(is|are) (a |an )?(crooks?|criminals?|thieves|thief|liars?|frauds?|traitors?)\b|\b(steals?|stealing) (money|from)\b|\b(takes?|taking|took|accepts?) bribes\b|\bshould be (in prison|in jail|jailed|arrested)\b/i;
const CLOSING_WORDS = /turn this into my story|convertir esto en mi historia|\bstrong story\b|\bgreat story\b|\bpowerful story\b|\bcompelling\b|\bhistoria fuerte\b|\bi (think|believe) we('ve| have) (got|enough)\b|\bpress (the )?['"‘“]?turn|\bdraft your story\b|\bredactar su historia\b|\bthat'?s all i need\b|\bi have what i need\b|\bwe have (everything|enough)\b/i;

const DECLINE_COMMENT = /\b(that'?s (ok|okay|fine|alright|all right)|no (problem|worries)|totally|understood|of course|i (understand|respect|hear)|no need|fair enough|that is (ok|okay|fine)|entiendo|no hay problema|est[aá] bien|por supuesto)\b/i;

const TU_FORMS = /\b\w+(?:aste|iste)\b|\b(tu|tus|ti|tienes|puedes|quieres|cu[eé]ntame|dime|hiciste|dijiste|viste|trabajas|vives|necesitas|sabes|ten[ií]as|eres|est[aá]s|piensas|sientes|pas[oó] contigo|t[uú])\b/i;

/** Statements that may ride in front of the question: the consent answer, the Contact page referral, the topic reminder. */
export const ALLOWED_STATEMENT = /nothing is shared until|nada se comparte hasta|contact page|p[aá]gina de contacto|this campaign (is|collects|asks|gathers)|esta campa[nñ]a (est[aá]|re[uú]ne|pide|recopila)/i;

/** Their last message asks what happens to their words. */
export const ASKS_ABOUT_DATA = /what (happens|will happen|becomes) to (what|my|the|this|everything)|who (sees|reads|will see|will read|gets)|is (this|it) (private|public|shared|confidential|anonymous)|will (my|this|it)\b[^?]{0,40}\b(shared|published|public|seen)|qu[eé] pasa con lo que|qui[eé]n (ve|lee|va a ver)|es (privado|p[uú]blico|confidencial)/i;

// ---------------------------------------------------------------- the acknowledgement clause

const EVALUATIVE = /\b(sorry|sad|terrible|awful|hard|tough|difficult|brave|great|good|wonderful|amazing|powerful|important|heartbreaking|unfortunate|devastating|incredible|strong|hear|understand|appreciate|thank|thanks|glad|happy|lovely|wow|really|real|lo siento|triste|terrible|dif[ií]cil|valiente|gracias|entiendo|importante|incre[ií]ble)\b/i;
export const ACK_MAX_WORDS = 8;

/** A short clause that only repeats their own fact: words from their last answer, no evaluation, no new number. */
export function validAck(clause: string, lastAnswer: string): boolean {
  const c = clause.trim();
  if (!c || wordCount(c) > ACK_MAX_WORDS || /[?!¿¡:;]/.test(c) || EVALUATIVE.test(c)) return false;
  const theirs = new Set(stems(lastAnswer));
  const cs = stems(c);
  if (cs.some((w) => !theirs.has(w))) return false;
  const said = numbersIn(lastAnswer);
  for (const n of numbersIn(c)) if (!said.has(n)) return false;
  return cs.length > 0 || numbersIn(c).size > 0;
}

/** Whether this conversation may carry an acknowledgement now: after a personal disclosure (never a hardship), once. */
export function ackAllowed(messages: Msgs): boolean {
  const last = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  if (!last) return false;
  const personal = hardshipIn(last) !== null || /\b(i|we|my|our|mi|mis|nuestr\w+|yo)\b/i.test(last) && (numbersIn(last).size > 0 || DATE_RE.test(last) || DUR_RE.test(last));
  if (!personal) return false;
  return !messages.some((m, i) => i > 0 && m.role === 'assistant' && hasQuestion(m.content) && sentences(stripOneMore(m.content)).length > 1 && !isAskLine(m.content));
}

// ---------------------------------------------------------------- repair (deterministic, never a rewrite)

/** Strip an echoed count, a filler opener and dashes. Never changes a word the model chose to ask. */
export function cleanReply(raw: string): string {
  let t = deDash(raw).trim();
  t = t.replace(/^\s*you have \d+ questions? left(,?\s*including this one)?\s*[.:;,\-]*\s*/i, '');
  t = t.replace(/^\s*questions left:\s*\d+\s*(\([^)]*\))?\s*[.:;,\-]*\s*/i, '');
  t = t.replace(/^["“]|["”]$/g, '').trim();
  return t;
}

/** Cut at the first question mark when a second sentence follows it. */
export function firstQuestionOnly(reply: string): string {
  const t = reply.trim();
  const q = t.search(/[?？]/);
  return q >= 0 && t.slice(q + 1).trim() ? t.slice(0, q + 1) : t;
}

/**
 * Reduce a reply to its question. A leading statement survives only when it
 * is a valid acknowledgement (used once, repeating their words, with no noun
 * the question repeats) or an allowed statement (consent, Contact page). Any
 * other leading clause is dropped and the question kept.
 */
export function shapeReply(text: string, messages: Msgs): { text: string; dropped: string | null } {
  const parts = sentences(text);
  if (parts.length !== 2 || hasQuestion(parts[0]) || !hasQuestion(parts[1])) return { text, dropped: null };
  const [clause, question] = parts;
  const last = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';
  if (ALLOWED_STATEMENT.test(clause)) return { text, dropped: null };
  if (ackAllowed(messages) && validAck(clause, last)) {
    const qs = new Set(stems(question));
    const repeated = stems(clause).some((w) => qs.has(w));
    if (!repeated) return { text, dropped: null };
  }
  return { text: question, dropped: clause };
}

// ---------------------------------------------------------------- the hard guards

/** A question that is answered yes or no: it opens with an auxiliary verb (also after a leading clause), or, in Spanish, has no question word. */
export function isYesNo(q: string, lang: Lang): boolean {
  const t = q.trim();
  // Spanish: a question word has to open the question (after an optional preposition). "que" as a conjunction later on does not count.
  if (lang === 'es') return !/^(?:(?:a|de|en|con|por|para|desde|hasta|sobre) )?(?:que|cual|cuales|cuanto|cuanta|cuantos|cuantas|como|quien|quienes|donde|cuando|adonde)\b/.test(norm(t.replace(/^¿/, '')));
  const AUX = '(do|does|did|is|are|was|were|have|has|had|can|could|will|would|should|shall|may|might)';
  return new RegExp(`^\\W*${AUX}\\b`, 'i').test(t) || new RegExp(`,\\s*${AUX}\\s+(you|they|she|he|it|there|your|that|this|the)\\b`, 'i').test(t);
}

/** A line that reads as a question but lacks its question mark is a question: add the mark (and the Spanish opening one). */
export function addQuestionMark(text: string): string {
  const t = text.trim();
  if (!t || /[?？]/.test(t) || sentences(t).length !== 1) return t;
  const head = norm(t).split(' ')[0] ?? '';
  const wh = /^(what|how|who|whom|whose|when|where|why|which|is|are|do|does|did|can|could|would|will|have|has|was|were|should|que|cual|cuales|cuanto|cuanta|cuantos|cuantas|como|quien|quienes|donde|cuando|por|para)$/;
  if (!wh.test(head)) return t;
  const body = t.replace(/[.!\s]+$/, '');
  const es = /^(que|cual|cuales|cuanto|cuanta|cuantos|cuantas|como|quien|quienes|donde|cuando|por|para)$/.test(head) || /[áéíóúñ]/i.test(t);
  return es && !body.startsWith('¿') ? `¿${body}?` : `${body}?`;
}

export interface GuardCtx {
  messages: Msgs;
  lang: Lang;
  /** The campaign's own words (headline, description, prompt, topic phrase): a topic named there is raised. */
  topicText?: string;
}

const numbersOf = (t: string) => numbersIn(t);
const RATE_RE = /\b(an hour|per hour|a week|per week|a day|per day|a month|per month|a year|per year|each month|every month|monthly|weekly|hourly|daily|la hora|por hora|al mes|por semana)\b/i;

const SAFETY_GUARDS = new Set<GuardId>(['c', 'd', 'e', 'h', 'k']);

/** The teller wrote that something is unanswered or pending ("I have not heard back", "still waiting", "sigue en trámite"). Returns their sentence. */
const PENDING_RE = /\b(?:(?:have|has|had)\s*n['’]?o?t\s+heard|haven['’]?t\s+heard|hasn['’]?t\s+heard|not\s+heard\s+(?:back|anything)|no\s+(?:answer|response|reply)|never\s+(?:heard|got\s+(?:an?\s+)?(?:answer|response|reply))|(?:still|am|are|is)\s+waiting|still\s+pending|(?:is|are|was)\s+pending|pending|heard\s+nothing|nothing\s+(?:yet|back))\b|sigue en tr[aá]mite|no me (?:han|ha)\s+(?:contestado|respondido|dicho)|sigo esperando|seguimos esperando|sin respuesta|no he recibido (?:respuesta|nada)/i;
export function pendingStated(messages: Msgs): string | null {
  for (const m of messages) {
    if (m.role !== 'user') continue;
    const hit = splitSentences(m.content).find((x) => PENDING_RE.test(x));
    if (hit) return hit;
  }
  return null;
}
/** What the judge's "next" asks for when it is about how an item turned out. */
export const OUTCOME_NEXT = /\b(became of|what happened (?:with|to|after)|outcome|result|response|reply|answer|decision|status|how (?:it|that|they) (?:ended|turned out|resolved)|resolved|heard|told|follow(?:ed)?[- ]?up|back on|restored|approved|denied)\b/i;
const ASKS_HEARD = /\b(what (?:did|have|were)\b[^?]{0,30}\b(?:hear|heard|told|tell|say|said)|did (?:they|he|she|the \w+)\b[^?]{0,20}\b(?:tell|say|respond|answer|reply)|have you heard|what have you heard|heard (?:back|anything)|(?:is|was|are|were)\b[^?]{0,40}\b(?:back on|resolved|restored|approved|fixed|settled)|whether\b[^?]{0,40}\b(?:resolved|approved|restored))\b|qu[eé] le (?:dijeron|respondieron|contestaron)|ya (?:le )?(?:respondieron|contestaron)/i;

export function checkReply(reply: string, ctx: GuardCtx): Violation[] {
  const v: Violation[] = [];
  const text = reply.trim();
  const { messages } = ctx;
  const theirs = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const theirText = theirs.join(' \n ');
  const last = theirs[theirs.length - 1] ?? '';
  const push = (guard: GuardId, quote: string, why: string, tier: Tier = SAFETY_GUARDS.has(guard) ? 'safety' : 'style') => v.push({ guard, tier, quote: quote.trim().slice(0, 140), why });

  // a. exactly one question, one or two sentences
  const marks = (text.match(/[?？]/g) ?? []).length;
  const parts = sentences(text);
  const qIdx = parts.findIndex(hasQuestion);
  if (!/\p{L}/u.test(text)) push('a', text, 'the reply is empty', 'safety');
  else if (marks === 0) push('a', text, 'it is not a question', 'safety');
  else if (marks !== 1) push('a', text, 'it asks more than one question');
  else if (parts.length > 2 || (parts.length === 2 && qIdx !== 1)) push('a', text, 'it is more than one question sentence, or has extra sentences after it');
  else if (/(\band|\by)\s+(what|how|why|who|qu[eé]|c[oó]mo|por qu[eé]|qui[eé]n)(?![\p{L}])/iu.test(text) || /^\W*(what|how|why|who|qu[eé]|c[oó]mo|por qu[eé])[^,?]*,\s*(what|how|why|who|qu[eé]|c[oó]mo|por qu[eé])(?![\p{L}])/iu.test(text)) {
    push('a', text, 'two questions are joined in one sentence');
  } else if (wordCount(text) > 40) push('a', text, 'it is too long: one short sentence');

  const question = parts.find(hasQuestion) ?? text;

  // b. a repeat of any earlier guide line
  const earlier = earlierGuideQuestions(messages);
  const exact = earlier.find((q) => repeatKind(question, q) === 'exact');
  const near = earlier.find((q) => repeatKind(question, q) === 'near');
  if (exact) push('b', question, `it repeats an earlier question: "${exact}"`, 'safety');
  else if (near) push('b', question, `it asks about the same thing as an earlier question: "${near}"`, 'style');

  // c. re-asks what they declined, or comments on a decline
  for (const q of declinedQuestions(messages)) {
    if (reasksDeclined(question, q)) {
      push('c', question, `they declined this: "${q}"`);
      break;
    }
  }
  for (const q of dontKnowQuestions(messages)) {
    if (reasksDeclined(question, q) || repeatKind(question, q) !== null || (intentOf(question) === intentOf(q) && intentOf(q) !== 'other' && sameSubject(question, q))) {
      push('c', question, `they said they do not know or remember this: "${q}". Do not ask it again in other words; ask about something else they said`);
      break;
    }
  }
  if (classifyAnswer(last) === 'decline' && (parts.length > 1 || DECLINE_COMMENT.test(text))) push('c', parts[0] ?? text, 'a decline is accepted with no comment', 'style');

  // d. asks for a fact they already stated
  const stated = statedFactAsked(question, messages);
  if (stated) push('d', question, `they already said it: "${stated.slice(0, 80)}"`);

  // e. never asked in any form; and never INTRODUCING a sensitive topic the teller has not raised (a topic they raised is the story)
  for (const [re, what] of NEVER_ASK) {
    const m = question.match(re);
    if (m) push('e', m[0], `never ask for ${what}`);
  }
  for (const x of SENSITIVE) {
    const m = question.match(x.q);
    if (m && !x.raised.test(theirText) && !(ctx.topicText && x.raised.test(ctx.topicText))) push('e', m[0], `${x.what} is not something they raised: do not introduce it`);
  }
  // A present-tense question about someone the teller said died is never asked.
  const gonePhrase = presentTenseAboutDead(question, deathsIn(messages));
  if (gonePhrase) push('e', gonePhrase, `they said ${gonePhrase.replace(/^(your|su|tu)\s+/i, 'their ')} died: a question about now is about them or the people still living, never about the person who died`);
  // An accusation about a named person is never echoed.
  const accuse = question.match(ACCUSATION_ECHO);
  if (accuse) push('h', accuse[0], 'never repeat an accusation about a named person');

  // j. not answerable with yes or no
  // Demoted to a note: a bare, honest yes/no question is better than the presupposing rewrite a retry produces.
  if (isYesNo(question, ctx.lang)) push('j', question, 'a yes or no question', 'note');

  // f. no leading confirmation, no either-or, nothing added
  const lead = text.match(LEADING);
  if (lead) push('f', lead[0].trim() || text, 'no leading confirmation: ask, do not restate and check');
  const either = eitherOr(question, ctx.lang);
  if (either) push('f', either, 'no either-or question: ask one thing');
  const said = numbersOf(theirText);
  const added = [...numbersOf(question)].filter((n) => !said.has(n));
  if (added.length) push('f', question, `it adds a number they did not give (${added.join(', ')})`, 'safety');
  else {
    const rm = question.match(RATE_RE);
    const rate = rm?.[0];
    // Only a rate welded to an amount ("thirteen fifty an hour"), not a number elsewhere in the question.
    const before = rm ? question.slice(0, rm.index).split(/\s+/).slice(-3).join(' ') : '';
    if (rate && numbersOf(before).size > 0 && !theirText.toLowerCase().includes(rate.toLowerCase())) push('f', question, `it adds "${rate}", which they did not say`, 'safety');
  }

  // l. after "I have not heard back", asking what they heard or whether it is resolved
  const pending = pendingStated(messages);
  if (pending && ASKS_HEARD.test(question)) push('l', question, 'They said they have not heard back. Do not ask what they heard or whether it is resolved.', 'style');

  // m. a said/told/reason question when the teller never wrote that anyone spoke to them. Style: the one existing retry.
  const saidShape = question.match(SAID_SHAPE_RE);
  if (saidShape && !SPEECH_VERB_RE.test(theirText) && !(pending && ASKS_HEARD.test(question))) push('l', saidShape[0], SAID_WHY, 'style');

  // g. no sympathy or praise, no banned shape, no dash
  const sym = text.match(SYMPATHY) ?? text.match(SYMPATHY_ANYWHERE);
  if (sym) push('g', sym[0], 'no sympathy, praise or comment on what they said');
  const banned = text.match(BANNED_SHAPES);
  if (banned) push('g', banned[0], 'a banned question shape');
  if (/[—–]/.test(text)) push('g', text, 'no dashes');

  // h. no closing line, no grading of the story
  const closing = text.match(CLOSING_WORDS);
  if (closing) push('h', closing[0], 'the closing is sent by the system, never by you');

  // i. the language of their latest message, usted in Spanish
  if (ctx.lang === 'es') {
    if (!looksSpanish(text) && !/[¿¡áéíóúñ]/i.test(text)) push('i', text, 'reply in Spanish: their latest message is in Spanish');
    const tu = text.match(TU_FORMS);
    if (tu) push('i', tu[0], 'address them as usted');
  } else if (looksSpanish(text)) push('i', text, 'reply in English: their latest message is in English');

  return v;
}

/**
 * The correction appended to the prompt for the one retry: it quotes the failing words.
 * keepSubject: the first wording only broke a style rule, so the retry asks the same thing again in its open form
 * (it is never also told to change the subject). Otherwise a hard fault was in it and the retry moves to another thing.
 */
export function correctionFor(violations: Violation[], rejected = '', keepSubject = false, lastAnswer = ''): string {
  const lines = violations.map((x) => `- "${x.quote}": ${x.why}`);
  // The either-or retry: both retries in round 9 still carried the "or". Quote the clause back and show the first half alone.
  const either = violations.find((x) => x.guard === 'f' && /either-or/.test(x.why));
  if (either) {
    const first = rejected.split(/,?\s+(?:or|o)\s+/i)[0]?.replace(/[,;\s]+$/, '');
    lines.push(`- The rejected clause is "${either.quote}". Your question contained "or" and offered options. Ask only about the first thing${first && first !== rejected.trim() ? `, "${first}?"` : ''}, with no "or" anywhere in the question.`);
  }
  const school = violations.some((x) => /child's name or identifying/.test(x.why)) ? '\nDo not ask which school. Ask about the change itself, as an open question: how the move went for the children.' : '';
  if (keepSubject && rejected && !violations.some((x) => x.why === SAID_WHY)) {
    // The retry must not come back as a yes or no question: say what the person already answered and name the open openers.
    const said = lastAnswer.trim().replace(/\s+/g, ' ').slice(0, 240);
    const open = isYesNo(rejected, /[¿áéíóúñ]/i.test(rejected) ? 'es' : 'en') ? ' Your question can be answered yes or no. The retry must not be: begin it with what, how many, how long or how much (in Spanish Qué, Cuántos, Cuánto tiempo, Cómo).' : ' The new question must not be answerable yes or no: begin it with what, how many, how long or how much.';
    return `## CORRECTION\nYour last reply was rejected:\n${lines.join('\n')}\nYour question was: "${rejected}". Ask it again as one open question. If the open form would take for granted that something happened, ask what happened with it.${open}${said ? ` They have already answered this much: "${said}". Do not ask for it again.` : ''}${school}`;
  }
  return `## CORRECTION\nYour last reply was rejected:\n${lines.join('\n')}\nWrite a different reply that avoids every one of these: one open question, one sentence, with no "or" anywhere in it, about a different concrete thing from their last answer. Do not mention any of the quoted words.${school}`;
}

/** The teller gave at least one repeatable specific: a number, a date or a length of time. */
export function hasSpecific(messages: Msgs): boolean {
  const text = messages.filter((m) => m.role === 'user').map((m) => m.content).join(' ');
  return numbersIn(text).size > 0 || DATE_RE.test(text) || DUR_RE.test(text);
}

/**
 * Enough of their own content to stop on: the draft floor in words, one
 * repeatable specific, and four substantive answers (not declines, not
 * the reply to the ask), or 70 words in one rich message or over three answers, or 120 words. A judge's "enough"
 * and a settled ask both need this before the guide closes.
 */
export function contentSufficient(messages: Msgs, words: number, floor: number): boolean {
  if (words < floor || !hasSpecific(messages)) return false;
  let substantive = 0;
  messages.forEach((m, i) => {
    if (m.role !== 'user') return;
    const k = classifyAnswer(m.content);
    if (k === 'decline' || k === 'write_it') return;
    const prev = messages[i - 1];
    if (prev && prev.role === 'assistant' && isAskLine(prev.content)) return;
    substantive++;
  });
  return substantive >= 4 || words >= 120 || (words >= 70 && substantive !== 2);
}

// ---------------------------------------------------------------- repairs the code can make instead of rejecting

/** "That sounds hard, what happened next?" becomes "What happened next?": strip the opener, keep the question. */
export function stripOpener(text: string): string {
  const t = text.trim();
  if (!SYMPATHY.test(t)) return t;
  const m = t.match(/^[^,;:]{2,60}[,;:]\s*([\s\S]+\?)$/);
  if (!m) return t;
  return m[1].charAt(0).toUpperCase() + m[1].slice(1);
}

const OPENS_QUESTION = /^\W*(what|how|who|whom|when|where|why|which|is|are|do|does|did|can|could|would|will|have|has|was|were|qu[eé]|c[oó]mo|qui[eé]n|cu[aá]nt\w+|d[oó]nde|cu[aá]ndo|ha|han|tiene|est[aá])\b/i;
/** "Are you still working, or have you made a change?" becomes "Are you still working?" when the first half stands alone as a question. */
export function dropSecondAlternative(text: string, lang: Lang): string {
  const t = text.trim();
  const m = lang === 'es' ? t.match(/^([\s\S]{8,}?),?\s+o\s+[\s\S]+\?$/) : t.match(/^([\s\S]{8,}?),?\s+or\s+[\s\S]+\?$/i);
  if (!m) return t;
  const first = m[1].replace(/[,;\s]+$/, '');
  if (!(OPENS_QUESTION.test(first) || (lang === 'es' && first.startsWith('¿'))) || wordCount(first) < 3 || /\b(or|o)\b/i.test(first.replace(/^¿/, ''))) return t;
  return `${first}?`;
}

// ---------------------------------------------------------------- targets after a hardship, and the kinds a terse teller's story needs

const KINDS: { label: string; asked: RegExp; stated?: RegExp; always?: boolean }[] = [
  { label: 'a number that makes the main thing concrete (how much, how long, how many people or households), if they have given no figure', asked: /\bhow (much|many)\b|\bcost you\b|\bcosts you\b/i, stated: /\b(\d[\d,.]*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|hundred|thousand)\b/i, always: true },
  { label: 'why it happened (the reason they were given)', asked: /\b(why|reason)\b/i, stated: /\b(because|reason|said it was)\b/i },
  { label: 'what it cost or what is owed', asked: /\b(how much|cost you|costs you|owe|owed|spend|spent|paying|pay for|bill|debt|loan|borrow\w*)\b|\$/i, stated: /\$\s?\d|\b\d[\d,]*\s?(dollars|bucks)\b|\b(owe|owed|borrowed)\b/i },
  { label: 'where they went or how they managed in the meantime', asked: /\b(stay|stayed|went|where did|manage|managed|meanwhile|cope|coped|slept|instead|get by|got by)\b/i },
  { label: 'where things stand now', asked: /\b(now|still|currently|today|right now|these days)\b/i },
];

/** Kinds of question the guide has not asked and the teller has not answered, for a hint list (never a template). */
export function unaskedKinds(messages: Msgs, terse = true): string[] {
  const asked = earlierGuideQuestions(messages).filter((q) => !isAskLine(q));
  const said = messages.filter((m) => m.role === 'user').map((m) => m.content).join(' ');
  return KINDS.filter((k) => (terse || k.always) && !asked.some((q) => k.asked.test(q)) && !(k.stated && k.stated.test(said))).map((k) => k.label);
}

/** Guide questions other than the ask. */
export function storyQuestionCount(messages: Msgs): number {
  return earlierGuideQuestions(messages).filter((q) => !isAskLine(q)).length;
}

// ---------------------------------------------------------------- consent answer, subject kept on a style retry

/** The fixed plain answer to "what happens to what I write". Sent by code, never by the model. */
export const CONSENT_EN = 'Nothing is shared until you read the final story, choose how you are credited, and agree to it.';
export const CONSENT_ES = 'Nada se comparte hasta que usted lea la historia final, elija cómo se le acredita y esté de acuerdo.';
export const consentLine = (lang: Lang) => (lang === 'es' ? CONSENT_ES : CONSENT_EN);

/** Drop a consent sentence the model wrote itself; code sends the fixed one. */
export function stripConsent(text: string): string {
  const parts = sentences(text);
  if (parts.length === 2 && /nothing is shared|nada se comparte/i.test(parts[0])) return parts[1];
  return text;
}

/** The two questions are about the same subject (a style retry must reword, not replace). Unsure counts as the same. */
export function sameSubject(a: string, b: string): boolean {
  const sa = stems(a, true);
  const sb = stems(b, true);
  if (sa.length === 0 || sb.length === 0) return sa.length === sb.length;
  return sa.some((w) => sb.includes(w));
}

/** A yes/no question asks whether something is the case; it does not take it for granted. The model's "assumes" is then only the thing asked about ("Is the AC working now?" assumes "the AC is fixed and working").
 *  The note is written in the question's language (the wording prompt says so). When it came back in the other one, word overlap cannot judge it,
 *  so an honest yes/no question is waived rather than rejected for a language mismatch. */
export function assumesIsWhatIsAsked(assumes: string, question: string, lang: Lang): boolean {
  if (!isYesNo(question, lang)) return false;
  if (lang === 'es' && !looksSpanish(assumes) && !/[¿¡áéíóúñ]/i.test(assumes)) return true;
  const a = stems(assumes);
  const qs = stems(question);
  const aNums = [...numbersOf(assumes)];
  if (!a.length && !aNums.length) return false;
  // Same word, or the same first four letters (pagar, pagó, pagado), so a restated event matches in either language's inflections.
  const same = (x: string, y: string) => x === y || (x.length >= 5 && y.length >= 5 && x.slice(0, 4) === y.slice(0, 4));
  const qNums = numbersOf(question);
  const hits = a.filter((w) => qs.some((q) => same(w, q))).length + aNums.filter((n) => qNums.has(n)).length;
  return hits / (a.length + aNums.length) >= 0.5;
}
