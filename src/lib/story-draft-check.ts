/**
 * Post-check a composed story against the storyteller's own words. A draft
 * says only what the teller said, at whatever length that is: there is no
 * length floor, only a 300-word cap. Every number in the draft must appear in
 * what they typed (digits or number words), it must carry no dashes,
 * it must not add frequency words, it must keep Spanish family words in the
 * gender and number the storyteller used, and it must not introduce proper
 * nouns the storyteller never wrote. Returns human-readable problems for
 * one corrective retry (audit 2026-09-29: 12/12 drafts added content;
 * numbers were the one thing the model kept exact, so this guards the
 * boundary that matters most; 10-23 audit added the word-number, family-word,
 * and proper-noun checks).
 */
import { addedFrequencyWords } from './message-quality';
import { numbersIn } from './story-numbers';
import { absenceClaims, topicStems, isAskRestatement, addedHedges, addedPresentAge, askSentences, changedCountedNouns, isChatTalk, splitSentences, titleProblems, unsupportedSentences, ASK_SENTENCE_RE } from './story-faithful';
import { splitSentencesRaw } from './sentences';

export type DraftProblemCode = 'numbers' | 'too_long' | 'dashes' | 'frequency' | 'gender' | 'names' | 'copied' | 'omitted_numbers' | 'cadence' | 'added_status' | 'unsupported' | 'invented_ask' | 'added_hedge' | 'changed_count' | 'title_fact' | 'chat_talk';

export interface DraftProblem {
  code: DraftProblemCode;
  /** The offending items, comma separated. */
  detail: string;
  /** The line handed back to the model on the corrective retry. */
  message: string;
}

export interface DraftCheckOptions {
  /** Proper nouns that may appear even if the storyteller did not write them
   *  (the organization's name, the campaign headline). */
  allow?: string[];
  /** A first draft must carry every number the storyteller gave. Off for a revision. */
  requireNumbers?: boolean;
  /** The draft's title, checked for added facts as well as the body. */
  title?: string;
  /** Check employment status, household status and durations the teller never stated. On for a first draft, off for a revision. */
  addedStatus?: boolean;
  /** The campaign's own words (headline, prompt). They do not count as the teller's. */
  topic?: string[];
  /** The teller gave an ask. False: the draft has no "I want decision-makers..." sentence. Undefined: not checked (a revision). */
  gaveAsk?: boolean;
  /** The teller's messages one by one (the title check reads the words around a number). */
  tellerMsgs?: string[];
  /** The teller's ask, in their words: a sentence that restates it is never flagged for a plain link such as "so that". */
  askText?: string;
}

const sixGrams = (text: string): string[] => {
  const w = text.toLowerCase().replace(/[^\p{L}\p{N}$\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i + 6 <= w.length; i++) out.push(w.slice(i, i + 6).join(' '));
  return out;
};

/** Share (0 to 1) of the draft's 6-word sequences that appear verbatim in the
 *  storyteller's own words. A written story rewords; a pasted one does not. */
export function verbatimShare(draft: string, tellerText: string): number {
  const mine = sixGrams(draft);
  if (!mine.length) return 0;
  const theirs = new Set(sixGrams(tellerText));
  return mine.filter((g) => theirs.has(g)).length / mine.length;
}

export const MAX_VERBATIM_SHARE = 0.25;

export { numbersIn };

const tokens = (text: string): string[] => (text || '').toLowerCase().match(/[\p{L}]+/gu) ?? [];

// Spanish family words that carry gender and number. The storyteller's form
// is the only correct one: una hija stays una hija.
const ES_FAMILY_ROOTS = ['hij', 'niñ', 'niet', 'herman', 'abuel', 'espos', 'sobrin', 'prim', 'tí', 'cuñad', 'suegr', 'ahijad'];
const ES_FAMILY = ES_FAMILY_ROOTS.map((r) => ({ ms: `${r}o`, mp: `${r}os`, fs: `${r}a`, fp: `${r}as` }));

/** Spanish family words whose gender or number differs from what the
 *  storyteller wrote, or that the storyteller never wrote at all. */
export function familyWordMismatches(draft: string, source: string): string[] {
  const d = new Set(tokens(draft));
  const s = new Set(tokens(source));
  const out: string[] = [];
  for (const pair of ES_FAMILY) {
    const forms = [pair.ms, pair.mp, pair.fs, pair.fp];
    const said = forms.filter((f) => s.has(f));
    for (const f of forms) {
      if (!d.has(f) || said.includes(f)) continue;
      if (said.length === 0) {
        out.push(`${f} (the storyteller never used it)`);
        continue;
      }
      const masc = f === pair.ms || f === pair.mp;
      const saidMasc = said.some((x) => x === pair.ms || x === pair.mp);
      const saidFem = said.some((x) => x === pair.fs || x === pair.fp);
      if ((masc && !saidMasc) || (!masc && !saidFem)) {
        out.push(`${f} (the storyteller said ${said.join('/')}, gender changed)`);
      } else {
        out.push(`${f} (the storyteller said ${said.join('/')}, number changed)`);
      }
    }
  }
  return out;
}

const DEFAULT_ALLOW = ['nevada', 'head', 'start', 'wic', 'medicaid', 'medicare', 'united', 'states', 'estados', 'unidos', 'god', 'dios'];
// Words that are never names, even capitalized mid-sentence (after a colon,
// a line break the splitter missed, or a quote mark we did not recognize).
const FUNCTION_WORDS = new Set(
  'i my me we our us you your he she it they them his her their this that these those the a an and but or so if when what who how why where no not yes'.split(' ').concat(
    'yo mi mis me nosotros nuestro nuestra nuestros nuestras usted ustedes su sus él ella ellos ellas esto esta este estos estas el la los las un una y o pero si cuando que quien como donde no sí'.split(' '),
  ),
);
const WORD_RE = /[\p{L}][\p{L}'’-]*/gu;

/** Capitalized words in the draft that the storyteller never wrote, skipping
 *  sentence-initial words, words after an opening quote, "I", and an
 *  allowlist. A new capitalized word is usually a name or a place. */
export function newProperNouns(draft: string, source: string, allow: string[] = []): string[] {
  const said = new Set(tokens(source));
  const ok = new Set([...DEFAULT_ALLOW, ...allow.flatMap((a) => tokens(a))]);
  const found: string[] = [];
  const seen = new Set<string>();
  const sentences = splitSentencesRaw(draft || '', { loose: true, newlines: true });
  for (const sentence of sentences) {
    for (const m of sentence.matchAll(WORD_RE)) {
      const word = m[0];
      const before = sentence.slice(0, m.index).trimEnd();
      if (before === '' || /[“"‘'(:]$/.test(before)) continue; // sentence-initial or quoted
      if (!/^\p{Lu}/u.test(word)) continue;
      const bare = word.replace(/['’]s$/i, '');
      if (bare === 'I' || /^I['’]/.test(bare)) continue;
      const lower = bare.toLowerCase();
      if (!/\p{L}{2,}/u.test(lower)) continue;
      if (FUNCTION_WORDS.has(lower) || said.has(lower) || ok.has(lower) || seen.has(lower)) continue;
      // A word the storyteller wrote with a possessive or plural still counts as theirs.
      if ([...said].some((s) => s === `${lower}s` || `${s}s` === lower)) continue;
      seen.add(lower);
      found.push(bare);
    }
  }
  return found;
}

const PEOPLE_WORDS = ['daughter', 'daughters', 'son', 'sons', 'boy', 'girl', 'husband', 'wife', 'grandmother', 'grandfather', 'grandma', 'grandpa', 'mother', 'father', 'mom', 'dad', 'woman', 'man', 'hija', 'hijas', 'hijo', 'hijos', 'niña', 'niño', 'esposo', 'esposa'];

/** Words about who a person is that the draft uses but the storyteller never
 *  did: the guide or the writer must not decide a child is a daughter. */
export function addedPeopleWords(draft: string, tellerText: string): string[] {
  const has = (t: string, w: string) => new RegExp(`(^|[^\\p{L}])${w}([^\\p{L}]|$)`, 'iu').test(t);
  return PEOPLE_WORDS.filter((w) => has(draft, w) && !has(tellerText, w));
}

const CADENCE_RES: RegExp[] = [
  /\b(that'?s|that is|it'?s|it is|this is) not (the|about|a|an|what)\b/i,
  /\bthe (real )?question is\b/i,
  /\bexactly that\b/i,
  /\b(isn'?t|is not|aren'?t|are not) (really |just )?about\b/i,
  /\bnot (a|an|the|just|only)\b[^.!?]{0,50}\bbut\b/i,
  /\bwhat i want (decision-?makers?|lawmakers?|them|officials?)[^.!?]{0,40}\bis\b/i,
  /\bat least that way\b/i,
  // "That is the choice I am weighing", "That is the question", "That is what ..."
  /\bthat(?:'s| is) (?:the (?:trade-?off|choice|question|decision|problem|reality|math|point)|what)\b/i,
  /\bthat(?:'s| is) the [\p{L}-]+(?: [\p{L}-]+)? (?:i|we) (?:am|are|'m|have|had|face|must|keep|weigh)\b/iu,
  // "Here is the ...", "Here's what ..."
  /\bhere(?:'s| is) (?:the|what)\b/i,
  /\bhard to (argue|see) (with|the point)\b/i,
  /\bat the end of the day\b/i,
  // "This was never about insurance. It was about whether anyone is watching."
  /\b(was|is|were|are) never about\b|\bit (was|is) about whether\b/i,
  // A list of three in one voice: "I am tired, I am worried, and I am out of options."
  /\bI (?:am|was|feel|felt) [\p{L}-]+(?: [\p{L}-]+)?, I (?:am|was|feel|felt) [\p{L}-]+(?: [\p{L}-]+)?,? and I (?:am|was|feel|felt)\b/iu,
  // A colon reveal: "<short clause>: <list or restatement>". No colon belongs in a story.
  /[^\s:][^.!?:\n]{0,60}[\p{L}\p{N})"”']:\s+\S/u,
];

/** The phrases in a text that match a rhetorical shape, for the retry line. */
export function cadencePhrases(text: string): string[] {
  const out: string[] = [];
  for (const re of CADENCE_RES) {
    const m = text.match(re);
    if (m) out.push(m[0].replace(/\s+/g, ' ').trim().slice(0, 70));
  }
  return out;
}

/** The commonest rhetorical shapes: setup then reveal, colon reveals, "not X but Y". */
export function hasRhetoricalCadence(text: string): boolean {
  return CADENCE_RES.some((re) => re.test(text));
}

// Employment status, household status and durations a draft must not state
// unless the storyteller did. Each rule is tested on the draft and on the
// teller's words with the same pattern: the phrase is added only if it is in
// the draft and not in what they said.
const STATUS_RULES: { label: string; re: RegExp }[] = [
  { label: 'full time', re: /\bfull[- ]?time\b/i },
  { label: 'part time', re: /\bpart[- ]?time\b/i },
  { label: 'two jobs', re: /\b(two|2|three|multiple|second|extra) jobs?\b|\bsecond job\b/i },
  { label: 'single parent', re: /\bsingle[- ](mom|mother|dad|father|parent|income|earner|paycheck)\b|\bsingle\b(?=[^.!?]{0,12}\b(mom|mother|dad|father|parent)\b)/i },
  { label: 'alone', re: /(?<!\b(?:pay|income|salary|wages?|paycheck|earnings)\s)\balone\b|\bby myself\b|\bon my own\b/i },
  { label: 'every day', re: /\bevery ?day\b|\bdaily\b|\beach day\b/i },
  { label: 'each month', re: /\b(each|every|per|a) month\b|\bmonthly\b/i },
  { label: 'for years', re: /\bfor years\b|\bfor (a|several|many|a few|a couple of) years?\b|\b(a few|several|a couple of|many) years\b/i },
  { label: 'for months', re: /\bfor months\b|\bfor (a|several|many|a few|a couple of) months?\b|\b(a few|several|a couple of|many) months\b/i },
  { label: 'for weeks', re: /\bfor weeks\b|\bfor (several|many|a few|a couple of) weeks\b|\b(a few|several|a couple of|many) weeks\b/i },
  { label: 'present-tense work for a spouse', re: /\b(husband|wife|partner|spouse)\s+(also |still |currently )?(works|is working|has a job)\b|\b(husband|wife|partner|spouse) works too\b|\bwe both work\b|\bboth of us work\b/i },
];

/** Employment-status, household and duration phrases in the draft that the
 *  storyteller never wrote. Each entry is the phrase as the draft has it. */
export function addedStatusPhrases(draft: string, tellerText: string): string[] {
  const out: string[] = [];
  for (const rule of STATUS_RULES) {
    const m = (draft || '').match(rule.re);
    if (m && !rule.re.test(tellerText || '')) out.push(m[0].trim());
  }
  return out;
}

const TITLE_FUNCTION = new Set('a an the and or of to in on for with at by from is are was were be been that this his her their my our your over after within past about but as'.split(' '));

/** The model's own title with a misplaced number and its unit taken out ("My son died waiting nine weeks for a treatment
 *  bed" becomes "My son died waiting for a treatment bed"). Null when that would not leave a grammatical title. */
export function dropNumberFromTitle(title: string): string | null {
  const toks = title.trim().split(/\s+/);
  const idx = toks.findIndex((t) => numbersIn(t.replace(/[,.]$/, '')).size > 0);
  if (idx < 0) return null;
  const unit = /^(days?|weeks?|months?|years?|hours?|minutes?|miles?|times|dollars?|a[nñ]os|meses|semanas|d[ií]as|horas)\b/i.test(toks[idx + 1] ?? '') ? 1 : 0;
  let from = idx;
  // "for nine weeks" / "in 45 days": the little word before it goes too, unless a little word follows ("waiting for" stays one).
  const next = toks[idx + 1 + unit];
  if (from > 0 && /^(for|in|over|after|within|past|about)$/i.test(toks[from - 1]) && (!next || TITLE_FUNCTION.has(next.toLowerCase().replace(/[^\p{L}]/gu, '')) === false)) from -= 1;
  const out = [...toks.slice(0, from), ...toks.slice(idx + 1 + unit)];
  if (out.length < 4) return null;
  const word = (t: string) => t.toLowerCase().replace(/[^\p{L}]/gu, '');
  if (TITLE_FUNCTION.has(word(out[out.length - 1]))) return null;
  const PREP = /^(for|in|over|after|within|past|about|of|to|on|with|at|by|from|and|or|but)$/;
  for (let i = 1; i < out.length; i++) if (PREP.test(word(out[i])) && PREP.test(word(out[i - 1]))) return null;
  const joined = out.join(' ').replace(/\s+([,.])/g, '$1');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

/** The model's own title with an absence it added ("without warning", "nadie lo sabía") cut out, with the joining word before it.
 *  Null when that would not leave a grammatical title. */
export function dropAbsenceFromTitle(title: string, tellerText: string): string | null {
  let out = title.trim();
  const claims = absenceClaims(out, tellerText).filter((c) => !c.supported);
  if (!claims.length) return null;
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const c of claims) {
    out = out.replace(new RegExp(`(?:\\s*,\\s*|\\s+(?:and|y|but|pero|with|con)\\s+|\\s+)${esc(c.clause)}`, 'i'), '');
  }
  out = out.replace(/\s+([,.])/g, '$1').replace(/,\s*,/g, ',').replace(/^[,\s]+|[,\s]+$/g, '').replace(/\s{2,}/g, ' ');
  const toks = out.split(/\s+/).filter(Boolean);
  if (toks.length < 4) return null;
  const word = (t: string) => t.toLowerCase().replace(/[^\p{L}]/gu, '');
  if (TITLE_FUNCTION.has(word(toks[toks.length - 1]))) return null;
  const PREP = /^(for|in|over|after|within|past|about|of|to|on|with|at|by|from|and|or|but|y|con|de|en|por|para|que)$/;
  for (let i = 1; i < toks.length; i++) if (PREP.test(word(toks[i])) && PREP.test(word(toks[i - 1]))) return null;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/** The storyteller's own words as a plain title, for when the model's title carried a claim they did not make. It comes
 *  from their FIRST message that has a statement (never a later sentence about how things are now): its clauses
 *  (a long sentence is split at commas and "and"/"but"), the one that carries a number or the campaign topic first,
 *  80 characters at most. */
export function plainTitleFromTeller(tellerMsgs: string[], topic: string[] = []): string {
  const topicSet = topicStems(topic);
  const NUMBERISH = /\d|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\b/i;
  const tidy = (c: string) => c.trim().replace(/[.!?,;:\s]+$/, '');
  for (const m of tellerMsgs) {
    const sentences = splitSentencesRaw(m, { loose: true, newlines: true }).map(tidy).filter(Boolean);
    const clauses = sentences
      .flatMap((c) => (c.length <= 80 ? [c] : c.split(/,\s+|\s+(?:and|but|y|pero)\s+/i).map(tidy)))
      .filter((c) => c.split(/\s+/).length >= 3 && c.length <= 80);
    if (!clauses.length) continue;
    const score = (c: string) => (NUMBERISH.test(c) ? 1 : 0) + [...topicStems(c)].filter((x) => topicSet.has(x)).length * 2;
    // Within that one message, a clause that is not a bare "I ..." first.
    const notI = clauses.filter((c) => !/^(?:i|i'm|i've|i'd|we|we're|we've)\b/i.test(c));
    const pool = notI.length ? notI : clauses;
    const best = pool.reduce((acc, c) => (score(c) > score(acc) ? c : acc), pool[0]);
    return best.charAt(0).toUpperCase() + best.slice(1);
  }
  const first = (tellerMsgs[0] ?? '').trim().slice(0, 80).replace(/\s+\S*$/, '');
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : '';
}

/** Sentences of the draft that must go: an added status phrase, a banned
 *  shape, a sentence that adds something the teller never said, an ask they
 *  never gave, or chat with the guide. */
export function badSentences(body: string, tellerText: string, opts: { topic?: string[]; gaveAsk?: boolean; askText?: string } = {}): { sentence: string; reason: string }[] {
  const out: { sentence: string; reason: string }[] = [];
  const topic = topicStems(opts.topic ?? []);
  const seen = new Set<string>();
  const add = (sentence: string, reason: string) => {
    if (!seen.has(sentence)) {
      seen.add(sentence);
      out.push({ sentence, reason });
    }
  };
  for (const sent of splitSentences(body)) {
    const st = addedStatusPhrases(sent, tellerText);
    if (st.length) add(sent, `states "${st[0]}", which they did not`);
    if (hasRhetoricalCadence(sent)) add(sent, 'has a rhetorical shape');
    if (isChatTalk(sent, tellerText)) add(sent, 'is chat with the guide, not part of the story');
    if (opts.gaveAsk === false && ASK_SENTENCE_RE.test(sent)) add(sent, 'is an ask they never gave');
    const age = addedPresentAge(sent, tellerText);
    if (age.length) add(sent, `states "${age[0]}", which they did not say`);
  }
  for (const u of unsupportedSentences(body, tellerText, topic, opts.askText ?? '')) add(u.sentence, u.reason);
  return out;
}

/** After the corrective retry: remove each body sentence that still adds
 *  something (only when it loses no number the teller gave that the rest of
 *  the story lacks), put a changed count back in their noun, and replace a
 *  flagged title with a plain one built from the teller's own words. */
export function repairDraft(
  title: string,
  body: string,
  tellerMsgs: string[],
  opts: { topic?: string[]; gaveAsk?: boolean; askText?: string } = {},
): { title: string; body: string; removed: string[]; titleReplaced: boolean } {
  const tellerText = tellerMsgs.join('\n');
  // The teller's own ask is never removed by code: a sentence that restates it stays whatever else the checks said.
  const flagged = new Set(badSentences(body, tellerText, opts).map((b) => b.sentence).filter((x) => !(opts.gaveAsk && opts.askText && isAskRestatement(x, opts.askText))));
  const removed: string[] = [];
  const paragraphs = body.split(/\n{2,}/).map((para) => {
    const sentences = splitSentences(para);
    const kept: string[] = [];
    sentences.forEach((sent, i) => {
      if (!flagged.has(sent)) return void kept.push(sent);
      const rest = [...kept, ...sentences.slice(i + 1)].join(' ') + ' ' + body.replace(para, '');
      const restNums = numbersIn(rest);
      const loses = [...numbersIn(sent)].some((n) => !restNums.has(n) && numbersIn(tellerText).has(n));
      if (loses) kept.push(sent);
      else removed.push(sent);
    });
    return kept.join(' ');
  });
  let nextBody = paragraphs.filter((p) => p.trim()).join('\n\n');
  // "eight families" for "eight babies": put their noun back.
  for (const c of changedCountedNouns(nextBody, tellerText)) {
    nextBody = nextBody.replace(c.draft, c.draft.replace(/\S+$/, c.theirs));
  }
  // A hedge they did not use ("about $1,350"): take the hedge off.
  for (const h of addedHedges(nextBody, tellerText)) {
    nextBody = nextBody.replace(h, h.replace(/^(about|around|roughly|approximately|nearly|almost|over|more than|close to)\s+/i, ''));
  }
  let titleReplaced = false;
  let nextTitle = title;
  const titleBad = (t: string) =>
    addedStatusPhrases(t, tellerText).length > 0 ||
    hasRhetoricalCadence(t) ||
    addedPeopleWords(t, tellerText).length > 0 ||
    titleProblems(t, tellerMsgs, topicStems(opts.topic ?? [])).length > 0;
  if (title && titleBad(title)) {
    // A number moved from one event to another: take the number out of the model's own title when what is left is a
    // grammatical title that passes the same checks. Never swaps in other words.
    const tprobs = titleProblems(title, tellerMsgs, topicStems(opts.topic ?? []));
    const onlyNumber = tprobs.every((p) => /^the title (puts|states) "/.test(p));
    const dropped = onlyNumber && !addedStatusPhrases(title, tellerText).length && !hasRhetoricalCadence(title) ? dropNumberFromTitle(title) : null;
    if (dropped && !titleBad(dropped)) {
      return { title: dropped, body: nextBody, removed, titleReplaced: true };
    }
    // An absence the model added ("without warning"): the clause comes out when what is left is a grammatical title that passes.
    const onlyAbsence = tprobs.length > 0 && tprobs.every((p) => /^the title adds "/.test(p));
    const droppedAbsence = onlyAbsence && !addedStatusPhrases(title, tellerText).length && !hasRhetoricalCadence(title) ? dropAbsenceFromTitle(title, tellerText) : null;
    if (droppedAbsence && !titleBad(droppedAbsence)) {
      return { title: droppedAbsence, body: nextBody, removed, titleReplaced: true };
    }
    const plain = plainTitleFromTeller(tellerMsgs, opts.topic ?? []);
    if (plain) {
      nextTitle = plain;
      titleReplaced = true;
    }
  }
  return { title: nextTitle, body: nextBody, removed, titleReplaced };
}

export function draftProblemDetails(
  body: string,
  tellerText: string,
  maxWords: number | null,
  opts: DraftCheckOptions = {},
): DraftProblem[] {
  const problems: DraftProblem[] = [];
  const known = numbersIn(tellerText);
  const unknown = [...numbersIn(opts.title ? `${body}\n${opts.title}` : body)].filter((n) => n && !known.has(n));
  if (unknown.length) {
    const detail = unknown.slice(0, 5).join(', ');
    problems.push({ code: 'numbers', detail, message: `numbers the storyteller never wrote: ${detail}` });
  }
  const bodyNums = numbersIn(body);
  const omitted = [...known].filter((n) => n && !bodyNums.has(n));
  if (opts.requireNumbers && omitted.length) {
    const detail = omitted.slice(0, 5).join(', ');
    problems.push({ code: 'omitted_numbers', detail, message: `numbers the storyteller gave that the story leaves out: ${detail} (every number, amount, duration and count they stated goes in, with their own "about")` });
  }
  const cadence = cadencePhrases(body);
  if (cadence.length) {
    const detail = cadence.join(' | ');
    problems.push({ code: 'cadence', detail, message: `rhetorical shapes in your draft, which you must not use: ${cadence.map((c) => `"${c}"`).join(', ')} (no "That is the choice", "That is the question", "That is what", "Here is the", "The question is", "exactly that", no colon before a reveal or a list, no "not X but Y", no "What I want decision-makers to understand is"): write plain first-person sentences instead, one fact per sentence` });
  }
  if (opts.addedStatus !== false) {
    const inBody = addedStatusPhrases(body, tellerText);
    const inTitle = opts.title ? addedStatusPhrases(opts.title, tellerText) : [];
    const age = addedPresentAge(body, tellerText);
    if (inBody.length || inTitle.length || age.length) {
      const named = [...inTitle.map((p) => `"${p}" (in the title)`), ...inBody.map((p) => `"${p}"`), ...age.map((p) => `"${p}" (they gave their age only as something that happened at that age)`)];
      problems.push({ code: 'added_status', detail: [...inTitle, ...inBody, ...age].join(', '), message: `facts the storyteller never stated: ${named.join(', ')}. Remove them from the title and the story. Say nothing about whether they work full or part time, how many jobs, who lives with them, their age, or how long or how often something happens unless they said it, and keep a hypothetical a hypothetical ("just have my husband work" becomes "we would live on my husband's pay", never "my husband works")` });
    }
    // Sentences that add something (feelings, evaluations, motives, claims), named so the retry can remove them.
    const topic = topicStems(opts.topic ?? []);
    const unsupported = unsupportedSentences(body, tellerText, topic, opts.askText ?? '').filter((u) => !(opts.gaveAsk === false && ASK_SENTENCE_RE.test(u.sentence)));
    if (unsupported.length) {
      problems.push({
        code: 'unsupported',
        detail: unsupported.map((u) => u.sentence).join(' | '),
        message: `sentences that say something the storyteller did not say, which you must delete (do not reword them, and do not replace them with anything): ${unsupported.map((u) => `"${u.sentence}" (${u.reason})`).join('; ')}. Their facts stay; nothing is added. A draft this short is right`,
      });
    }
    if (opts.gaveAsk === false) {
      const asks = askSentences(body);
      if (asks.length) {
        problems.push({ code: 'invented_ask', detail: asks.join(' | '), message: `the storyteller gave no ask, so the story has no sentence that says what they want decision-makers, lawmakers or anyone to understand or do: delete ${asks.map((a) => `"${a}"`).join(', ')} and end on their last fact` });
      }
    }
    const hedges = addedHedges(body, tellerText);
    if (hedges.length) {
      problems.push({ code: 'added_hedge', detail: hedges.join(', '), message: `hedges the storyteller never used: ${hedges.map((h) => `"${h}"`).join(', ')} (write the number exactly as they gave it, with no "about" they did not say)` });
    }
    const counts = changedCountedNouns(body, tellerText);
    if (counts.length) {
      problems.push({ code: 'changed_count', detail: counts.map((c) => c.draft).join(', '), message: `a counted thing changed: ${counts.map((c) => `"${c.draft}" (they said "${c.theirs}")`).join(', ')}. Keep the noun they used for each count` });
    }
    const chat = splitSentences(body).filter((x) => isChatTalk(x, tellerText));
    if (chat.length) {
      problems.push({ code: 'chat_talk', detail: chat.join(' | '), message: `chat with the guide is not part of the story: delete ${chat.map((c) => `"${c}"`).join(', ')}` });
    }
    if (opts.title) {
      const tp = titleProblems(opts.title, opts.tellerMsgs ?? [tellerText], topic);
      if (tp.length) problems.push({ code: 'title_fact', detail: tp.join('; '), message: `the title adds or misplaces a fact: ${tp.join('; ')}. Make it a plain statement of what happened in their terms` });
    }
  }
  const words = body.split(/\s+/).filter(Boolean).length;
  if (maxWords && words > Math.round(maxWords * 1.15)) {
    problems.push({ code: 'too_long', detail: String(words), message: `too long (${words} words, limit ${maxWords}): cut the least important sentences whole; do not shorten any fact` });
  }
  if (/[—–]/.test(body)) problems.push({ code: 'dashes', detail: '', message: 'em or en dashes' });
  const freq = addedFrequencyWords(body, tellerText);
  if (freq.length) {
    const detail = freq.join(', ');
    problems.push({ code: 'frequency', detail, message: `frequency words the storyteller never used: ${detail} (say only how often they said it happens)` });
  }
  const family = familyWordMismatches(body, tellerText);
  if (family.length) {
    const detail = family.join(', ');
    problems.push({ code: 'gender', detail, message: `family words that do not match the storyteller: ${detail} (keep every person's gender and number exactly as given)` });
  }
  const share = verbatimShare(body, tellerText);
  if (words >= 80 && share > MAX_VERBATIM_SHARE) {
    const pct = String(Math.round(share * 100));
    problems.push({ code: 'copied', detail: pct, message: `${pct}% of it is the storyteller's own sentences copied; vary the wording only where doing so adds nothing new` });
  }
  const people = addedPeopleWords(opts.title ? `${body}\n${opts.title}` : body, tellerText);
  if (people.length && !family.length) {
    const detail = people.join(', ');
    problems.push({ code: 'gender', detail, message: `people words the storyteller never used: ${detail} (say "my child", "my partner" and so on until they said otherwise; never assume a gender or a relationship)` });
  }
  const names = newProperNouns(body, tellerText, opts.allow ?? []);
  if (names.length) {
    const detail = names.slice(0, 6).join(', ');
    problems.push({ code: 'names', detail, message: `names or places the storyteller never wrote: ${detail} (remove them or use the storyteller's own wording)` });
  }
  return problems;
}

/** Problems as plain lines for the model's corrective retry. */
export function draftProblems(body: string, tellerText: string, maxWords: number | null, opts: DraftCheckOptions = {}): string[] {
  return draftProblemDetails(body, tellerText, maxWords, opts).map((p) => p.message);
}

/** Notes for the storyteller when a problem survives the retry. Length and
 *  dash problems are the writer's business, not theirs, so they are skipped. */
export function tellerNotes(problems: DraftProblem[], language: 'en' | 'es'): string[] {
  const es = language === 'es';
  const lines: string[] = [];
  for (const p of problems) {
    switch (p.code) {
      case 'numbers':
        lines.push(es ? `Revise estos números; usted no los escribió en la entrevista: ${p.detail}.` : `Check these numbers; you did not write them in the interview: ${p.detail}.`);
        break;
      case 'frequency':
        lines.push(es ? `Revise estas palabras sobre la frecuencia; usted no las usó: ${p.detail}.` : `Check these words about how often; you did not use them: ${p.detail}.`);
        break;
      case 'gender':
        lines.push(es ? `Revise estas palabras de familia; no coinciden con lo que usted dijo: ${p.detail}.` : `Check these family words; they do not match what you said: ${p.detail}.`);
        break;
      case 'names':
        lines.push(es ? `Revise estos nombres o lugares; usted no los mencionó: ${p.detail}.` : `Check these names or places; you did not mention them: ${p.detail}.`);
        break;
      default:
        break;
    }
  }
  return lines;
}

/** The only length rule: 300 words at most. There is no floor and no ratio.
 *  A draft is as long as the facts allow: a teller who gave 40 words may get a
 *  45-word draft. Fullness comes from better questions, never from added
 *  sentences. */
export const DRAFT_MAX_WORDS = 300;
export function draftWordBudget(): number {
  return DRAFT_MAX_WORDS;
}
