/**
 * The summary and pull quote that travel with a story, with the storyteller's
 * attribution applied. Same rules as the body: no name unless credited by
 * name, and an anonymous story's go through the redaction pass.
 */
import { deDash, callClaude, extractJSON } from './claude';
import { applyAttribution } from './story-attribution';
import type { AttributionLevel } from './types';
import { splitSentencesRaw } from './sentences';
import { ASK_SENTENCE_RE } from './story-faithful';
import { IMPERATIVE_START } from './story-ask';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replace any name the storyteller typed with a neutral phrase. */
export function stripName(text: string, name: string | null | undefined): string {
  const nm = (name || '').trim();
  let out = text.trim();
  if (!nm) return out;
  for (const part of [nm, ...nm.split(/\s+/)].filter((p) => p.length >= 2)) {
    out = out.replace(new RegExp(`\\b${escapeRegExp(part)}(?:['\u2019]s)?\\b`, 'gi'), 'a community member');
  }
  return out;
}

/** Clean a short free-text field: no dashes, collapsed whitespace, a hard cap. */
export function shortText(t: string | null | undefined, cap: number): string | null {
  const v = deDash((t || '').replace(/\s+/g, ' ').trim()).slice(0, cap).trim();
  return v || null;
}

export const SUMMARY_CAP = 400;
export const QUOTE_CAP = 300;

/** A field the redaction pass cannot run on is dropped, never stored raw. */
export async function attributedExtras(
  summary: string | null | undefined,
  quote: string | null | undefined,
  level: AttributionLevel,
  name: string | null | undefined,
): Promise<{ summary: string | null; pull_quote: string | null }> {
  const one = async (text: string | null, cap: number): Promise<string | null> => {
    if (!text) return null;
    if (level === 'named') return text;
    const r = await applyAttribution(text, level, name);
    if (r.failed) return null;
    // Only a story credited by name carries the name; first name only is not that.
    const out = stripName(r.final_body, name);
    return shortText(out, cap);
  };
  const [s, q] = await Promise.all([one(shortText(summary, SUMMARY_CAP), SUMMARY_CAP), one(shortText(quote, QUOTE_CAP), QUOTE_CAP)]);
  return { summary: s, pull_quote: q };
}

const squash = (t: string) => t.replace(/\s+/g, ' ').trim();
const sentencesOf = (t: string): string[] => splitSentencesRaw(squash(t), { loose: true });
const nWords = (t: string) => t.split(' ').filter(Boolean).length;
const ASK_WORDS = /\b(i want|we want|want (them|decision|lawmakers?|officials?)|understand|should|must|need|fund|cap|please|quiero|necesit\w*|deber\w*|financ\w*|entiendan)\b/i;

/** A sentence that states what they want done: the "I want ..." shapes, a bare request ("Open the library on Saturdays again."),
 *  or the closing sentence of the story when it reads as a want or a should. */
export function isAskLike(sentence: string, isLast = false): boolean {
  const s = sentence.trim();
  return ASK_SENTENCE_RE.test(s) || IMPERATIVE_START.test(s) || (isLast && ASK_WORDS.test(s));
}

/** The best quote in code, from the approved body only: one sentence of theirs that carries the hardest fact (the first with a
 *  dollar amount or number, else the longest), never the ask sentence unless nothing else qualifies. 6 to 40 words, an exact sentence of the body. */
export function pickQuoteFromBody(body: string, nameOk: (s: string) => boolean = () => true): string | null {
  const all = sentencesOf(body);
  const ok = all.filter((s) => nWords(s) >= 6 && nWords(s) <= 40 && nameOk(s));
  const last = all[all.length - 1];
  const facts = ok.filter((s) => !isAskLike(s, s === last));
  const withNumber = facts.find((s) => /\$\s?\d/.test(s)) ?? facts.find((s) => /\d/.test(s));
  if (withNumber) return withNumber;
  if (facts.length) return facts.reduce((a, b) => (nWords(b) > nWords(a) ? b : a));
  return ok.slice().reverse().find((s) => isAskLike(s, s === last)) ?? null;
}

/** A quote is stored only if it is, character for character, in the approved body. */
export function quoteInBody(quote: unknown, body: string): string | null {
  if (typeof quote !== 'string') return null;
  const q = squash(quote).replace(/^["\u201c\u201d']+|["\u201c\u201d']+$/g, '').trim();
  const n = nWords(q);
  if (n < 6 || n > 40) return null;
  return squash(body).includes(q) ? q : null;
}

/** The limit on the summary call. The redaction pass that follows it for an anonymous story has its own limit
 *  (EXTRAS_REDACT_TIMEOUT_MS): in round 9 one 4 second limit covered both calls in a row (about 1.5 s then about 3 s), so 8 of 12
 *  anonymous stories came back with no summary and no pull quote. */
export const EXTRAS_TIMEOUT_MS = 4000;
export const EXTRAS_REDACT_TIMEOUT_MS = 8000;
export const EXTRAS_MODEL = 'claude-haiku-4-5-20251001';
export type ExtrasComplete = (system: string, user: string, signal: AbortSignal) => Promise<string>;
const defaultRedact: ExtrasComplete = (system, user, signal) => callClaude(system, user, 400, { model: EXTRAS_MODEL, signal, temperature: 0, feature: 'story-summary-redact' });
const defaultComplete: ExtrasComplete = (system, user, signal) => callClaude(system, user, 500, { model: EXTRAS_MODEL, signal, temperature: 0, feature: 'story-extras' });

const EXTRAS_SYSTEM = `You read a personal story that someone approved, for an advocacy organization. Return ONLY JSON: {"pull_quote": "...", "summary": "..."}.
"pull_quote": ONE sentence copied EXACTLY, character for character, from the story, 6 to 40 words. Choose one sentence of theirs that carries the hardest fact of the story, exactly as it appears in the story. Never the sentence that says what they want done, unless no other sentence qualifies. When the story states a death, prefer the sentence that says what happened to the person over a sentence about logistics. Never edit it.
"summary": one or two third-person sentences, at most 350 characters, using only facts stated in the story. Use the teller's own nouns and plain verbs, and say what happened, not a category: "A parent drives 58 miles for insulin since the town pharmacy closed", not "A resident of a rural area experienced reduced pharmacy access". Never "a resident of", "an individual" or "a mid-sized city". No slogans, no feelings or outcomes the story does not state. Write the summary in the language the story is written in: a Spanish story gets a Spanish summary, and a story that mixes Spanish and English counts as Spanish. Write the summary so it never needs a pronoun for the teller: start from the teller's role or "Una persona" / "A person", and repeat that noun or restructure the sentence where a pronoun would go. Name relatives by their relation to the teller ("the teller's mother", "su madre" only when it is clear whose). Keep who did what exactly as the story has it. Two sentences at most. The person the story is about is named by what they said about themselves: "A parent", "A renter", "A veteran", "A nurse", "A worker", "A driver", "Una persona", "Un inquilino" only if they said they rent. Take the subject only from the story's own words, never from a guess about gender or family role. Never write mother, father, woman, man, wife, husband, widow, widower, he, she, him or her about the teller unless the story uses that word about the teller. A he or she in the story that is about another person is not the teller. For other people use the relation the story used ("their child", "su hijo" only if the story says son). Add nothing the story does not say: no worked-out totals or sums ("totaling $438", "$47,200 responsible"): a figure appears only as the teller wrote it, and no figures you work out (ratios, totals), no time spans, no "later", no "nearby", a duration is never turned into a distance or a place (a 52 minute wait is not a town 52 minutes away), and keep each fact attached to the thing they attached it to. State what happened, not what you infer from it: if the story says money was never paid, write that it was never paid, not that payment stopped; if it says when something was found, write that moment and no other. The last sentence of the story is what they are asking for, not something that happened: never write it as a fact (an ask for "more daycares open" is not "more daycares have opened"). Example in Spanish ("Una persona maneja 58 millas para conseguir insulina desde que cerró la farmacia del pueblo"). The summary is always in the story's language: a Spanish story never gets an English summary.`;

/** Added to the summary instruction when the story is not credited by full name: no person's name, employer, town or street goes
 *  into the summary at all. The redaction pass after it still runs, unchanged. */
const ANON_SUMMARY_NOTE = `\nThis story is not credited by name. The summary has no person's name, no employer and no town, city or street name: say "a town" or "a city" instead (never "nearby", the story does not say how near), and keep every other fact.`;

const SUMMARY_REDACT_SYSTEM = `You anonymize a short third-person summary of a personal story. Remove identifying details only: names of people (including children), employers, street addresses, small or specific place names, phone numbers, emails, case or ID numbers. Replace each with a neutral phrase ("an employer", "a town") or simply leave it out.
Keep it in the third person ("A parent...", "A worker...", never "I" or "my"). Keep the language it is written in. Keep every fact, number and who did what exactly as it is. Add nothing: no new sentence, no feeling, no consequence, no opinion. Do not lengthen it: the result is no longer than the input. If nothing identifies the person, return the input unchanged.
Return ONLY JSON: {"summary": "..."}`;


// Role words in families: a word of a family in the story covers every word of that family in the summary.
const FAMILIES: string[][] = [
  ['mother', 'mom', 'mama', 'mamá', 'madre', 'mami'],
  ['father', 'dad', 'papa', 'papá', 'padre', 'papi'],
  ['grandmother', 'grandma', 'abuela'],
  ['grandfather', 'grandpa', 'abuelo'],
  ['wife', 'esposa'],
  ['husband', 'esposo', 'marido'],
  ['daughter', 'hija'],
  ['son', 'hijo'],
  ['sister', 'hermana'],
  ['brother', 'hermano'],
  ['woman', 'mujer'],
  ['man', 'hombre'],
];
const FEMALE_FAMILIES = new Set([0, 2, 4, 6, 8, 10]);
const wordRe = (words: string[]) => new RegExp(String.raw`(?<![\p{L}])(?:${words.join('|')})(?![\p{L}])`, 'iu');
const FEMALE_PERSON = wordRe([...FAMILIES.filter((_, i) => FEMALE_FAMILIES.has(i)).flat(), 'girlfriend', 'aunt', 'niece', 'novia', 'tía', 'tia', 'she', 'her', 'ella']);
const MALE_PERSON = wordRe([...FAMILIES.filter((_, i) => !FEMALE_FAMILIES.has(i)).flat(), 'boyfriend', 'uncle', 'nephew', 'novio', 'tío', 'tio', 'he', 'him', 'his', 'él']);

const WIDOW = wordRe(['widow', 'widower', 'viuda', 'viudo']);

/** Words in a summary that give the teller a gender the story does not state: a he/she pronoun when the story has no person of that
 *  gender in it, or a role noun that opens the summary about the teller ("A mother...", "Una madre...", "A grandmother...") when the
 *  story never uses a word of that family. A flagged summary is dropped, never rewritten. Empty when none. */
export function assumedGender(summary: string, body: string): string[] {
  const out: string[] = [];
  const pron = (words: string, person: RegExp) => {
    if (person.test(body)) return;
    const re = new RegExp(String.raw`(?<![\p{L}])(?:${words})(?![\p{L}])`, 'gu');
    for (const m of summary.matchAll(re)) out.push(m[0]);
  };
  pron('she|her|hers|herself|ella|She|Her|Ella', FEMALE_PERSON);
  pron('he|his|him|himself|él|He|His|Him|Él', MALE_PERSON);
  const open = summary.trim().match(/^(?:an?|un|una)\s+(\p{L}+)/iu);
  const noun = open?.[1]?.toLowerCase();
  const fam = noun ? FAMILIES.find((f) => f.includes(noun)) : undefined;
  if (fam && !wordRe(fam).test(body)) out.push(open![1]);
  // widow, widower: a role the teller never used about themselves, anywhere in the summary.
  const widow = summary.match(WIDOW);
  if (widow && !WIDOW.test(body)) out.push(widow[0]);
  return [...new Set(out)];
}

const QUOTED = /"[^"]*"|“[^”]*”|«[^»]*»/g;
const FIRST_PERSON_EN = /\b(?:I'm|I've|I'd|I'll|us)\b|\b(?:me|my|myself|we|we're|we've|our|ours)\b/i;
const ROMAN_I_BEFORE = /\b(?:War|Part|Chapter|Type|Class|Phase|Stage|Level|Act|Title|Grade|Group)\s+$/;
const FIRST_PERSON_ES_LOWER = /(^|[^\p{L}])(?:yo|me|nos|nuestro|nuestra|nuestros|nuestras|conmigo|(?:mi|mis)(?=\s+\p{Ll}))(?![\p{L}])/u;

/** A summary written in the first person, in either language. The summary prompt asks for the third. Pronouns only: "mine" the
 *  noun (a mine in Winnemucca), "I-80", "World War I", a quoted "we" and "Mi Casa" are not first person. */
export function isFirstPerson(text: string): boolean {
  const t = text.replace(QUOTED, ' ');
  if (FIRST_PERSON_EN.test(t)) return true;
  for (const m of t.matchAll(/\bI\b(?![-\u2011\u2013\d])/g)) {
    if (!ROMAN_I_BEFORE.test(t.slice(0, m.index))) return true;
  }
  // Spanish: capitals only count at the start of a sentence ("Mi esposo..."), never inside a name ("Mi Casa").
  return t.split(/(?<=[.!?¿¡])\s+/).some((sent) => FIRST_PERSON_ES_LOWER.test(sent.replace(/^\W*\p{Lu}/u, (c) => c.toLowerCase())));
}

/** The longest run of whole sentences that fits `cap`, or null. Never cuts inside a word. */
export function cutAtSentence(text: string, cap: number): string | null {
  const t = squash(text);
  if (t.length <= cap) return t;
  const sents = sentencesOf(t);
  let out = '';
  for (const s of sents) {
    const next = out ? `${out} ${s}` : s;
    if (next.length > cap) break;
    out = next;
  }
  return out && /[.!?]$/.test(out) ? out : null;
}

/** A summary that passes the anonymous redaction, or null. The redaction has its own instruction (identifying details out, third
 *  person, nothing added). The result is dropped, never stored, when it is in the first person, over the limit, or longer than
 *  what went in by more than a few words: in round 9 the story redaction pass rewrote and lengthened summaries, and a hard cut
 *  then landed mid-word. */
async function redactedSummary(
  summary: string | null,
  level: AttributionLevel,
  name: string | null | undefined,
  redact: ExtrasComplete,
): Promise<string | null> {
  const pre = shortText(summary, SUMMARY_CAP * 3);
  if (!pre || isFirstPerson(pre)) return null;
  let text = pre;
  if (level === 'anonymous') {
    try {
      const ctl = new AbortController();
      const out = await redact(SUMMARY_REDACT_SYSTEM, pre, ctl.signal);
      const j = extractJSON(out) as { summary?: unknown } | null;
      if (!j || typeof j.summary !== 'string' || !j.summary.trim()) return null;
      text = shortText(j.summary, SUMMARY_CAP * 3) ?? '';
    } catch {
      return null;
    }
    if (!text || isFirstPerson(text) || nWords(text) > nWords(pre) + 4) return null;
  } else {
    const r = await applyAttribution(pre, level, name);
    if (r.failed) return null;
    text = shortText(r.final_body, SUMMARY_CAP * 3) ?? '';
  }
  if (level !== 'named') text = stripName(text, name);
  if (level !== 'named' && text.length > SUMMARY_CAP) return null;
  return cutAtSentence(text, SUMMARY_CAP);
}

/**
 * The summary and pull quote the organization sees, derived at submission
 * from the FINAL approved body only (never the interview or an earlier
 * draft). The storyteller does not see or approve them separately. Never
 * blocks the save: any error or a timeout gives nulls.
 */
export async function deriveStoryExtras(
  finalBody: string,
  level: AttributionLevel,
  name: string | null | undefined,
  opts: { complete?: ExtrasComplete; redact?: ExtrasComplete; timeoutMs?: number; redactTimeoutMs?: number } = {},
): Promise<{ summary: string | null; pull_quote: string | null }> {
  const nothing = { summary: null, pull_quote: null };
  const ms = opts.timeoutMs ?? EXTRAS_TIMEOUT_MS;
  const redactMs = opts.redactTimeoutMs ?? Math.max(ms, EXTRAS_REDACT_TIMEOUT_MS);
  try {
    // Step 1: the model call, with its own limit.
    const ctl = new AbortController();
    const out = await within((opts.complete ?? defaultComplete)(level === 'named' ? EXTRAS_SYSTEM : EXTRAS_SYSTEM + ANON_SUMMARY_NOTE, finalBody, ctl.signal), ms, null, () => ctl.abort());
    if (out === null) return nothing;
    const json = extractJSON(out) as { pull_quote?: unknown; summary?: unknown } | null;
    // The body already has the attribution applied. A quote that carries a
    // name the story is not credited with is never used.
    const nameOk = (s: string) => level === 'named' || stripName(s, name) === s.trim();
    let quote = quoteInBody(json?.pull_quote, finalBody);
    if (quote && !nameOk(quote)) quote = null;
    // A quote that is the ask is used only when nothing else qualifies.
    if (quote && isAskLike(quote, squash(finalBody).endsWith(quote))) {
      const alt = pickQuoteFromBody(finalBody, nameOk);
      if (alt && !isAskLike(alt, squash(finalBody).endsWith(alt))) quote = alt;
    }
    if (!quote && json) quote = pickQuoteFromBody(finalBody, nameOk);
    // A summary that gives the teller a gender or role the story does not state gets one retry that names the word. Code never
    // rewrites it; if the retry names one again too, there is no summary.
    const sys = level === 'named' ? EXTRAS_SYSTEM : EXTRAS_SYSTEM + ANON_SUMMARY_NOTE;
    let rawSummary: string | null = null;
    if (typeof json?.summary === 'string') {
      const flagged = assumedGender(json.summary, finalBody);
      if (flagged.length === 0) rawSummary = json.summary;
      else {
        const ctl2 = new AbortController();
        const retry = await within(
          (opts.complete ?? defaultComplete)(`${sys}\nYour first summary used ${flagged.map((w) => `"${w}"`).join(', ')}, which the story does not say about the person. Write the summary again. Name the person only by what they said about themselves ("A parent", "A worker", "Una persona"), with none of those words, and keep every fact.`, finalBody, ctl2.signal),
          ms,
          null,
          () => ctl2.abort(),
        );
        const j2 = retry ? (extractJSON(retry) as { summary?: unknown } | null) : null;
        if (typeof j2?.summary === 'string' && assumedGender(j2.summary, finalBody).length === 0) rawSummary = j2.summary;
      }
    }
    // Step 2: the redaction pass on the summary (anonymous only), with its own limit. A summary it cannot finish in time is
    // dropped, never stored raw; the quote is an exact sentence of the approved body and does not wait on it.
    const summary = await within(redactedSummary(rawSummary, level, name, opts.redact ?? defaultRedact), redactMs, null);
    return { summary, pull_quote: quote };
  } catch (err) {
    console.error('[stories] summary/quote derivation failed:', err instanceof Error ? err.message : err);
    return nothing;
  }
}

/** A promise with its own limit: the fallback when it is late or fails. */
function within<T>(p: Promise<T>, ms: number, fallback: T, onLate?: () => void): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => {
      onLate?.();
      resolve(fallback);
    }, ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (err) => { clearTimeout(timer); console.error('[stories] summary/quote step failed:', err instanceof Error ? err.message : err); resolve(fallback); },
    );
  });
}
