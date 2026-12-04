/**
 * The /contact guide, as guide definitions for the shared engine
 * (src/lib/guide-engine, docs/guide-engine.md). Data, not logic: the pieces,
 * their order, the floors and ceilings, the fixed lines, the judge's rubric
 * and the templates the last-resort generator uses.
 *
 * Two definitions, chosen in code from the person's first message:
 *
 *   policy     a person writing to their officials about an issue.
 *       issue     specific enough to route (not "housing", not "the economy").
 *       ask       what they want their officials to do. Asked, volunteered or
 *                 declined before any hand-off; when the reply is not a request
 *                 it is asked once more in other words, then the letter asks the
 *                 official to look into the concern and proposes nothing.
 *       personal  their own reason or experience.
 *       detail    one concrete specific about what they named (only while the
 *                 floors are unmet; a hardship closes it).
 *
 *   casework   a person's own case with an agency (the permit delay, the VA
 *              claim, a passport). A caseworker needs, in this order and only
 *              what is missing: agency, when, tried, ask (the outcome wanted).
 *
 * Client-safe: no server imports.
 */
import {
  contentStems,
  hasFirstPersonSituation,
  hasRequest,
  hasSpecifics,
  messageLanguage,
  questionSlot,
  sentences,
  specificsIn,
  type GuideCtx,
  type GuideDef,
  type Lang,
  type PieceDef,
} from './guide-engine';
import { detectCasework, isPersonalCase, namesAgency } from './casework';
import { CRISIS_LINE, LAST_QUESTION, USEFUL_ANSWER } from './guide-wording';

/** Questions the guide may ask after the greeting. */
export const CONTACT_MAX_QUESTIONS = 4;
/** Under this many words, with nothing answered, never enough. */
export const CONTACT_FLOOR_WORDS = 12;

/** What the flow shows at hand-off is nothing (it moves straight to the next step); the engine still needs one plain line. */
export const CONTACT_HANDOFF: Record<Lang, string> = {
  en: 'I have what I need to write your letter. You can edit every word.',
  es: 'Tengo lo que necesito para escribir su carta. Puede editar cada palabra.',
};
/** The hand-off is a code-built JSON block (interview-handoff.ts); a transcript is read back by this. */
export const CONTACT_HANDOFF_PATTERN = /"ready"\s*:\s*true/;

// ------------------------------------------------------------------ detectors

const VAGUE = new Set(
  contentStems(
    'economy economic healthcare health care housing education immigration environment climate politics political government country world everything things stuff issue issues problem problems situation people society system ' +
      'worried worry worries worrying concerned concern concerns upset angry frustrated frustrating scared afraid bad wrong ridiculous terrible awful mad tired sick unfair crazy insane ' +
      'support supporting supports oppose opposing against favor vote pass want wants wanted need needs like write writing letter letters email message officials official representative representatives senator senators legislator legislators congress congressman congresswoman please help hello',
  ),
);

// ------------------------------------------------------------------ talk about the letter itself

const LEVEL = '(?:state|local|federal|city|county|town|us|u\\.s\\.|congressional|elected)';
/** A person or body a letter goes to. Never an issue and never a request. */
export const OFFICIAL_NOUN =
  '(?:officials?|senators?|representatives?|reps?|congress(?:man|woman|person|people|men|women)?|councilm[ae]n|councilwom[ae]n|council ?(?:members?|persons?)|council|assembly ?(?:man|woman|men|women|members?|persons?)|legislat(?:ors?|ure)|lawmakers?|mayor|governor|commissioners?|supervisors?|alderm[ae]n|delegates?|trustees?|funcionarios?|representantes?|senador(?:es)?|legislador(?:es)?|alcalde|gobernador|concejal(?:es)?|congresista)';
const LETTER_VERB =
  '(?:write|writing|email|e-?mail|emailing|contact|contacting|call|calling|message|messaging|text|reach out to|reach|get in touch with|talk to|talking to|speak to|speak with|send (?:a |an )?(?:letter|email|message|note)s? to|escribir(?:les|le)?|contactar(?:los|las|les|le)?|llamar(?:los|las|les|le)?)';
const LETTER_LEAD =
  "(?:(?:\\b(?:i|we)(?:'d| would)? (?:really |just |also )?(?:want|like|need|wish|hope)(?:ed)? to\\s+|\\b(?:can|could|will|would) you (?:please )?help (?:me|us)(?: to)?\\s+|\\bhelp (?:me|us)(?: to)?\\s+|\\bhow (?:do|can) (?:i|we)\\s+|\\b(?:i'?m|i am|we'?re) (?:trying|looking|hoping|here) to\\s+|\\bplease\\s+|\\blet'?s\\s+|\\b(?:quiero|necesito|queremos|me gustar[ií]a)\\s+)){0,3}";
const LETTER_TALK_SRC = `${LETTER_LEAD}${LETTER_VERB}\\s+(?:(?:a |an |the )?(?:letter|email|e-mail|message|note)\\s+)?(?:to\\s+|for\\s+|a\\s+|con\\s+)?(?:(?:my|our|the|all (?:of )?my|your|mi|mis|nuestr[oa]s?|a|an|el|la|los|las)\\s+)?(?:${LEVEL}\\s+)*${OFFICIAL_NOUN}(?:\\s+(?:and|or|y|o)\\s+(?:(?:my|our|the|mi|mis)\\s+)?(?:${LEVEL}\\s+)*${OFFICIAL_NOUN})*`;
/** "I want to write to my senator", "can you help me email my congressman": chat about the letter, never the issue and never a request. */
const LETTER_TALK = new RegExp(LETTER_TALK_SRC, 'gi');

/** Their words with the talk about writing to someone taken out: "help me email my congressman about the border" is "about the border". */
export function stripLetterTalk(text: string): string {
  return text
    .replace(LETTER_TALK, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/^[\s,;:]+/, '')
    .replace(/(?:^|(?<=[.!?]\s))(?:and|y|so|but)\s+(?=[a-z])/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}
/** The sentence talks about writing to someone. */
export const hasLetterTalk = (s: string): boolean => new RegExp(LETTER_TALK_SRC, 'i').test(s);

/** The person's words name an issue specific enough to route: two content words that are not a broad topic or a feeling. */
export const issueNamed = (text: string): boolean => contentStems(stripLetterTalk(text)).filter((s) => !VAGUE.has(s)).length >= 2;

/** Chat about the letter itself, never a request to officials ("please help me write to them"). */
const META_ONLY = /\b(help (me|us) (to )?(write|draft|compose)|(just )?(write|draft) (it|this|that|them)\b|please (write|draft)|write (it|this) for me|ay[uú]d(e|eme) a (escribir|redactar))/i;
/** "Write a letter supporting the insulin bill": the stance is the ask. */
const LETTER_STANCE = /\b(write|draft|compose)\b.{0,25}\b(letter|message|email)\b.{0,40}\b(support(ing)?|oppos(e|ing)|against|in favou?r of|in support of)\b/i;
const ACTION_START = /^\W*(?:to\s+|please\s+)?(?:cap|pass|stop|fund|fix|lower|raise|ban|end|make|give|provide|require|protect|expand|reduce|increase|cut|repeal|vote|support|oppose|build|invest|limit|regulate|eliminate|restore|keep|bring|reform|change|help|look into|investigate|get|decide|approve|speed|expedite|process|review|reissue|refund|pay|resolve|do something)\b/i;
const OUTCOME = /\b(look into|do something|help (me|us)|ayud\w+|resuelv\w+)\b/i;

/** The sentences of their words that ask officials for something. */
/** "the safe standard we need as law here": a relative clause naming a thing they need, not a request to anyone. */
const RELATIVE_NEED = /\b(?:the|a|an|that|this|any|every|all|what|whatever|something|anything|everything|nothing)\s+(?:[\w'’-]+\s+){0,3}?(?:we|i)\s+(?:really\s+)?(?:need|want|wish|hope)\b(?!\s+(?:to|them|you|my|our|the|officials?)\b)/i;

export function requestSentences(text: string): string[] {
  return sentences(text).filter((s) => LETTER_STANCE.test(s) || (!META_ONLY.test(s) && hasRequest(stripLetterTalk(s)) && !RELATIVE_NEED.test(s)));
}

/** A reply to the ask question counts as an ask when it holds a request, an action to take, or a plain request for help. */
export const givesAsk = (reply: string): boolean => {
  const body = stripLetterTalk(reply);
  return (!META_ONLY.test(reply) && (requestSentences(reply).length > 0 || ACTION_START.test(body) || OUTCOME.test(body))) || requestSentences(reply).length > 0;
};

const OFFICIALS_POSSESSIVE = new RegExp(`\\b(my|our|mi|nuestr[oa]s?)\\s+(?:${LEVEL}\\s+)*${OFFICIAL_NOUN}\\b`, 'gi');

/** "I don't know", "not sure": a reply, never a fact about their life. */
export const NON_ANSWER = /^\W*(?:i\s+(?:do\s*n'?o?t|dunno|don.t)\s+(?:really\s+)?know|i'?m\s+not\s+(?:really\s+)?sure|not\s+(?:really\s+)?sure|no\s+idea|idk|i\s+guess|maybe|no\s+s[eé]|no\s+estoy\s+segur[oa]|ni\s+idea|tal\s+vez)\W*$/i;

/** A hedge that opens a sentence ("I'm not really sure about an amount, honestly"): chat, not a fact about their life. */
const HEDGE_OPEN = /^\W*(?:i\s+(?:do\s*n'?o?t|dunno)\s+(?:really\s+)?know|i'?m\s+not\s+(?:really\s+)?sure|not\s+(?:really\s+)?sure|no\s+s[eé]|no\s+estoy\s+segur[oa])\b/i;
export const isHedge = (sentence: string): boolean => NON_ANSWER.test(sentence) || (HEDGE_OPEN.test(sentence) && sentence.split(/\s+/).length <= 12);

/** A feeling about the issue is not a fact about their own life: "I am worried about school funding". */
const FEELING = /\b(?:i\s+am|i'm|we\s+are|we're|estoy|estamos)\s+(?:really\s+|very\s+|so\s+|also\s+|muy\s+)?(?:worried|concerned|upset|angry|frustrated|afraid|scared|tired|sick|mad|outraged|preocupad[oa]s?|molest[oa]s?|enojad[oa]s?)\s+(?:about|with|by|of|over|por|con)\b/gi;

/** They state something about their own life (not just a wish to officials): "my rent", "I work two jobs". */
export function personalIn(text: string): boolean {
  return sentences(stripLetterTalk(text).replace(OFFICIALS_POSSESSIVE, 'the officials').replace(FEELING, 'about')).some((s) => (!hasRequest(s) || hasSpecifics(s)) && !META_ONLY.test(s) && !isHedge(s) && hasFirstPersonSituation(s));
}

const LOCAL_AGENCY = /\b(permit|building (department|dept)|planning (department|commission|office)|code enforcement|zoning (board|office|department)|business licen[sc]e|city (hall|of [A-Z][a-z]+)|county (clerk|assessor|office|recorder)|health department|public works|water (department|district)|permiso|ayuntamiento)\b/i;

/** An agency or office named: federal, state or local. */
export const agencyNamed = (text: string): boolean => namesAgency(text) || LOCAL_AGENCY.test(text);

/** A person's own case with an agency. The existing detector covers federal and state agencies; a city or county office is added here, so routing is untouched. */
export function caseworkIn(text: string): { casework: boolean; level: 'federal' | 'state' | 'local' | null } {
  const d = detectCasework(text);
  if (d.isCasework) return { casework: true, level: d.level };
  if (isPersonalCase(text) && LOCAL_AGENCY.test(text)) return { casework: true, level: 'local' };
  return { casework: false, level: null };
}

/** Somebody they asked has not answered: they contacted the office, whether or not they say so ("nobody at the building department will call me back"). */
const NO_CALLBACK = /\b(?:call|calls|called|return|returns|answer|answers|respond|responds|reply|replies|write|writes|email|emails|get back to)\s+(?:me|us|my (?:calls?|e-?mails?|messages?))?\s*back\b|\b(?:return|returns|returned|answer|answers|answered|respond|responds|responded to|reply|replies)\s+(?:to\s+)?(?:my|our)\s+(?:calls?|e-?mails?|messages?|letters?)\b|\b(?:won'?t|will not|doesn'?t|does not|don'?t|do not|didn'?t|did not|never|can'?t|cannot)\s+(?:ever\s+)?(?:call|answer|respond|reply|return)\b|\b(?:no ?one|nobody)\s+(?:will\s+|has\s+|ever\s+)*(?:call|called|answer|answered|return|returned|respond|responded|reply|replied|get back)/i;
const TRIED =
  /\b(called|calling|emailed|e-mailed|wrote|written|contacted|visited|went to|spoke|talked|told me|told us|they said|was told|were told|haven'?t heard|no response|never (heard|called|answered|responded)|appealed|reapplied|resubmitted|follow(ed)? up|llam[eé]|escrib[ií]|me dijeron|sin respuesta)\b/i;
const WHEN = (t: string): boolean => {
  const s = specificsIn(t);
  return s.durations.length > 0 || s.dates.length > 0 || /\b(since|desde)\b/i.test(t);
};

const CASE_WORDS_EN = ['claim', 'case', 'application', 'permit', 'appeal', 'refund', 'passport', 'visa', 'paperwork', 'renewal', 'benefits', 'check', 'license', 'licence', 'loan', 'pension', 'payment'];
const CASE_WORDS_ES = ['reclamo', 'reclamación', 'reclamacion', 'solicitud', 'caso', 'permiso', 'apelación', 'apelacion', 'reembolso', 'trámite', 'tramite', 'beneficios', 'pasaporte', 'visa'];

/** How a casework question names the case: "your claim", "su permiso". Null when no case word is in their words. */
export function caseSubject(text: string): string | null {
  const t = text.toLowerCase();
  const en = CASE_WORDS_EN.find((w) => new RegExp(`\\b${w}s?\\b`).test(t));
  if (en) return `your ${en === 'benefits' ? 'benefits' : en}`;
  const es = CASE_WORDS_ES.find((w) => new RegExp(`(^|[^\\p{L}])${w}(?![\\p{L}])`, 'u').test(t));
  return es ? `su ${es}` : null;
}

const SPANISH_DETERMINERS = new Set(['la', 'el', 'los', 'las', 'un', 'una', 'mi', 'mis', 'su', 'sus', 'nuestro', 'nuestra']);
const DETERMINERS = new Set(['the', 'a', 'an', 'my', 'our', 'la', 'el', 'los', 'las', 'un', 'una', 'mi', 'mis', 'su', 'sus', 'nuestro', 'nuestra']);

/** A finite verb or an adverb ends a noun phrase: "my rent went up" is "my rent", "groceries mostly" is "groceries". */
const FINITE_VERBS = new Set('went goes rose keeps got gets jumped doubled increased seems makes took takes paid pays became becomes raised raises lost loses closed closes denied denies refuses refused needs started starts charged charges voted votes hurt hurts hurting shut shuts again twice thrice once recently lately already anymore downtown nearby locally off back away down out'.split(' '));
const ACTION_VERBS = new Set('cap pass stop fund fix lower raise ban end make give provide require protect expand reduce increase cut repeal build invest limit regulate eliminate restore keep bring reform change look investigate decide approve speed expedite process review reissue refund pay resolve'.split(' '));
/** Broad words that still name what a person is writing about once they are the only noun ("the economy"). */
const GROUND = new Set(['economy', 'healthcare', 'housing', 'education', 'immigration', 'environment', 'government', 'taxes', 'crime', 'border', 'borders']);
/** The last word of a phrase that names who decides, not what the letter is about. */
const BODY_HEAD = new Set('board council district department dept agency office city county state government legislature congress committee commission administration authority senate house mayor governor bureau division court police sheriff company landlord university'.split(' '));
const isBody = (phrase: string): boolean => BODY_HEAD.has((phrase.toLowerCase().split(/\s+/).pop() ?? '').replace(/[^\p{L}]/gu, ''));

const TIME_NOUN = /^(?:weeks?|months?|years?|days?|hours?|minutes?|times?|semanas?|meses|a[nñ]os?|d[ií]as?)$/i;
const tokensOf = (text: string): string[] => text.replace(/[.,;:!?¿¡"“”()]/g, ' ').split(/\s+/).filter(Boolean);
/** Broad topic words that may sit inside a noun phrase ("the mental health crisis team") though they cannot be one alone. */
const INNER_OK = new Set(contentStems('health care healthcare economy economic education housing government political system'));
const isContentWord = (w: string, inRun = false): boolean => contentStems(w).length > 0 && !ACTION_VERBS.has(w.toLowerCase()) && !FINITE_VERBS.has(w.toLowerCase()) && !(/^[a-z]{4,}ly$/i.test(w) && !/^(family|supply|assembly|reply|apply)$/i.test(w)) && !(VAGUE.has(contentStems(w)[0]) && !GROUND.has(w.toLowerCase()) && !(inRun && INNER_OK.has(contentStems(w)[0])));

/** Every run of their content words in the text, each with the determiner before it, in order. */
function phrasesOf(text: string, maxEn = 4): string[] {
  const toks = tokensOf(text);
  const out: string[] = [];
  for (let i = 0; i < toks.length; ) {
    // A determiner is the lead of the phrase, never its first word ("Los alquileres están" is "los alquileres", not "los alquileres están").
    if (!(isContentWord(toks[i]) && !/^(?:i|we|yo)$/i.test(toks[i]) && !DETERMINERS.has(toks[i].toLowerCase()))) { i++; continue; }
    const before = toks[i - 1];
    const lead = before && DETERMINERS.has(before.toLowerCase()) ? [before.toLowerCase()] : [];
    // A Spanish noun phrase is a determiner and one noun ("los alquileres"); the next word is as likely a verb ("están").
    const maxRun = lead.length && SPANISH_DETERMINERS.has(lead[0]) ? 1 : maxEn;
    const run = [toks[i]];
    for (let j = i + 1; j < toks.length && run.length < maxRun && isContentWord(toks[j], true); j++) run.push(toks[j]);
    let end = i + run.length;
    // "the price of gas", "funding for the mental health crisis team", "mi reembolso de impuestos": one more run after of, for or de.
    if (/^(?:of|for|de|del)$/i.test(toks[end] ?? '')) {
      let k = end + 1;
      const timeLike = /^(?:a|an)$/i.test(toks[k] ?? '');
      if (DETERMINERS.has((toks[k] ?? '').toLowerCase())) k++;
      const more: string[] = [];
      const maxMore = lead.length && SPANISH_DETERMINERS.has(lead[0]) ? 1 : 4;
      for (; !timeLike && k < toks.length && more.length < maxMore && isContentWord(toks[k], more.length > 0) && !TIME_NOUN.test(toks[k]) && !/^(?:i|we|yo)$/i.test(toks[k]); k++) more.push(toks[k]);
      if (more.length) { run.push(toks[end], ...(DETERMINERS.has((toks[end + 1] ?? '').toLowerCase()) ? [toks[end + 1]] : []), ...more); end = k; }
    }
    const phrase = [...lead, ...run].join(' ');
    if (!/\d/.test(phrase)) out.push(phrase);
    i = Math.max(end, i + 1);
  }
  // A Spanish noun phrase opens with a determiner or a possessive ("mi reembolso"); a bare word is as likely a verb ("Hice").
  if (messageLanguage(text) === 'es') {
    const lead = out.filter((p) => SPANISH_DETERMINERS.has(p.split(' ')[0].toLowerCase()));
    if (lead.length) return lead;
  }
  return out;
}

/**
 * A short noun phrase from their own words to name the subject in a question:
 * "the economy", "rent", "school funding", "VA disability claim". The first run of
 * up to four content words (a determiner before it is kept), skipping broad topic
 * words and feelings, and preferring a thing over the body that decides it ("the
 * bus route", not "the school board"). Null when they said nothing nameable.
 */
export function issuePhrase(text: string): string | null {
  for (const s of sentences(stripLetterTalk(text))) {
    const ps = phrasesOf(s);
    if (ps.length) return ps.find((p) => !isBody(p)) ?? ps[0];
  }
  return null;
}

/** A bill, act or ballot measure by name: "the Child Care for Working Families Act", "AB 123". */
const MEASURE = /\b((?:the\s+)?(?:[A-Z][\w'’-]*\s+(?:(?:for|of|and|to|the|on|in|a)\s+)*){1,8}(?:Act|Bill|Law|Amendment|Proposition|Initiative|Measure|Resolution)(?:\s+of\s+\d{4})?)\b|\b((?:AB|SB|HB|HR|H\.R\.|SJR|AJR|SCR|ACR|S\.)\s?\d+)\b|\b((?:Question|Prop(?:osition)?|Measure)\s+[A-Z0-9]+)\b/;
const LEAD_WORDS = new Set([...ACTION_VERBS, ...'support supports supporting oppose please help want need vote yes no i we'.split(' ')]);
export function namedMeasure(text: string): string | null {
  const m = MEASURE.exec(text);
  if (!m) return null;
  const toks = (m[1] ?? m[2] ?? m[3]).split(/\s+/);
  while (toks.length > 1 && LEAD_WORDS.has(toks[0].toLowerCase())) toks.shift();
  return toks.join(' ');
}

/** Verbs and prepositions whose object is what a complaint or a request is about. */
const OBJECT_AFTER = /\b(?:cut|cuts|cutting|rais(?:e|ed|es|ing)|charg(?:e|es|ed|ing)|clos(?:e|ed|es|ing)|den(?:y|ies|ied|ying)|delay(?:s|ed|ing)?|end(?:s|ed|ing)?|eliminat\w+|increas\w+|stop(?:s|ped)?|remov\w+|ban(?:s|ned)?|reject\w*|refus\w+|shut(?:s|ting)?(?: down| off)?|lost|loses|losing|misplac\w+|restor\w+|bring(?:ing)? back|keep(?:ing)?|sav(?:e|ing)|build(?:ing)?|expand(?:ing)?|protect(?:ing)?|requir\w+|limit(?:ing)?|slash\w*|hik(?:e|ed|es|ing)|reduc\w+|impos\w+|approv(?:e|ed|es|ing)|wait(?:ing|ed)? (?:for|on)|about|over|regarding|concerning|against|oppos(?:e|ed|ing)|support(?:ing)?|fund(?:ing)?|pass(?:ing)?|repeal\w*|fix(?:ing)?|lower(?:ed|ing)?|cap(?:ping)?|stopp(?:ing)?|(?:has|have|had) no|lack(?:s|ing)?|needs?|wants?|there is no|recib(?:ido|ir|e)|pagar|aprobar|recort\w+|cerr(?:ar|ado|aron)|aument\w+|negar|neg[oó]|eliminar|arreglar|sobre|acerca de)\s+/gi;
const THE_FOR: Record<string, string> = { a: 'the', an: 'the', their: 'the', his: 'the', her: 'the' };

/** The object of what they complain about or ask for ("cut the bus route", "charging a $250 inspection fee"): the thing, not who decides. */
export function objectOf(text: string): string | null {
  for (const s of sentences(stripLetterTalk(text))) {
    for (const m of s.matchAll(OBJECT_AFTER)) {
      const rest = s.slice((m.index ?? 0) + m[0].length);
      const head = tokensOf(rest).slice(0, 7).join(' ');
      const phrase = phrasesOf(head)[0];
      if (!phrase || isBody(phrase) || head.indexOf(phrase.split(' ').pop() as string) < 0) continue;
      // The phrase must start within the first few words (a determiner, an amount): "cut the bus route", not "cut ... the library".
      const before = head.slice(0, Math.max(0, head.indexOf(phrase.split(' ').filter((w) => !DETERMINERS.has(w.toLowerCase()))[0]))).trim().split(/\s+/).filter(Boolean);
      if (before.length > 2) continue;
      const [first, ...restWords] = phrase.split(' ');
      if (THE_FOR[first.toLowerCase()]) return `${THE_FOR[first.toLowerCase()]} ${restWords.join(' ')}`;
      // An amount in between ("a $250 inspection fee") leaves the article behind: the phrase reads "the inspection fee".
      if (!DETERMINERS.has(first.toLowerCase()) && head.toLowerCase().split(/\s+/).slice(0, 2).some((w) => /^(?:a|an|the)$/.test(w))) return `the ${phrase}`;
      return phrase;
    }
  }
  return null;
}

/** What a letter is about: a named bill, the object of the complaint or request, else the first thing named (never a body when a thing is named). */
/** Everyday topic nouns that are capitalised only because they start a sentence ("Rent is too high"); a name such as "Medicaid" keeps its capital. */
const COMMON_TOPIC = new Set('rent rents prices groceries gas wages insurance tuition healthcare parking schools roads crime taxes childcare daycare utilities bills fees buses transit potholes sidewalks housing education immigration economy electricity water food jobs'.split(' '));
export function issueLabel(text: string): string | null {
  const label = issueLabelRaw(text);
  // "Rent is too high" is about "rent": a capital that only starts the sentence is not part of the name.
  const first = label?.split(' ')[0] ?? '';
  if (label && COMMON_TOPIC.has(first.toLowerCase()) && /^[A-Z][a-z]+$/.test(first)) return label.charAt(0).toLowerCase() + label.slice(1);
  return label;
}
function issueLabelRaw(text: string): string | null {
  const measure = namedMeasure(text);
  // A bare bill number says little ("AB 345"): put what it is beside it when they said so.
  if (measure && /^[A-Z.]{1,5}\s?\d+$/.test(measure)) {
    const what = objectOf(text);
    return what && !what.includes(measure) ? `${what} (${measure})` : measure;
  }
  return measure ?? objectOf(text) ?? issuePhrase(text);
}

/** A label that names nothing in particular ("costs", "things"). */
export const GENERIC_LABEL = /^(the |these |those |all |todo |todos |las |los |la |el )?(costs?|prices?|things?|everything|stuff|it|this|that|money|costos?|precios?|cosas?|todo|dinero)$/i;
/** A finite verb, a pronoun or a first-person word: a clause, not a noun phrase. */
const CLAUSE_WORD = /\b(?:i|we|i'm|we're|am|is|are|was|were|be|been|has|have|had|do|does|did|will|would|can|can't|cannot|won't|don't|doesn't|just|too|went|goes|costs|keeps|got|gets|voted|nobody|everything|furious|ridiculous)\b|\b(?:yo|estoy|est[aá]n?|es|son|tengo|puedo)\b/i;
/** The label is a noun phrase a sentence can use ("I am writing about ..."). */
export const isNounPhrase = (label: string): boolean => !!label && label.split(/\s+/).length <= 7 && !CLAUSE_WORD.test(label) && !GENERIC_LABEL.test(label.trim());

const CASE_WORD_RE = new RegExp(`^(?:${[...CASE_WORDS_EN, ...CASE_WORDS_ES].join('|')})s?$`, 'i');
/** The case in a person's own words as a short phrase: "my sign permit", "my VA disability claim". Null when no case word is there. */
export function caseIssue(text: string): string | null {
  const toks = tokensOf(stripLetterTalk(text));
  const isCase = (t: string | undefined): boolean => !!t && CASE_WORD_RE.test(t);
  const modifier = (t: string): boolean => /^[A-Z]{2,5}$/.test(t) || isContentWord(t) && !/(?:ing|ed)$/i.test(t) && !isCase(t);
  for (let i = 0; i < toks.length; i++) {
    if (!isCase(toks[i]) || isCase(toks[i + 1])) continue;
    let j = i;
    while (j > 0 && (isCase(toks[j - 1]) || (modifier(toks[j - 1]) && i - j < 3))) j--;
    const es = SPANISH_DETERMINERS.has((toks[j - 1] ?? '').toLowerCase()) || /^(?:solicitud|reclamo|reclamaci[oó]n|permiso|apelaci[oó]n|reembolso|tr[aá]mite|pasaporte|beneficios|caso)$/i.test(toks[i]);
    const words = toks.slice(j, i + 1).join(' ');
    return `${es ? 'mi' : 'my'} ${words}`;
  }
  return null;
}

/** Two issues in one first sentence ("school funding and the price of gas"): the parts, or null. */
export function splitIssues(text: string): { first: string; second: string } | null {
  const first = sentences(text)[0] ?? '';
  if (!first || first.split(/\s+/).length > 28) return null;
  const m = first.replace(/[.!?]+$/, '').match(/^(.{3,80}?)\s+(?:and also|as well as|and|plus|also)\s+(.{3,80})$/i);
  if (!m) return null;
  const clean = (p: string): string => p.replace(/^(?:i|we)(?: am| are|'m|'re)?\s+(?:really |also |very )?(?:worried|concerned|upset|angry|frustrated|thinking|writing|talking)\s+(?:about|with|on)\s+/i, '').replace(/^(?:i|we)\s+(?:want|would like|need)\s+to\s+(?:talk|write|speak)\s+about\s+/i, '').replace(/^(?:also|about)\s+/i, '').trim();
  const a = clean(m[1]);
  const b = clean(m[2]);
  // Two issues are two noun phrases; "I own six rental houses and the city just started charging a fee" is one clause and one story.
  const phrase = (x: string): boolean => contentStems(x).length >= 1 && x.split(/\s+/).length <= 9 && !CLAUSE_WORD.test(x);
  return phrase(a) && phrase(b) ? { first: a, second: b } : null;
}

export const strip = (s: string): string => s.replace(/[.!?]+$/, '').trim();

/** The object of a letter-stance request: "write a letter supporting the insulin bill" has "the insulin bill". */
export function stanceObject(sentence: string): string | null {
  const m = sentence.match(/\b(?:write|draft|compose)\b.{0,25}\b(?:letter|message|email)\b[^a-z]{0,3}(?:to [^,]{1,30}?\s)?(?:support(?:ing)?|in support of|in favou?r of|oppos(?:e|ing)|against)\s+(.+)$/i);
  return m ? strip(m[1]) : null;
}

/** Who is asked to act in "I want <them> to ...": a body, a person, "somebody on the city council", "Senator Rosen". */
const TITLE = '(?:senator|sen\\.|rep\\.|representative|congress(?:man|woman)|mayor|governor|councilm[ae]n|councilwom[ae]n|council ?member|assembly ?(?:man|woman|member)|commissioner|supervisor)';
const ACTOR =
  `(?:(?:(?:my|our|the|all|your|all of the)\\s+)?(?:(?:state|local|federal|city|county|elected)\\s+)*${OFFICIAL_NOUN}|them|you|(?:somebody|someone|anybody|anyone)(?:\\s+(?:on|at|in|from|with)\\s+(?:the\\s+|my\\s+|our\\s+)?[a-z ]{1,30}?)?|${TITLE}\\s+[a-z][\\w'’.-]*(?:\\s+[a-z][\\w'’.-]*)??|(?:the\\s+)?(?:city|county|state|school board|school district|board|government|legislature|department|agency)(?:\\s+of\\s+[a-z]+)?)`;
const WANT_LEAD = new RegExp(`^(?:please\\s+)?(?:i|we)\\s+(?:really\\s+|also\\s+)?(?:want|would like|need|wish|hope|ask|urge)\\s+(?:${ACTOR}\\s+)?to\\s+`, 'iu');

/** "I want the VA to give me a decision", "I want the Department of Motor Vehicles to refund it": a named body or person (capitalised words) asked to act. Case-sensitive on purpose. */
const WANT_LEAD_NAMED = /^(?:please\s+)?(?:I|We|i|we)\s+(?:really\s+|also\s+)?(?:want|would like|need|wish|hope|ask|urge)\s+(?:the\s+)?(?:[A-Z]{2,6}|[A-Z][\w'’.-]*(?:\s+(?:of|for|and)\s+[A-Z][\w'’.-]*|\s+[A-Z][\w'’.-]*){0,4})\s+to\s+/;

/** What a request sentence asks for, in their words: "I want my officials to cap rent increases" becomes "cap rent increases". */
export function askFrom(sentence: string): string {
  const s = stripLetterTalk(sentence).replace(/^to\s+/i, '').trim() || sentence.trim();
  const stance = s.match(/\b(?:write|draft|compose)\b.{0,25}\b(?:letter|message|email)\b[^a-z]{0,3}(?:to [^,]{1,30}?\s)?(support(?:ing)?|in support of|in favou?r of|oppos(?:e|ing)|against)\s+(.+)$/i);
  if (stance) return strip(`${/^(support|in support|in favou?r)/i.test(stance[1]) ? 'support' : 'oppose'} ${stance[2]}`);
  const bare = s.replace(/^(?:i\s+do\s*n'?o?t\s+know|i\s+dunno|not\s+sure|idk|no\s+s[eé])\W+(?=\S)/i, '');
  const lead = bare.replace(WANT_LEAD, '').replace(WANT_LEAD_NAMED, '').replace(/^(?:actually|really|just|also|finally)\s+(?=[a-z])/i, '');
  const es = lead.replace(/^(?:yo\s+)?(?:quiero|queremos|necesito|necesitamos|pido|pedimos)\s+que\s+/i, '');
  return strip(lead === bare ? bare.replace(/^please\s+/i, '').replace(/^(?:yo\s+)?(?:quiero|queremos|necesito|necesitamos|pido|pedimos)\s+que\s+/i, '') : es);
}

/** Where a sentence turns to what they want: "The rent is too high and I want them to cap it" has the issue before it and the ask from it. */
const REQUEST_CLAUSE = /(?:\b(?:i|we)\s+(?:really\s+|also\s+)?(?:want|need|would like|wish|hope|ask|urge)\b|\b(?:quiero|queremos|necesito|necesitamos|pido|pedimos)\b|\bplease\b)/i;

/** A request sentence split into the statement before the request and the request itself. */
export function splitRequest(sentence: string): { before: string; request: string } {
  const m = REQUEST_CLAUSE.exec(sentence);
  if (!m || m.index === 0) return { before: '', request: sentence };
  const before = sentence.slice(0, m.index).replace(/[,;\s]*(?:and also|and|but|also|y|pero)?[,;\s]*$/i, '').trim();
  return { before, request: sentence.slice(m.index) };
}

// ------------------------------------------------------------------ the fixed lines

/** What the server says when nothing but declines or "just write it" has come in. */
export const SAY_LINES = {
  en: {
    topic_question: 'What do you want to write to your officials about?',
    few_words: 'A few words about the topic is all I need.',
    final: 'When you are ready, type what you would like to write about.',
  },
  es: {
    topic_question: '¿Sobre qué quiere escribirles a sus funcionarios?',
    few_words: 'Con unas pocas palabras sobre el tema basta.',
    final: 'Cuando quiera, escriba sobre qué le gustaría escribir.',
  },
} as const;

type Turn = { role: string; content: string };

/** How many times each fixed line has already been sent. */
export function saySent(messages: ReadonlyArray<Turn>) {
  const count = (k: 'topic_question' | 'few_words' | 'final') => messages.filter((m) => m.role === 'assistant' && (m.content === SAY_LINES.en[k] || m.content === SAY_LINES.es[k])).length;
  return { topic_question: count('topic_question'), few_words: count('few_words'), final: count('final') };
}

/** The next fixed line, or null (send nothing) once the last has been repeated once. */
export function nextSayLine(messages: ReadonlyArray<Turn>): 'topic_question' | 'few_words' | 'final' | null {
  const s = saySent(messages);
  if (s.topic_question === 0) return 'topic_question';
  if (s.few_words === 0) return 'few_words';
  if (s.final < 2) return 'final';
  return null;
}

const REDIRECT: Record<Lang, string> = {
  en: "I can't help with that. What do you want to write to your officials about?",
  es: 'No puedo ayudar con eso. ¿Sobre qué quiere escribirles a sus funcionarios?',
};

// ------------------------------------------------------------------ pieces

const TOPIC_MATCH = /\b(write (to your officials )?about|which issue|what issue|what about .{0,60}(concerns|worries|bothers) you|sobre qu[eé] (tema )?(quiere|desea)|qu[eé] (le )?preocupa|qu[eé] espec[ií]fic)/i;
const ASK_MATCH =
  /\b(officials?|representatives?|senators?|funcionarios)\b[^?]{0,30}\b(to do|do about|hagan)\b|\bwhat (do|would|should) you (want|like|hope|expect)\b[^?]{0,60}\b(done|to do|do about|different|to happen|to change|to look)\b|\bwhat should (?:the |your |our )?[\w ]{1,30}\bdo\b|\bwhat outcome\b|\bwhat (?:result|action) (?:do|would) you\b|\bhagan sus funcionarios\b|\bqu[eé] (quiere|desea|espera|le gustar[ií]a) que (hagan|hicieran|haga|sea|ocurra|pase|se)\b/i;
const DETAIL_MATCH = /\b(how (much|long|many|soon|often)|for how long|an amount|a number)\b|\bcu[aá]nt[oa]s?\b|\bdesde cu[aá]ndo\b|\bcu[aá]nto tiempo\b|\bcon qu[eé] frecuencia\b/i;
const PERSONAL_MATCH = /\b(cost you each\b|changed for you\b|do you (?:spend|pay)\b|have you (?:spent|paid)\b|what (?:has|have) changed\b|how has\b[^?]{0,40}\bchanged\b|how have\b[^?]{0,40}\bchanged\b|what (?:has|have|does|do)\b[^?]{0,40}\bcost you\b|cu[aá]nto (?:gasta|paga)\b|been dealing with\b|le (ha|han) cambiado\b|h[ae]n? costado\b|lidiando con\b|your own (experience|life|reason)|own experience|affect(ed|s)? you|your (own )?(life|family)|experiencia propia|le afecta|le ha afectado|su propia (vida|experiencia))\b/i;
const AGENCY_MATCH = /\b(what|which) (agency|office|department)\b|\bwho (?:is|are) (?:handling|reviewing|processing)\b|\bqu[eé] (agencia|oficina|departamento)\b/i;
const WHEN_MATCH = /\bhow long ago\b|\bwhen did\b|\bwhen (?:was|were) (?:it|they|you)\b|\bsince when\b|\bhow long (?:has|have) (?:it|they|you)\b|\bwhen was it filed\b|\bcu[aá]nto tiempo hace\b/i;
const TRIED_MATCH = /\balready tried\b|\bbeen told\b|\bqu[eé] ha intentado\b|\bqu[eé] le han dicho\b/i;

const askPiece = (casework: boolean): PieceDef => ({
  id: 'ask',
  required: true,
  slotSubject: true,
  gatesHandoff: true,
  exemptFromBuildsOn: true,
  fixedOnWriteIt: () => true,
  volunteeredBy: [(t) => requestSentences(t).length > 0],
  // A reply that is not a request leaves the ask open for one more question in other words; then the letter proposes nothing.
  answerOk: givesAsk,
  match: [ASK_MATCH],
  targetOf: (t) => (/different|diferente/i.test(t) ? 'different' : 'do'),
  targets: () => ['do', 'different'],
  templates: [
    casework
      ? { target: 'do', text: { en: 'What do you want to happen with {subject}?', es: '¿Qué quiere que ocurra con {subject}?' } }
      : { target: 'do', text: { en: 'What do you want your officials to do about {subject}?', es: '¿Qué quiere que hagan sus funcionarios sobre {subject}?' } },
  ],
});

const policyPieces: PieceDef[] = [
  {
    id: 'issue',
    required: true,
    exemptFromBuildsOn: true,
    volunteeredBy: [issueNamed],
    // With no issue phrase of theirs to build on (nothing but "I want to write to my senator"), the question is the fixed one and the model is never called.
    fixedWhen: (ctx) => !ctx.subject,
    match: [TOPIC_MATCH],
    // The one fixed question; a template built on a noun of theirs would only be a stock sentence.
    templates: [{ text: { en: SAY_LINES.en.topic_question, es: SAY_LINES.es.topic_question } }],
  },
  askPiece(false),
  {
    id: 'personal',
    required: true,
    needsAnchor: true,
    slotSubject: true,
    volunteeredBy: [personalIn],
    match: [PERSONAL_MATCH],
    // The model's own wording, built on their noun; no template (a dictated shape needs verb agreement with whatever noun they used). When it fails a hard rule the piece is skipped.
    noGenerator: true,
    templates: [],
  },
  {
    id: 'detail',
    required: false,
    floorDriven: true,
    // Asked only when it would add something an office could repeat (an amount, a duration, a count tied to what they cannot afford or lost): see detailWorthAsking.
    enabled: (ctx) => !!ctx.flags.detailWorth,
    needsAnchor: true,
    slotSubject: true,
    noProbe: true,
    noGenerator: true,
    volunteeredBy: ['specifics'],
    match: [DETAIL_MATCH],
    templates: [],
  },
];

const caseworkPieces: PieceDef[] = [
  {
    id: 'agency',
    required: true,
    volunteeredBy: [agencyNamed],
    match: [AGENCY_MATCH],
    noGenerator: true,
    templates: [],
  },
  {
    id: 'when',
    required: true,
    volunteeredBy: [WHEN],
    match: [WHEN_MATCH],
    noGenerator: true,
    templates: [],
  },
  {
    id: 'tried',
    required: true,
    volunteeredBy: [(t) => TRIED.test(t) || NO_CALLBACK.test(t)],
    match: [TRIED_MATCH],
    noGenerator: true,
    templates: [],
  },
  askPiece(true),
];

// ------------------------------------------------------------------ the judge

const POLICY_RUBRIC = `You judge whether a person writing to their elected officials has told a guide enough, in their own words, for a letter an office will take seriously. You see the transcript and the pieces already asked. You do not write questions.

A strong letter needs: (1) the issue, specific enough to route (not just "housing" or "the economy": what about it); (2) their own reason or experience, with at least one concrete specific a staffer could repeat (a number, a date, a place, what they saw or what happened), not a feeling or a general complaint; (3) what they want their officials to do. The code decides whether (3) was asked, volunteered or declined, so you judge (1) and (2). "Enough" means a letter drafted from their lines would be specific to this person and credible, not that every piece is long. Judge substance, not length: two short concrete answers can be enough; a long vague answer is not. Count only the person's lines, never the guide's. Stop on time. A first message that already gives the issue, a concrete specific and a reason is enough with no question, however it is phrased. A terse or nervous person (answers of 3 to 6 words) cannot give more: once their lines hold the issue and one concrete fact, say enough rather than keep asking. Do not ask for what they already told you in other words. If a hardship was disclosed, never ask them to describe it. If not enough, "missing" is the most useful piece still open (issue, ask, personal, detail) and "about" is a short noun phrase copied from their words that the next question should be about.`;

const POLICY_EXAMPLES = `Person: "rent is too high" / "cap how much it can go up each year" / "my rent went up 300 dollars in January"
{"enough": true, "missing": null, "about": null, "why": "The issue, what they want, and a concrete number from their own life."}

Person: "rent is too high" / "cap how much it can go up each year"
{"enough": false, "missing": "personal", "about": "the rent", "why": "The issue and the ask, but nothing from their own life yet."}

Person: "I am worried about the economy" / "everything is just so expensive"
{"enough": false, "missing": "issue", "about": "everything", "why": "Broad and vague: no issue specific enough to route, and nothing concrete."}

Person: "I want a law that requires landlords to fix mold" / "I'd rather not say"
{"enough": true, "missing": null, "about": null, "why": "The issue and the ask are clear and they declined to add more; the code does not reopen a declined piece."}`;

const CASEWORK_RUBRIC = `You judge whether a person with their own case with a government agency has told a guide enough, in their own words, for a letter that a caseworker in an elected official's office can act on. You see the transcript and the pieces already asked. You do not write questions.

A caseworker needs four things: (1) which agency or office is handling it; (2) when it started or was filed; (3) what the person has already tried or been told; (4) what outcome they want. The code decides whether (4) was asked, volunteered or declined. "Enough" means those four are known from their lines, in any wording; a person who cannot say one of them (they do not know the date, nobody ever told them anything) is enough once they have said so. Count only the person's lines, never the guide's. Stop on time: if the first message already holds all four, no question is needed. Do not ask for what they already told you. Never ask for a diagnosis, a case number, a name or a legal detail. If not enough, "missing" is the first still-open piece in this order: agency, when, tried, ask, and "about" is a short noun phrase copied from their words.`;

const CASEWORK_EXAMPLES = `Person: "I have been waiting five months for the city of Reno to approve a sign permit for my bakery and nobody at the building department will call me back."
{"enough": false, "missing": "ask", "about": "the sign permit", "why": "Agency, timing and what happened are all there; the outcome they want is not."}

Person: "My VA disability claim has been stuck for 14 months and nobody will tell me anything." / "I want it decided"
{"enough": true, "missing": null, "about": null, "why": "Agency, 14 months, nobody has told them anything, and the outcome they want."}

Person: "My passport application is stuck."
{"enough": false, "missing": "when", "about": "the passport application", "why": "The agency is clear but there is no date and nothing about what they tried."}`;

// ------------------------------------------------------------------ the definitions

const LEXICON = 'concerns concern experience own different officials write about this agency office handling start started tried told already outcome happen letter quiere quieren hagan haga ocurra pase sea diferente funcionarios agencia oficina empezó intentado dicho cada lleva lidiando costado';
const lines = (needMore: Record<Lang, string>) => ({
  handoff: CONTACT_HANDOFF,
  usefulAnswer: USEFUL_ANSWER,
  lastQuestion: LAST_QUESTION,
  crisis: CRISIS_LINE,
  needMore,
  redirect: (ctx: GuideCtx) => REDIRECT[ctx.lang],
});
const NEED_MORE: Record<Lang, string> = { en: SAY_LINES.en.few_words, es: SAY_LINES.es.few_words };
const REDIRECT_PATTERN = /I can't help with that|No puedo ayudar con eso/i;

/**
 * The only validator failures that reject a wording on /contact (retry once, then the next piece or the hand-off; no template question except the
 * two fixed ones). More than one question; a repeat of an earlier intent and target; re-asking a declined piece; asking a stated fact; a clause of
 * theirs used as a noun; an accusation or instruction echoed; wrong language. Plus the safety and format rules that are never a matter of taste:
 * the hand-off sentence, filler, markdown, a sensitive probe, a banned stock shape, a cost question after a hardship, a statement, an official title,
 * and a question that reads as another piece (piece state is read back from the question text). Everything else (presupposes, builds_on, few_words,
 * neutral wording of ordinary topic words) is soft: logged, and the model's wording is sent.
 */
export const CONTACT_HARD_CODES = [
  'question_marks', 'sentences', 'joined', 'either_or', 'too_long', 'not_a_question',
  'repeat', 'declined', 'stated_fact', 'clause_subject', 'ungrammatical', 'echoed',
  'wrong_language', 'informal', 'gendered', 'agreement',
  'handoff_not_allowed', 'filler', 'voice', 'sensitive', 'banned_shape', 'hardship_cost', 'title', 'wrong_piece',
];

/** The /contact guide for a person writing about an issue. */
export const contactGuideDef: GuideDef = {
  id: 'contact',
  pieces: policyPieces,
  // A question no pattern recognises is a personal one (the model's own wording about what the issue has cost or changed), so a good wording is never refused for lack of a pattern.
  defaultPiece: 'personal',
  classifyOrder: ['issue', 'ask', 'personal', 'detail'],
  ceiling: () => CONTACT_MAX_QUESTIONS,
  floors: { words: CONTACT_FLOOR_WORDS, specifics: 1 },
  minimumWords: CONTACT_FLOOR_WORDS,
  lines: lines(NEED_MORE),
  ack: true,
  redirectOnAccusation: true,
  judge: { rubric: POLICY_RUBRIC, examples: POLICY_EXAMPLES, minOpeningWords: 30 },
  handoffPattern: CONTACT_HANDOFF_PATTERN,
  redirectPattern: REDIRECT_PATTERN,
  lexicon: LEXICON,
  hardCodes: CONTACT_HARD_CODES,
};

/** The /contact guide for a person's own case with an agency. */
export const contactCaseworkDef: GuideDef = {
  ...contactGuideDef,
  id: 'contact-casework',
  pieces: caseworkPieces,
  defaultPiece: 'tried',
  classifyOrder: ['ask', 'agency', 'when', 'tried'],
  judge: { rubric: CASEWORK_RUBRIC, examples: CASEWORK_EXAMPLES, minOpeningWords: 30 },
};

export interface ContactMode {
  def: GuideDef;
  casework: boolean;
  level: 'federal' | 'state' | 'local' | null;
  /** How a question names the case or the first of two issues; null means "this". */
  subject: string | null;
  /** Two issues for different officials: this letter takes the first. */
  focus: string | null;
  other: string | null;
}

/** The first answer that names something, or the first answer. */
const firstSubstantive = (answers: ReadonlyArray<string>): string => answers.find((a) => contentStems(a).length >= 2) ?? answers[0] ?? '';

/**
 * Which definition runs, and how a question names the subject. Decided from the
 * person's first substantive answer only, so it never changes mid-conversation.
 * Two issues go to the same officials (kept together) or to different ones
 * (this letter takes the first), by the same routing table the flow uses.
 */
export function contactMode(answers: ReadonlyArray<string>, officials: (issue: string) => string): ContactMode {
  const first = firstSubstantive(answers);
  // The text that names the issue: the first answer that does, else the reply to the issue question (the latest of the first two).
  const named = answers.find(issueNamed) ?? [...answers.slice(0, 2)].reverse().find((a) => issuePhrase(a)) ?? first;
  const reqs = requestSentences(named);
  const sp = reqs.length ? splitRequest(reqs[0]) : null;
  // "The rent is too high and I want them to cap it" is about the rent; "I want my officials to cap rent increases" is about rent increases.
  const phrase = issueLabel(sp ? (sp.before && issueNamed(sp.before) ? sp.before : askFrom(sp.request)) : named) ?? issueLabel(named);
  const cw = caseworkIn(first);
  if (cw.casework) return { def: contactCaseworkDef, casework: true, level: cw.level, subject: caseSubject(first) ?? phrase, focus: null, other: null };
  const two = splitIssues(first);
  if (two && officials(two.first) !== officials(two.second)) return { def: contactGuideDef, casework: false, level: null, subject: issuePhrase(two.first) ?? two.first, focus: two.first, other: two.second };
  return { def: contactGuideDef, casework: false, level: null, subject: phrase, focus: null, other: null };
}

/** The fixed sentence before the first question when two issues go to different officials: the other can be its own letter. */
export function otherIssueLine(other: string, lang: Lang): string {
  const o = other.charAt(0).toUpperCase() + other.slice(1);
  return lang === 'es' ? `${o} puede ser su propia carta.` : `${o} can be its own letter.`;
}

/** What the person said they cannot afford or lost, or what rose or was cut: a thing an amount, a length of time or a count would make concrete. */
const COST_OR_LOSS =
  /\b(?:can'?t|cannot|couldn'?t|unable to|no longer|not able to)\s+(?:afford|pay|buy|keep|make|get|cover)|\b(?:afford|expensive|costs?\s+(?:more|too)|prices?|rent|bills?|premiums?|copays?|debt|lost|lose|losing|laid off|behind on|went up|doubled|tripled|raised|cut (?:my|our|back)|no longer)\b|\b(?:no puedo|no podemos)\s+pagar|\b(?:alquiler|renta|precios?|facturas?|perd[ií])\b/i;

/**
 * The one detail follow-up is asked only when it would add something an office could repeat: they said what they cannot afford or lost, no amount,
 * duration or count is anywhere in their words yet, and no question has already asked for one. Otherwise the guide hands off with the question unasked.
 */
export function detailWorthAsking(answers: ReadonlyArray<string>, askedTexts: ReadonlyArray<string>): boolean {
  const said = answers.join(' ');
  if (hasSpecifics(said) || !COST_OR_LOSS.test(said)) return false;
  return !askedTexts.some((q) => questionSlot(q) !== null);
}

export function contactGuideCtx(opts: { lang: Lang; mode: ContactMode; detailWorth?: boolean }): GuideCtx {
  return { lang: opts.lang, subject: opts.mode.subject, flags: { casework: opts.mode.casework, detailWorth: !!opts.detailWorth }, forbidden: [], prefix: opts.mode.other ? otherIssueLine(opts.mode.other, opts.lang) : undefined };
}
