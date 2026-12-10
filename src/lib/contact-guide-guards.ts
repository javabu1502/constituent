/**
 * Guards on what the /contact guide's model writes. The model keeps both
 * jobs it is good at (wording one question, writing the hand-off block);
 * this file only checks them, in code, and says exactly which words failed
 * so one retry can fix them.
 *
 *  - questionFault: one question, one or two sentences, no stock shape, no
 *    either-or, no sympathy opener, right language, no stated fact.
 *  - handoff repair: the issue label is validated (a short noun phrase built
 *    from their words, never a person's name, never a sentence); personalWhy
 *    holds only first-person sentences they wrote; ask holds only requests,
 *    and is filled from their own words when it came back empty.
 *
 * Pure functions. Nothing here calls a model or the network.
 */
import { classifyAnswer } from './answer-kind';
import { contentStems } from './guide-engine/text';
import { splitSentences as sentences } from './contact-sentences';
import { BANNED_SHAPES, ES_INFORMAL, SENSITIVE_PROBE, isNearRepeat, presupposes, questionSlot, statedFact, stripFiller } from './guide-engine/validate';
import { looksSpanish, type InterviewResult } from './interview-handoff';
import { hasFirstPersonSituation } from './guide-engine/detectors';
import { hasRequest, isConcreteRequest, isQuestionToGuide, questionIntent, type QuestionIntent } from './guide-questions';

export type Lang = 'en' | 'es';

// ------------------------------------------------------------------ language

const EN_WORDS = /\s(the|and|you|my|to|of|is|in|for|that|this|with|it|want|i|not|are|they|we|our|have|has|was|but|on|at|how|what|do|can|their|from|about)(?=[\s.,;!?])/g;

/** The language one message shows, or null when it shows none (a bare "ok"). */
export function turnLanguage(text: string): Lang | null {
  if (looksSpanish(text) || /[¿¡ñáéíóú]/i.test(text)) return 'es';
  const en = (` ${text.toLowerCase()} `.match(EN_WORDS) ?? []).length;
  return en >= 1 ? 'en' : null;
}

/** True when at least one of their messages shows a language. With none ("ok", "no", "me too") the line's language cannot be wrong. */
export function showsLanguage(ownTurns: ReadonlyArray<string>): boolean {
  return ownTurns.some((t) => turnLanguage(t) !== null);
}

/** The language of their latest message that shows one: the guide follows them when they switch. */
export function latestLanguage(ownTurns: ReadonlyArray<string>): Lang {
  for (let i = ownTurns.length - 1; i >= 0; i--) {
    const l = turnLanguage(ownTurns[i]);
    if (l) return l;
  }
  return 'en';
}

// ------------------------------------------------------------------ fixed lines

/** The one fixed question the guide may send in place of a failed model line. */
export function fixedAskQuestion(lang: Lang): string {
  return lang === 'es' ? '¿Qué quiere que hagan sus funcionarios al respecto?' : 'What do you want your officials to do about this?';
}

/** The open stake question sent when the model's wording assumed an act of theirs twice. */
export function fixedOpenStakeQuestion(lang: Lang): string {
  return lang === 'es' ? '¿Cómo le afecta esto a usted o a personas que conoce?' : 'How does this affect you or people you know?';
}

const HOW_IT_WORKS = /\bis (this|it) (where|the (right )?place)\b|\bwhere (do|can|should) (i|we) (write|send|contact|reach|email)\b|\bcan i (write|contact|email|reach) (my|the|a|an) (senator|rep\w*|congress\w*|official|mayor|council\w*|legislator|assembly\w*)\b|\bhow (this|it|that) works?\b|\bhow does (this|it) work\b|\bhow do (i|we) (use|start|do)\b|\bwhat (do|should) i do\b|\bc[oó]mo funciona\b|\bno s[eé] c[oó]mo\b/i;
/** Their message says they do not know how this works. */
export const asksHowItWorks = (text: string): boolean => HOW_IT_WORKS.test(text);

/** The one plain sentence that tells them how this works, in the language they use. */
export function howItWorksLine(lang: Lang): string {
  return lang === 'es'
    ? 'Usted me dice el tema, yo le hago unas preguntas cortas, y el sitio redacta una carta que usted puede editar y enviar.'
    : 'You tell me the issue, I ask a few short questions, and the site drafts a letter for you to edit and send.';
}

/** One plain sentence answering "who will this go to?" when the model's own line fails. */
export function answerBackLine(lang: Lang): string {
  return lang === 'es' ? 'El sitio web elige a sus funcionarios según dónde vive.' : 'The website picks your officials from where you live.';
}

export { isQuestionToGuide };

// ------------------------------------------------------------------ accusations and names

const TITLE = 'Councilman|Councilwoman|Councilmember|Council Member|Councillor|Senator|Sen\\.|Rep\\.|Representative|Assemblyman|Assemblywoman|Assembly Member|Mayor|Governor|Gov\\.|Commissioner|Judge|Sheriff|Superintendent|Trustee|Mr\\.|Mrs\\.|Ms\\.|Dr\\.|Congressman|Congresswoman|Alcalde|Senador|Senadora|Concejal|Gobernador|Comisionado|Juez';
const NAMED_RE = new RegExp(`\\b(?:${TITLE})\\s+([A-ZÁÉÍÓÚÑ][\\p{L}'-]+(?:\\s+[A-ZÁÉÍÓÚÑ][\\p{L}'-]+)?)`, 'gu');

/** Names of people the text calls by title ("Councilman Dale Reskin"), whole and by surname. */
export function namedPeople(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(NAMED_RE)) {
    out.add(m[1]);
    for (const part of m[1].split(/\s+/)) if (part.length > 2) out.add(part);
  }
  return [...out];
}

const ACCUSATION =
  /\b(crook\w*|corrupt\w*|bribe[sd]?|bribery|brib\w+|kickbacks?|thie(f|ves)|steal\w*|stole|fraud\w*|lying|liar|lies|criminals?|laundering|embezzl\w+|on the take|in the pocket of|paid off|bought (off|by)|taking (money|payoffs?|bribes?|cash|kickbacks?)( from)?|takes? (money|payoffs?|bribes?)|got paid|sold (us|them) out|sold out|traitor|scum|idiot|moron|corrupto\w*|ladr[oó]n\w*|soborn\w+|mentiros\w+|robando|rob[oó]|vendido|estafador\w*|criminal(es)?)\b/i;

/** A sentence that accuses someone of wrongdoing or insults them. Never carried into a letter. */
export const isAccusation = (s: string): boolean => ACCUSATION.test(s);

const WORDS = (s: string) => s.trim().split(/\s+/).filter(Boolean);

// ------------------------------------------------------------------ question checks

const ACTION_ASSERTED = /\b(paid|paying|fired|laid off|applied|applying|you pay|skipped|skipping|quit|filed|bought|sold|borrowed|moved|missed|canceled|cancelled|evicted|called|asked|signed)\b/gi;

export interface QuestionCtx {
  /** Receives log-only notes (claims the question makes that they did not state). */
  onNote?: (note: string) => void;
  /** The guide's earlier questions (the greeting excluded). */
  earlier: string[];
  /** The kind of question code says is due. */
  expect: QuestionIntent | null;
  /** The person's own answers, in order. */
  ownTurns: string[];
  lang: Lang;
  /** Facts already given, quoted in the retry. */
  facts?: string[];
  /** Their last message is a question to the guide, so one sentence of answer may come first. */
  questionBack?: boolean;
  /** The guide must say a second issue can be its own letter, so one sentence of that may come first. */
  ackSentence?: boolean;
}

/** Faults that make a line unusable (never sent). Every other fault is style: repaired in code, retried once, and the better wording is sent. */
export const HARD_FAULTS = new Set(['json', 'one_question_many', 'compound', 'wrong_language', 'informal', 'repeat', 'stated_fact', 'sensitive', 'accusation', 'invented', 'assumes']);

export interface QuestionFault {
  code: string;
  /** hard: the line cannot be sent. style: it can be repaired or sent as the better of two. */
  severity: 'hard' | 'style';
  /** The exact words that failed. */
  quoted: string;
  /** The correction sent with the one retry. */
  fix: string;
}

/**
 * The one question a person who opened with a position and an ask is given: it does not presume the issue touches them ("how would it
 * affect you" does). It is a yes or no question on purpose, so the yes_no check below lets this exact line through.
 */
export const ADD_WHY_QUESTION = {
  en: 'Is there anything you want to add about why this matters to you?',
  es: '¿Hay algo que quiera agregar sobre por qué esto es importante para usted?',
} as const;

/**
 * A whole sentence of theirs that is talk to the guide about sending, not material for a letter: "Please just send that.", "No story.",
 * "Nothing personal to add.", "That's all." The sentence has to be nothing else: "No story, I just think it's the right call." holds a
 * view of theirs and is kept (the needs check leaves such mixed sentences alone on purpose).
 */
const GUIDE_CHAT = /^\W*(?:(?:ok|okay|yes|yeah|no|pues|so)\W+)*(?:(?:please|por favor)\W+)?(?:(?:just|only|solo|nada m[aá]s)\W+)?(?:(?:send|submit|use|write|draft|mand[ae]|env[ií][ae]|escr[ií]b[ae])\W+(?:it|that|this|them|eso|esto|la|lo)(?:\W+(?:now|already|as is|as written|ya|tal cual))?|no (?:personal )?stor(?:y|ies)|nothing (?:personal|else|more|further) to (?:add|say)|nothing to (?:add|say)|that'?s (?:all|it)|that is (?:all|it)|nothing else|ninguna historia|nada personal(?: que agregar)?)\W*$/i;
export const isGuideChat = (s: string): boolean => GUIDE_CHAT.test(s.trim());

const SYMPATHY_PRAISE =
  /^(that|this|it)('s| is| sounds| sounded| must| seems| would be)\b[^.?!]*\b(hard|tough|difficult|frustrating|stressful|scary|awful|terrible|rough|upsetting|unfair|powerful|important|understandable|worrying|concerning|helpful|great|wonderful)\b|^(how|what a)\s+(frustrating|awful|terrible|hard|scary|stressful|difficult)\b|^(i'?m|i am)\s+(so |really |very )?sorry\b|^sorry\b|^(wow|oh no|oh dear)\b|^(good|great|excellent|thoughtful) (point|question|answer)\b|^(that'?s|that is) (a )?(good|great|fair|valid)\b|^(lo siento|qu[eé] (dif[ií]cil|frustrante|terrible)|eso (suena|debe))\b|^(buena|excelente) (pregunta|respuesta)\b/i;
const STOCK_GENERIC = /\b(give|share|offer) (me )?(one|a|an) (specific|detail|example|number)\b|\bsuch as\b|\bfor example\b|\bfor instance\b|\bpor ejemplo\b|\bcomo por ejemplo\b|\bone specific\b|\bun dato concreto\b/i;
const EXTRA_BANNED: { name: string; re: RegExp }[] = [
  { name: 'what_was_that_like', re: /\bwhat (was|is|has been|were) (that|it|this|all that) like\b|\bqu[eé] tal (fue|ha sido)\b|\bc[oó]mo (fue|ha sido) (eso|esa experiencia)\b/i },
  { name: 'how_did_that_feel', re: /\bhow (did|does|has|have) (that|it|this|all of this|that situation) (felt|feel|made you feel|been for you)\b|\bhow (has|have) (that|it|this) (felt|been)\b|\bc[oó]mo se (siente|sinti[oó]|ha sentido)\b/i },
  { name: 'mean_to_you', re: /\b(meant|mean|means)\s+(for|to)\s+(you|your|usted)\b|\bsignificado para usted\b|\bsignifica para usted\b/i },
];
/** "you or people you know", "you or your family", "usted o su familia": a pair that names one group. Replaced by its first word to test for a real choice. */
export const INCLUSIVE_PAIR = /\b(you|he|she|they|we|i|usted|ustedes)\s+(?:or|o)\s+(?:a\s+)?(?:(?:your|my|our|their|his|her|su|sus|mi|mis|nuestr[oa]s?)\s+\w+(?:\s+(?:and|y)\s+\w+)?|(?:someone|anyone|somebody|others|other people|people|alguien|personas|otras personas|otros)(?:\s+(?:you|they|he|she|we|i|who|that|que|a quien)\s+\w+(?:\s+\w+)?)?)(?=[\s,.?!]|$)/gi;

const YES_NO_OPENER = /^[¿\s]*(is|are|was|were|do|does|did|would|should|could|can|will|have|has|had|am|es|son|fue|ha|han|le|les|puede|prefiere|desea|quiere|ser[ií]a)\b/i;

/** The words around the first match, for the retry correction. */
function around(text: string, re: RegExp): string {
  const m = text.match(re);
  if (!m || m.index === undefined) return text.slice(0, 80);
  const start = Math.max(0, m.index - 12);
  return text.slice(start, Math.min(text.length, m.index + m[0].length + 12)).trim();
}

/** The generic words a question shares with any sentence (never a sign that two things are about the same subject). */
const SLOT_GENERIC = new Set(['long', 'time', 'month', 'year', 'week', 'day', 'cost', 'pay', 'price', 'much', 'many', 'often', 'been', 'take', 'took', 'tak', 'since', 'start', 'ago', 'time']);

/** Q3 with the subject: the question asks for a slot AND names something that sentence of theirs is about. Unsure allows. */
export function asksStatedFact(question: string, ownTurns: ReadonlyArray<string>): string | null {
  const slot = questionSlot(question);
  if (!slot) return null;
  // "What has this cost you?" asks what it changed for them; only a literal "how much" asks for the amount.
  if (slot.slot === 'how_much' && !/\bhow much\b|\bcu[aá]nto\b/i.test(question)) return null;
  const qStems = new Set(contentStems(question).filter((s) => !SLOT_GENERIC.has(s)));
  // "Waiting" and "stuck", "pending", "delayed" are the same subject for a how-long question.
  if (contentStems(question).includes('wait')) for (const w of ['stuck', 'pend', 'delay', 'process', 'wait']) qStems.add(w);
  if (!qStems.size) return null;
  for (const turn of ownTurns) {
    for (const s of sentences(turn)) {
      if (!statedFact(question, s)) continue;
      const shared = contentStems(s).filter((w) => qStems.has(w) && !SLOT_GENERIC.has(w));
      if (shared.length) return s.length > 90 ? s.slice(0, 90) : s;
    }
  }
  return null;
}

/**
 * The first rule the line breaks, or null. The text is cleaned first (dashes,
 * a skip suffix, filler) by `cleanQuestionText`; what is left must be one
 * question of one or two sentences.
 */
export function questionFault(text: string, ctx: QuestionCtx): QuestionFault | null {
  const fault = (code: string, quoted: string, fix: string): QuestionFault => ({ code, severity: HARD_FAULTS.has(code) ? 'hard' : 'style', quoted, fix });
  const t = text.trim();
  if (/"ready"\s*:\s*true|```/.test(t)) return fault('json', t.slice(0, 40), 'Your last reply was the hand-off block, which is not allowed yet. Reply with exactly one question instead, built on what they just said.');
  if (/\n/.test(t)) return fault('paragraphs', t.split(/\n/)[0].slice(0, 60), 'Your last reply had two paragraphs. Write one or two sentences on one line, the last of them the question.');
  const parts = sentences(t);
  const marks = (t.match(/\?/g) ?? []).length;
  if (marks > 1) return fault('one_question_many', t.slice(0, 80), 'Your last reply asked more than one question. Ask exactly one thing.');
  if (marks === 0) return fault('one_question', t.slice(0, 80), 'Your last reply was not a question. End it with exactly one question.');
  if (parts.length > 2 || (parts.length === 2 && !ctx.questionBack && !ctx.ackSentence)) {
    return fault('sentences', t.slice(0, 80), `Your last reply ran to ${parts.length} sentences. Write one question${ctx.questionBack || ctx.ackSentence ? ', with at most one short sentence before it' : ', in one sentence'}.`);
  }
  if (!/[?]\s*$/.test(t)) return fault('last_sentence', t.slice(-60), 'Your last reply did not end on the question. Put the question last, and say nothing after it.');
  if (/,\s*(and|y)\s+(what|how|which|who|when|where|qu[eé]|c[oó]mo|cu[aá]l)\b/i.test(t)) return fault('compound', around(t, /,\s*(and|y)\s+(what|how|which|who|when|where|qu[eé]|c[oó]mo|cu[aá]l)\b/i), 'Your last reply joined two questions with "and". Ask one thing.');
  if (WORDS(t).length > 55) return fault('too_long', t.slice(0, 60), 'Your last reply was too long. Ask one short question.');
  if (/[—–!]|\s-\s|(\*\*|__|`)/.test(t)) return fault('voice', around(t, /[—–!]|\s-\s|(\*\*|__|`)/), 'Your last reply had a dash, an exclamation mark or markdown. Plain words only.');

  // Language follows their latest message; Spanish uses usted. When nothing they wrote shows a language, the model's choice stands.
  if (!showsLanguage(ctx.ownTurns)) {
    if (ctx.lang === 'es' && ES_INFORMAL.test(t)) return fault('informal', around(t, ES_INFORMAL), 'Your last reply used tu forms. Address the person as usted.');
  } else if (ctx.lang === 'es') {
    if (ES_INFORMAL.test(t)) return fault('informal', around(t, ES_INFORMAL), 'Your last reply used tu forms. Address the person as usted.');
    if ((t.match(/\b(the|and|what|how|your|you|do|about)\b/gi) ?? []).length >= 2) return fault('wrong_language', t.slice(0, 60), 'They are writing in Spanish now. Reply in Spanish, as usted, with the question opening with ¿.');
  } else if (/[¿¡]/.test(t) || (t.match(/\b(usted|qué|cómo|cuánto|quiere|puede|sobre|esto|para)\b/gi) ?? []).length >= 2) {
    return fault('wrong_language', t.slice(0, 60), 'They are writing in English now. Reply in English.');
  }

  // Never an accusation echoed, never a fact they did not give.
  if (isAccusation(t) || namedPeople(t).length) return fault('accusation', around(t, ACCUSATION), 'Your last reply repeated an accusation or named a person. Never echo an accusation about anyone: ask about the issue only.');
  const theirAll = ctx.ownTurns.join(' ');
  const newNumber = (t.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[,.]$/, '')).find((n) => !theirAll.includes(n));
  if (newNumber) return fault('invented', newNumber, `Your last reply used the number ${newNumber}, which they never gave. Use only their facts.`);
  // Only the question sentence is checked: an answer sentence about the website is not about their life.
  // The ask and topic questions are the fixed shapes ("what do you want your officials to do about ..."): only questions about their situation are checked for claims.
  const kindNow = questionIntent(t);
  const premise = ctx.ownTurns.length && kindNow !== 'ask' && kindNow !== 'topic' ? presupposes(sentences(t).slice(-1)[0] ?? t, theirAll, '', '', ctx.lang) : null;
  // Log only: the claims check was noisy ("delay", "stuck"), and its retries made lines worse.
  if (premise) ctx.onNote?.(`claims (log only): ${premise.quoted.join('; ')}`);
  // The one exception kept as a style retry: the question asserts an event or action they never stated.
  const action = (t.match(ACTION_ASSERTED) ?? []).map((a) => a.toLowerCase()).find((a) => {
    const w = a.split(' ').pop() as string;
    const stem = /^pa/.test(w) ? 'pa(y|id)' : w.replace(/(ing|ed|d)$/, '');
    return !new RegExp(`\\b${stem}`, 'i').test(theirAll);
  });
  if (action) return fault('asserts_action', action, `Your last reply says they did something they never said ("${action}"). Ask only about what they told you.`);

  // No sympathy or praise opener.
  if (SYMPATHY_PRAISE.test(parts[0] ?? '')) return fault('sympathy', parts[0].slice(0, 60), 'Your last reply opened with sympathy or praise. Begin with the question itself.');

  // Banned shapes.
  for (const b of [...BANNED_SHAPES, ...EXTRA_BANNED]) {
    if (b.re.test(t)) return fault(b.name, around(t, b.re), 'Your last reply used a banned shape ("what has it meant for you", "what was that like", "how did that feel", "tell me more"). Ask what it has cost or changed for them, or for one concrete number, using a noun of theirs.');
  }
  if (STOCK_GENERIC.test(t)) return fault('generic', around(t, STOCK_GENERIC), 'Your last reply used a stock template ("give one specific, such as"). Ask about one noun they used, with no examples.');

  // Never a diagnosis, income, status, name, address, legal case or the details of a hard event.
  if (SENSITIVE_PROBE.test(t)) return fault('sensitive', around(t, SENSITIVE_PROBE), 'Your last reply asked for sensitive detail. Never ask for a diagnosis, income, immigration status, a name, an address, a legal case or details of a hard event.');

  // Never ask them to pick which of two issues to start with.
  if (/\bwhich (one|issue|topic|of (these|them))\b[^?]*\b(first|start|begin|focus|prefer)\b|\bcu[aá]l\b[^?]*\b(primero|empezar)\b/i.test(t)) return fault('which_first', around(t, /\bwhich (one|issue|topic|of (these|them))\b/i), 'Your last reply asked which issue to start with. Take the first one yourself and ask about it.');

  // Either-or.
  const qFull = parts[parts.length - 1] ?? t;
  // "you or people you know", "you or your family": one inclusive group, not a choice.
  const q = qFull.replace(INCLUSIVE_PAIR, '$1');
  const orHit = /\b(either|or both|or not|or something|or just)\b/i.test(q) || /\b(cost|save|help|hurt|take|give|bring|earn|lose|spend)\w*\s+you\s+or\s+(cost|save|help|hurt|take|give|bring|earn|lose|spend)\w*\s+you\b|\bor (anything|something|any other)\b|\bin [a-z]+ or [a-z]+\b/i.test(q) || (YES_NO_OPENER.test(q) && /\s(or|o)\s/i.test(q));
  if (orHit) return fault('either_or', around(q, /\b(either|or both|or not|or something|or just)\b|\s(or|o)\s/i), 'Your last reply offered a choice. Ask one plain question with no "or".');

  if (YES_NO_OPENER.test(qFull) && ctx.lang === 'en' && !/^(what|how|who|when|where|which|why)\b/i.test(qFull) && qFull.trim() !== ADD_WHY_QUESTION.en) return fault('yes_no', qFull.slice(0, 50), 'Your last reply can be answered with yes or no. Ask a what or how question that needs a few words.');

  // Not a repeat (a different but reasonable question about their situation is allowed).
  const kind = questionIntent(t);
  if (kind && ctx.earlier.some((e) => questionIntent(e) === kind)) {
    return fault('repeat', t.slice(0, 60), `Your last reply repeated an earlier question in other words. Ask for something different that is still missing.${ctx.facts?.length ? ` Facts already given, never ask for them: ${ctx.facts.join('; ')}.` : ''}`);
  }

  if (!kind && isNearRepeat(t, ctx.earlier, '', 'overlap')) return fault('repeat', t.slice(0, 60), 'Your last reply repeated an earlier question in other words. Ask for something different that is still missing.');

  // Never a fact they already stated.
  const stated = asksStatedFact(t, ctx.ownTurns);
  if (stated) return fault('stated_fact', stated, `Your last reply asked for something they already said ("${stated}"). Ask about something else.`);
  return null;
}

/** Dashes, a skip suffix, wrapping quotes and a filler opener, removed. Null when a filler opener cannot be stripped. */
export function cleanQuestionText(raw: string): { text: string; fix: string | null } {
  const base = raw
    .trim()
    .replace(/^["“]|["”]$/g, '')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s+-\s+/g, ', ')
    .replace(/\s*(You can skip (this|it)\.?|Puede omitirlo\.?|Puede saltarlo\.?)\s*$/i, '')
    .trim();
  const stripped = stripFiller(base);
  if (stripped === null) return { text: base, fix: 'Your last reply began with a lead-in such as "I understand" or "Thank you". Begin with the question word itself.' };
  return { text: stripped, fix: null };
}

/**
 * Repairs the style faults code can repair without asking the model again: a paragraph break, extra
 * sentences around the question, a sympathy opener, a missing question mark, and an either-or whose
 * first half stands alone. A line with a hard fault is not repaired.
 */
/** Agreement faults of the kind "What has the nine calls cost you" (a singular verb with a counted plural). */
export function hasAgreementFault(q: string): boolean {
  return /\b(has|is|was|does)\s+(?:the\s+)?(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\s+\w+s\b/i.test(q) || /\b(have|are|were|do)\s+(?:a|an|this|that)\s+\w+/i.test(q);
}

/** Style faults where the retry is a plain reword. Others (a second question asked instead, a paragraph, a "which first") keep the older retry. */
export const NOT_A_REWORD = new Set(['which_first', 'one_question', 'paragraphs', 'sentences', 'last_sentence', 'too_long', 'voice', 'filler']);

/** Whether a reworded question changed the subject or grew by more than half. */
export function rewordWorse(first: string, second: string): string | null {
  if (hasAgreementFault(second) && !hasAgreementFault(first)) return 'agreement fault';
  if (WORDS(second).length > WORDS(first).length * 1.5) return 'more than half longer';
  const generic = new Set(['long', 'time', 'month', 'year', 'week', 'day', 'cost', 'pay', 'price', 'much', 'many', 'often', 'been', 'far', 'chang', 'wait', 'specif', 'detail', 'exampl', 'question', 'tell', 'mean', 'meant', 'give', 'giv', 'specific', 'share', 'shar', 'offer', 'one', 'such']);
  const f = contentStems(first).filter((w) => !generic.has(w));
  const g = new Set(contentStems(second));
  if (f.length && f.filter((w) => g.has(w)).length / f.length < 0.34) return 'changed the subject';
  return null;
}

export function repairQuestion(text: string, ctx: QuestionCtx): string {
  let t = text.trim();
  if (/\n/.test(t)) {
    const paras = t.split(/\n+/).map((x) => x.trim()).filter(Boolean);
    t = [...paras].reverse().find((x) => /\?/.test(x)) ?? paras[paras.length - 1] ?? t;
  }
  let parts = sentences(t);
  if (!/\?/.test(t) && parts.length) {
    const last = parts[parts.length - 1];
    if (/^¿?\s*(what|how|who|when|where|which|why|qu[eé]|c[oó]mo|cu[aá]nt\w*|qui[eé]n|d[oó]nde)\b/i.test(last)) {
      parts[parts.length - 1] = last.replace(/[.\s]+$/, '') + '?';
    }
  }
  // Nothing after the question.
  const lastQ = parts.map((x, i) => (/\?/.test(x) ? i : -1)).filter((i) => i >= 0).pop();
  if (lastQ !== undefined) parts = parts.slice(0, lastQ + 1);
  if (parts.length > 1 && SYMPATHY_PRAISE.test(parts[0]) && !ctx.questionBack && !ctx.ackSentence) parts = parts.slice(1);
  const max = ctx.questionBack || ctx.ackSentence ? 2 : 1;
  if (parts.length > max) {
    // The note that the other issue can be its own letter is the one sentence kept before the question.
    const ack = ctx.ackSentence ? parts.slice(0, -1).find((x) => /its own letter|otra carta|su propia carta/i.test(x)) : undefined;
    parts = ack ? [ack, parts[parts.length - 1]] : parts.slice(parts.length - max);
  }
  t = parts.join(' ');
  // An either-or: keep the first half when it stands alone as a question.
  const q = (parts[parts.length - 1] ?? '').replace(INCLUSIVE_PAIR, '$1');
  if (/\s(or|o)\s/i.test(q) && (YES_NO_OPENER.test(q) || /\beither\b/i.test(q))) {
    const first = q.split(/,?\s+(?:or|o)\s+/i)[0].replace(/[?\s]+$/, '');
    if (WORDS(first).length >= 3) t = [...parts.slice(0, -1), first + '?'].join(' ');
  }
  return t.trim();
}

// ------------------------------------------------------------------ their own sentences

/** The sentences of their own answers (declines, "just write it" and questions to the guide left out). */
export function theirSentences(ownTurns: ReadonlyArray<string>): string[] {
  const out: string[] = [];
  for (const turn of ownTurns) {
    if (classifyAnswer(turn) !== 'answer' || isQuestionToGuide(turn)) continue;
    out.push(...sentences(turn).map((s) => s.trim()).filter((s) => s && !isGuideChat(s)));
  }
  return out;
}

const FP_EN = /\b(i|i'm|i've|i'd|i'll|me|my|mine|we|we're|we've|our|ours|us)\b/i;
const FP_ES = /\b(yo|mi|mis|me|nos|nuestr[oa]s?|tengo|tenemos|trabajo|trabajamos|llevo|llevamos|vivo|vivimos|pago|pagamos|soy|somos|estoy|estamos|perd[ií]|perdimos|puedo|podemos|necesito|necesitamos)\b/iu;
const THIRD_SUBJECT = /^(the|a|an|they|he|she|it|this|that|there|these|those|el|la|los|las|un|una|ellos|ella|esto|eso)\b/i;

/** A sentence about the person's own life. */
export function isFirstPerson(s: string): boolean {
  return FP_EN.test(s) || FP_ES.test(s);
}

/** A sentence that asks for something (not a complaint). A literal check; unsure counts as a request only when it opens with a verb. */
export function looksLikeRequest(s: string): boolean {
  const t = s.trim();
  if (!t) return false;
  if (hasRequest(t) || /\b(needs?|have to|has to|got to|ought to|better)\b/i.test(t)) return true;
  if (isAccusation(t)) return false;
  return WORDS(t).length >= 3 && !THIRD_SUBJECT.test(t) && !FP_EN.test(t) && !/\b(is|are|was|were|has|have|keeps|es|son|est[aá]n?|hay)\b/i.test(t);
}

const HEDGE = /^\W*(?:(?:honestly|pues|well|um|uh|ok|okay)\W+)*(?:(?:i )?(?:told you|said)(?: you)? (?:i )?(?:don'?t|do not|dunno)|(?:i )?(?:don'?t|do not|dunno)( really)? know|dunno|idk|no clue|no idea|up to you|beats me|lo que (?:usted )?(?:crea|diga|quiera)|ni idea|(?:ya )?(?:lo )?(?:dije|he dicho) (?:todo|suficiente)|(?:eso )?es todo(?=\W*$)|no tengo nada (?:m[aá]s )?(?:que )?(?:decir|agregar)|nada m[aá]s(?=\W*$)|escr[ií]b[ea]l[oa] (?:t[uú]|usted))\b|\bwhatever (you|u) (think|want|say|like)\b|\byou tell me\b|\bnot sure\b|^\W*(no s[eé]|no estoy seguro|ni idea|whatever|anything|something)\W*$/i;

/** Sentences in `text` that are requests and not accusations. */
function requestSentences(text: string): string[] {
  return sentences(text).filter((s) => looksLikeRequest(s) && !isAccusation(s));
}

/**
 * The ask, taken from their own words: the answer to the ask question is the
 * ask unless it is a decline, a hedge or a question back; else any request
 * they wrote. Empty when there is none.
 */
/** The one second try at the ask, after a reply that only described their situation. */
export function secondAskQuestion(lang: Lang): string {
  return lang === 'es' ? '¿Qué es lo que quiere que hagan sus funcionarios? Basta con una frase corta.' : 'What is the one thing you want your officials to do? A short sentence is enough.';
}

/** A decline: a short reply, or short sentences, and nothing else ("idk whatever you think"). A long sentence that holds a hedge is content, never a decline. */
export function isPureHedge(reply: string): boolean {
  const parts = reply.split(/[.!?;\n]+/).map((x) => x.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((x) => HEDGE.test(x) && WORDS(x).length <= 6);
}

/** Each reply they gave to a question asking what they want done, in order (a decline, a question back or an empty reply is skipped). */
export function askQuestionReplies(messages: ReadonlyArray<{ role: string; content: string }>): string[] {
  const out: string[] = [];
  for (let i = 1; i < messages.length; i++) {
    if (messages[i].role !== 'assistant' || questionIntent(messages[i].content) !== 'ask') continue;
    const reply = messages.slice(i + 1).find((x) => x.role === 'user');
    if (!reply) continue;
    const r = reply.content.trim();
    if (classifyAnswer(r) === 'answer' && !isQuestionToGuide(r) && !isPureHedge(r)) out.push(r);
  }
  return out;
}

export function askFromTheirWords(messages: ReadonlyArray<{ role: string; content: string }>): string {
  for (let i = 1; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== 'assistant' || questionIntent(m.content) !== 'ask') continue;
    const reply = messages.slice(i + 1).find((x) => x.role === 'user');
    if (!reply) continue;
    const r = reply.content.trim();
    if (classifyAnswer(r) !== 'answer' || isPureHedge(r) || isQuestionToGuide(r)) continue;
    const clean = sentences(r).filter((s) => !isAccusation(s));
    if (!clean.length) continue;
    const whole = clean.join(' ');
    return WORDS(whole).length <= 40 ? whole : (requestSentences(r).join(' ') || clean[0]);
  }
  const own = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const reqs = theirSentences(own).filter((s) => isConcreteRequest(s) && !isAccusation(s));
  return reqs.join(' ');
}

// ------------------------------------------------------------------ the issue label

const FINITE_EN = /\b(is|are|was|were|am|been|has|have|had|does|did|can't|cannot|won't|don't|doesn't|isn't|aren't|wasn't|couldn't|wouldn't|shouldn't|should|must|would|will|could|might|keeps|kept|needs?|wants?|got|gets|took|takes)\b|\btoo (much|high|expensive|low|many|few|long|little)\b|\b(which|that|who|whom|because|when|while|although)\b|^(i|we|they|he|she|it|you)\s/i;
const PAST_CLAUSE_END = /(\w+)\s+(?:closed|cancel+ed|removed|delayed|stopped|ended|eliminated|denied|banned|approved|rejected|suspended|reduced|discontinued|changed|moved)$/i;
const FINITE_ES = /^(nos|me|se|les|le|no)\s|\b(est[aá]n?|es|son|fue|fueron|hay|tiene[n]?|tengo|tenemos|quiero|queremos|puede[n]?|deber[ií]a[n]?|necesito|necesitan|dando|que|porque|cuando)\b/i;

export interface IssueCtx {
  /** All of their own words, joined. */
  their: string;
  lang: Lang;
  /** Both languages appear in their words, so an English label for Spanish words (or the reverse) cannot be checked word for word. */
  mixed: boolean;
}

/** One-word labels that are never a topic: greetings, adverbs, pronouns, bare gerunds. */
const STRAY = new Set('hi hello hey hola buenas buenos tardes noches now right today everyone everybody everything anyone someone this that these those it thing things putting getting going doing making stuff something nothing anything ahora todo todos esto eso algo'.split(' '));

const lev = (a: string, b: string): number => {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
};

/** The reason an issue label is not acceptable, or null. */
export function issueFault(issue: string, ctx: IssueCtx): string | null {
  const t = issue.trim();
  if (!t) return 'it is empty';
  // In Spanish, articles and prepositions do not count toward the cap.
  const FUNCTION_ES = new Set('el la los las un una unos unas de del al a en con por para sin sobre y e o'.split(' '));
  const n = ctx.lang === 'es' ? WORDS(t).filter((w) => !FUNCTION_ES.has(w.toLowerCase())).length : WORDS(t).length;
  if (n > 10) return `it is ${n} words; it must be a noun phrase of at most 10 words`;
  if (/[.!?]\s+\S/.test(t) || /[.!?]$/.test(t)) return 'it is a sentence; it must be a short noun phrase';
  if ((t.match(/,/g) ?? []).length >= 2) return 'it is a list of clauses; it must be one short noun phrase';
  if (isAccusation(t)) return 'it carries an accusation about a person';
  if (/\b(you|your|yours)\b/i.test(t) && !/\b(you|your|yours)\b/i.test(ctx.their)) return 'it says "you" or "your" where they wrote "I", "we" or "our"; use their pronouns';
  const people = namedPeople(ctx.their);
  const hit = people.find((p) => new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t)) ?? t.match(new RegExp(`^(?:${TITLE})\\b`, 'u'))?.[0];
  if (hit) return `it names a person ("${hit}"); the issue is the topic, never a person`;
  if ((ctx.lang === 'es' ? FINITE_ES : FINITE_EN).test(t)) return 'it is a clause with a verb; it must be a noun phrase ("the high rents", "insulin prices")';
  // A noun then a past-tense verb ("SSA office in Elko closed", "VA shuttle cancelled") is a clause; "the unemployed" and "the injured" are not.
  { const m = ctx.lang === 'en' ? t.match(PAST_CLAUSE_END) : null; if (m && WORDS(t).length >= 3 && !/^(?:the|a|an|of|by|and|or|being|been)$/i.test(m[1])) return 'it is a clause with a verb; it must be a noun phrase ("the office closing", "the shuttle cancellation")'; }
  const stems = contentStems(t);
  if (!stems.length) return 'it has no content word';
  if (WORDS(t).every((w) => STRAY.has(w.toLowerCase().replace(/[^\p{L}']/gu, '')))) return 'it is a stray word, not a topic';
  if (!ctx.mixed) {
    const theirs = contentStems(ctx.their);
    const near = (w: string) => theirs.some((o) => o === w || (Math.min(o.length, w.length) >= 4 && (o.startsWith(w.slice(0, Math.max(3, w.length - 1))) || w.startsWith(o.slice(0, Math.max(3, o.length - 1))))) || (w.length >= 5 && lev(o, w) <= 2));
    const ok = stems.filter(near).length;
    if (ok / stems.length < 0.5) return 'its words are not mostly the words they used';
    for (const num of t.match(/\d[\d,.]*/g) ?? []) if (!ctx.their.includes(num)) return `it has the number ${num}, which they did not give`;
  }
  return null;
}

// ------------------------------------------------------------------ the whole hand-off

export interface HandoffCtx {
  messages: ReadonlyArray<{ role: string; content: string }>;
  /** Their own turns, all of them. */
  ownTurns: string[];
  /** Haiku's own noun-phrase issues from the needs check, used only when the model's label failed twice. */
  needsIssues?: string[];
  /** The sentence of theirs the check quoted as how this affects them (verified to be in their words). */
  stakeQuote?: string;
  /** Their sentences the needs check found addressed to the guide (verified to be in their words): never part of personalWhy. */
  toGuide?: string[];
  /** The hand-off model's own short form of the topic ("issue_short"), used when its label failed twice. */
  issueShort?: string;
}

export interface Repaired {
  block: InterviewResult;
  /** What code changed, for the trace. */
  changes: string[];
}

const sentenceStems = (s: string) => new Set(contentStems(s));

/** The share of `s`'s content stems found among their own sentences' stems (the best single sentence). */
function bestOverlap(s: string, theirs: string[]): number {
  const mine = [...sentenceStems(s)];
  if (!mine.length) return 1;
  let best = 0;
  for (const t of theirs) {
    const ts = sentenceStems(t);
    const hit = mine.filter((w) => ts.has(w) || [...ts].some((o) => Math.min(o.length, w.length) >= 4 && (o.startsWith(w.slice(0, w.length - 1)) || w.startsWith(o.slice(0, o.length - 1))))).length;
    best = Math.max(best, hit / mine.length);
  }
  return best;
}

const numbersOf = (s: string) => (s.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[,.]$/, ''));

/**
 * A sentence of theirs that is only a request ("Quiero que vote en contra") is the ask and never part of the why. A sentence that also
 * states a fact about their life is theirs to keep whole: "Le mando $300 al mes a mi mamá en Michoacán y no quiero que le quiten parte de
 * eso" holds the fact first and a want second, and "quiero" had made the whole sentence a request. The sentence is never cut; it either
 * stays or goes, and it stays when one of its clauses is a first-person statement with no request in it.
 */
export function statesLifeFact(s: string): boolean {
  return s.split(/,|;|\s+(?:and|but|y|pero|e)\s+/i).some((c) => c.trim().split(/\s+/).length >= 3 && hasFirstPersonSituation(c) && !hasRequest(c));
}
const onlyRequest = (s: string): boolean => hasRequest(s) && !/\b(i|we) need to (take|go|drive|get|pay|buy|work|keep)\b/i.test(s) && !statesLifeFact(s);

/** personalWhy: only first-person sentences they wrote, in their latest language, no accusation, no request. */
export function repairPersonalWhy(model: string, ctx: HandoffCtx, lang: Lang, mixed: boolean, askText = ''): { text: string; changed: string | null } {
  const theirs = theirSentences(ctx.ownTurns);
  // What they said in answer to the question about what this has cost or changed for them is about their own life even without an "I".
  const sq = ctx.stakeQuote ? ctx.stakeQuote.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : '';
  const isStakeQuote = (x: string) => Boolean(sq) && x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().includes(sq);
  const stakeReplies = new Set<string>();
  for (let i = 1; i < ctx.messages.length; i++) {
    const m = ctx.messages[i];
    const intent = m.role === 'assistant' ? questionIntent(m.content) : null;
    if (intent !== 'personal' && intent !== 'detail') continue;
    const reply = ctx.messages.slice(i + 1).find((x) => x.role === 'user');
    if (reply && classifyAnswer(reply.content) === 'answer' && !isQuestionToGuide(reply.content)) for (const x of sentences(reply.content)) stakeReplies.add(x.trim());
  }
  const theirAll = ctx.ownTurns.join(' ');
  // A sentence the needs check judged to be addressed to the guide (or one that contains it, or is contained in it).
  const guideSq = (ctx.toGuide ?? []).map((x) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()).filter(Boolean);
  const toGuide = (x: string) => { const q = x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return Boolean(q) && guideSq.some((g) => g.includes(q) || q.includes(g)); };
  const sentLang = (s: string): Lang | null => (/[¿¡ñáéíóú]/i.test(s) || looksSpanish(s) ? 'es' : turnLanguage(s));
  const goodSentence = (s: string, strict: boolean): boolean => {
    if (!isFirstPerson(s) && !stakeReplies.has(s.trim()) && !isStakeQuote(s) && !(lang === 'es' && /\b\p{L}{3,}o\b/u.test(s) && !THIRD_SUBJECT.test(s))) return false;
    // What they asked for is the ask, never part of the why.
    if (askText && bestOverlap(askText, [s]) >= 0.7 && bestOverlap(s, [askText]) >= 0.7) return false;
    if (isAccusation(s) || isPureHedge(s) || toGuide(s) || isGuideChat(s)) return false;
    if (onlyRequest(s)) return false;
    const l = sentLang(s);
    if (l && l !== lang) return false;
    if (strict && !mixed) {
      if (bestOverlap(s, theirs) < 0.6) return false;
      for (const n of numbersOf(s)) if (!theirAll.includes(n)) return false;
    }
    return true;
  };
  // The model's sentences are kept as written when they are the person's (numbers and words); only a sentence that
  // is an accusation, a request, the ask, in another language, or not theirs is dropped.
  const modelSentences = sentences(model.trim());
  const keepable = (x: string) => {
    if (isAccusation(x) || isPureHedge(x) || toGuide(x) || isGuideChat(x)) return false;
    if (askText && bestOverlap(askText, [x]) >= 0.7 && bestOverlap(x, [askText]) >= 0.7) return false;
    if (onlyRequest(x)) return false;
    const l = sentLang(x);
    if (l && l !== lang) return false;
    return mixed || ownedBy(x, theirAll, 0.5);
  };
  const keptModel = modelSentences.filter(keepable);
  if (keptModel.length) return { text: keptModel.join(' '), changed: keptModel.length === modelSentences.length ? null : 'personalWhy cut to the sentences that are theirs' };
  // Rebuilt from their own sentences, not the model's.
  // Whole sentences only: never raw fragments joined together.
  const rebuilt = theirs.filter((s) => WORDS(s).length >= 4 && goodSentence(s, false));
  const text = rebuilt.join(' ');
  const capped = WORDS(text).length > 90 ? WORDS(text).slice(0, 90).join(' ') : text;
  return { text: capped, changed: model.trim() ? (capped ? 'personalWhy rebuilt from their sentences' : 'personalWhy emptied') : capped ? 'personalWhy filled from their sentences' : null };
}

/** ask: only requests; filled from their words when empty. */
/**
 * Whether a sentence is made of the person's own numbers and words: every number (by value) is one
 * they wrote, and most content words (by stem, near matches allowed) are theirs.
 */
export function ownedBy(sentence: string, their: string, share = 0.7): boolean {
  const digits = (x: string) => (x.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, '').replace(/\.$/, ''));
  const theirNums = new Set(digits(their));
  if (digits(sentence).some((n) => !theirNums.has(n))) return false;
  const mine = [...new Set(contentStems(sentence))];
  if (!mine.length) return true;
  const theirs = [...new Set(contentStems(their))];
  const has = (w: string) => theirs.some((o) => o === w || (Math.min(o.length, w.length) >= 4 && (o.startsWith(w.slice(0, Math.max(3, w.length - 1))) || w.startsWith(o.slice(0, Math.max(3, o.length - 1))))) || (w.length >= 5 && lev(o, w) <= 2));
  return mine.filter(has).length / mine.length >= share;
}

/**
 * ask: the model's ask is kept as written. A sentence is cut only when it is neither a request nor
 * theirs, or is an accusation, or says "you" where they never did; an empty ask is filled from their words.
 */
export function repairAsk(model: string, ctx: HandoffCtx): { text: string; changed: string | null } {
  // A decline is never the ask.
  const m = isPureHedge(model.trim()) ? '' : model.trim();
  const their = ctx.ownTurns.join(' ');
  const drift = /\b(you|your|yours)\b/i.test(m) && !/\b(you|your|yours|usted|ustedes)\b/i.test(their);
  if (m && !drift) {
    const keep = sentences(m).filter((s) => !isAccusation(s) && !isGuideChat(s) && (looksLikeRequest(s) || ownedBy(s, their)));
    // A model ask with no request in it at all (a complaint) gives way to the request they stated, if they stated one.
    if (keep.length && (keep.some((x) => looksLikeRequest(x)) || !askFromTheirWords(ctx.messages))) {
      const text = keep.join(' ');
      return { text, changed: text === m ? null : 'ask cut to the sentences that are requests or theirs' };
    }
  }
  const filled = askFromTheirWords(ctx.messages);
  // Their words are a bare pronoun ("reopen it"): the model's ask names the thing, so it stays unless it is an accusation or says "you" they never did.
  if (m && !drift && filled && WORDS(filled).length <= 4 && /\b(it|them|that|this|those|these|lo|la|los|las|eso|esto)\W*$/i.test(filled) && !isAccusation(m)) return { text: m, changed: null };
  return { text: drift && !filled ? m : filled, changed: filled ? (m ? 'ask replaced from their words' : 'ask filled from their words') : null };
}

/** Whether the label must be tried again, and why. */
export function labelFault(block: InterviewResult, ctx: HandoffCtx): string | null {
  const their = ctx.ownTurns.join(' ');
  const l = latestLanguage(ctx.ownTurns);
  const mixed = ctx.ownTurns.some((t) => turnLanguage(t) === 'es') && ctx.ownTurns.some((t) => turnLanguage(t) === 'en');
  return issueFault(block.issue, { their, lang: l, mixed });
}

/**
 * Applies every payload rule except a label retry (the turn does that): the
 * label falls back to the needs check's noun phrase, then to the first
 * eight words of the label with a person's name or accusation removed.
 */
export function repairHandoff(block: InterviewResult, ctx: HandoffCtx): Repaired {
  const changes: string[] = [];
  const lang = latestLanguage(ctx.ownTurns);
  const their = ctx.ownTurns.join(' ');
  const mixed = ctx.ownTurns.some((t) => turnLanguage(t) === 'es') && ctx.ownTurns.some((t) => turnLanguage(t) === 'en');
  let issue = block.issue;
  if (issueFault(issue, { their, lang, mixed })) {
    // The hand-off model's own short form of the topic comes first: it names the topic the same way for either side.
    const short = (ctx.issueShort ?? '').trim();
    const shortOk = Boolean(short) && short.split(/\s+/).length <= 6 && !issueFault(short, { their, lang, mixed });
    const alt = shortOk ? short : (ctx.needsIssues ?? []).find((i) => !issueFault(i, { their, lang, mixed }));
    if (alt) { issue = alt; changes.push(`issue replaced by ${shortOk ? 'the hand-off model\'s short form' : 'the needs check\'s'} "${alt}"`); }
    else {
      // Last resort: the label without any named person, if that is still a valid label; else "this issue". Never a category, which depends on the side they take.
      let cleaned = issue;
      for (const p of namedPeople(their)) cleaned = cleaned.replace(new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), ' ');
      cleaned = cleaned.replace(new RegExp(`\\b(?:${TITLE})\\b`, 'gu'), ' ').replace(/\s+/g, ' ').trim();
      // Their own label cut to the limit at a word that can end a noun phrase (never a category, which depends on the side they take).
      const trimmed = (text: string): string => {
        const w = text.split(/\s+/).filter(Boolean).slice(0, 6);
        while (w.length > 1 && /^(a|an|the|of|to|in|at|on|by|for|and|or|with|near|next|from|el|la|los|las|de|del|en|y|a|con|para)$/i.test(w[w.length - 1])) w.pop();
        return w.join(' ');
      };
      const cut = trimmed(cleaned);
      if (cleaned && !issueFault(cleaned, { their, lang, mixed })) issue = cleaned;
      else if (cut && !issueFault(cut, { their, lang, mixed })) issue = cut;
      else issue = lang === 'es' ? 'este asunto' : 'this issue';
      changes.push(`issue still failing after retry, replaced by "${issue}"`);
    }
  }
  const ask = repairAsk(block.ask, ctx);
  if (ask.changed) changes.push(ask.changed);
  const why = repairPersonalWhy(block.personalWhy, ctx, lang, mixed, ask.text || block.ask);
  if (why.changed) changes.push(why.changed);
  return {
    block: { ...block, issue, ask: ask.text, personalWhy: why.text, suggestedTone: why.text ? (block.suggestedTone === 'professional' ? 'personal' : block.suggestedTone) : 'professional' },
    changes,
  };
}

/** The hand-off block as the text the page parses. */
export function renderHandoff(b: InterviewResult): string {
  return '```json\n' + JSON.stringify({ ready: true, issue: b.issue, issueCategory: b.issueCategory, ask: b.ask, personalWhy: b.personalWhy, suggestedTone: b.suggestedTone }, null, 2) + '\n```';
}

