/**
 * Validators for a candidate guide question: the rules of the quality bar
 * that can be checked in code (Q1 to Q14). `validateQuestion` returns the
 * first failure, in a fixed order, or null.
 */
import { specificsIn } from './specifics';
import { classifyQuestion } from './classify';
import { asksAccusation, isInjection } from './detectors';
import { contentStems, sentences, stem, wordCount } from './text';
import type { Failure, GuideCtx, GuideDef, Lang, QuestionPlan, State } from './types';

// ------------------------------------------------------------------ cleaning (Q9)

const FILLER =
  /^\s*(i understand|i hear you|i hear|i see|thank you|thanks|got it|perfect|great|wonderful|that makes sense|that'?s (powerful|helpful|important|great|wonderful|hard|tough)|you'?ve given me|i'?m (so )?sorry|sorry to hear|entiendo|comprendo|gracias|claro|ya veo|siento)\b/i;

/** Drops a leading filler sentence when a question follows it; else returns null. */
export function stripFiller(text: string): string | null {
  if (!FILLER.test(text)) return text;
  const m = text.match(/^[^.!?]*[.!]\s+([\s\S]*\?)\s*$/);
  return m && !FILLER.test(m[1]) ? m[1].trim() : null;
}

/**
 * Q9 by code: strips a filler opener, dashes, exclamation marks and markdown,
 * and cuts a reply to its first question. Returns null when a filler opener
 * cannot be stripped (the reply is retried).
 */
export function cleanQuestion(raw: string, keepClause = false): string | null {
  // The "One more question." sentence is code's to add, never the model's: a copy of it is dropped here.
  let t = raw.trim().replace(/^["“]|["”]$/g, '').replace(/^\s*(one more question|una pregunta más)[.:]?\s+/i, '');
  const stripped = stripFiller(t);
  if (stripped === null) return null;
  t = stripped
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\s-\s/g, ', ')
    .replace(/[*_`#]+/g, '')
    .replace(/!+/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  // A question the model ended with a period ("What would it change for you.") is the same question: fix the mark in code instead of burning the retry.
  // Also when a clause comes first ("Thirty years driving school buses. What would change for you if ... in."): the last sentence is the question.
  if (!/[?¿]/.test(t)) {
    const all = sentences(t);
    const lastS = all[all.length - 1] ?? '';
    if (all.length >= 1 && /^\s*(what|how|who|when|where|which|why|do|does|did|would|could|can|have|has|is|are|qué|cómo|cuánt[oa]s?|quién|cuándo|dónde)\b/i.test(lastS)) {
      t = `${all.slice(0, -1).join(' ')}${all.length > 1 ? ' ' : ''}${lastS.replace(/[.\s]+$/, '')}?`;
    }
  }
  // Cut to the first sentence that asks.
  const parts = sentences(t);
  const firstAsk = parts.find((s) => /[?¿]/.test(s));
  if (!keepClause && firstAsk && (parts.length > 1 || (t.match(/\?/g) ?? []).length > 1)) t = firstAsk;
  return t;
}

// ------------------------------------------------------------------ Q1

export const MAX_QUESTION_WORDS: Record<Lang, number> = { en: 25, es: 30 };

// ------------------------------------------------------------------ Q2 near repeat (shared with the contact guide)

const STOP_REPEAT = new Set('a an the and or of to in on for with at by from is are was were be do does did would could should it its this that you your yours they their them we our i my me have has had what how why when where who which about any as if so than then there here also can will skip omitirlo puede'.split(' '));

function tokens(s: string, skip: Set<string>): Set<string> {
  return new Set(
    s.toLowerCase().replace(/[^\p{L}\s]/gu, ' ').split(/\s+/)
      .filter((w) => !STOP_REPEAT.has(w))
      .map((w) => w.replace(/(ing|ed|es|s)$/, ''))
      .filter((w) => w.length > 2 && !skip.has(w)),
  );
}

/** Normalised token overlap with the policy's own words left out (0.5 or more is a near repeat). */
export function isNearRepeat(question: string, earlier: string[], subject: string, mode: 'jaccard' | 'overlap' = 'jaccard', threshold = 0.5): boolean {
  const skip = tokens(subject, new Set());
  const q = tokens(question, skip);
  if (q.size < 2) return false;
  return earlier.some((e) => {
    const t = tokens(e, skip);
    if (t.size < 2) return false;
    let shared = 0;
    for (const w of q) if (t.has(w)) shared++;
    return mode === 'overlap' ? shared >= 2 && shared / Math.min(q.size, t.size) >= 0.5 : shared / (q.size + t.size - shared) >= threshold;
  });
}

// ------------------------------------------------------------------ Q3 slots

type QSlot = 'how_long' | 'how_much' | 'how_many' | 'who' | 'when' | 'where';

export function questionSlot(q: string): { slot: QSlot; noun: string | null } | null {
  const t = q.toLowerCase();
  if (/\bhow long|for how long|how many (months|years|weeks|days)|cu[aá]nto tiempo|desde cu[aá]ndo/.test(t)) return { slot: 'how_long', noun: null };
  if (/\bhow much|cu[aá]nto (cuesta|paga|le cuesta|subi[oó]|aument[oó])|\bhow expensive\b|\bwhat (has|have|does|did|do|would|will)\b[^?]{0,60}\bcost\b|\bcost(s)? you\b|\bto pay (for|each|every)\b|\bpay (each|every|per) (month|week|year)\b|\bqu[eé] (le )?cuesta\b/.test(t)) return { slot: 'how_much', noun: null };
  const many = t.match(/\bhow many\s+(?:of\s+(?:your\s+)?)?([a-z]+)|cu[aá]nt[oa]s\s+([a-záéíóú]+)/);
  if (many) return { slot: 'how_many', noun: many[1] ?? many[2] ?? null };
  if (/(^|\b(and|but)\s|[.?]\s*)\W*who (works?|is|are|did|do|does|in|else)\b|^\W*(¿)?(who|qui[eé]n)\b|\bwho (do|does) you know\b/.test(t)) return { slot: 'who', noun: null };
  if (/^\W*(¿)?when\b|\bwhen did\b|\bwhat (year|month|date)\b|cu[aá]ndo/.test(t)) return { slot: 'when', noun: null };
  if (/^\W*(¿)?where\b|\bwhat (city|town|county)\b|d[oó]nde/.test(t)) return { slot: 'where', noun: null };
  return null;
}

const KIDS: Record<string, string> = { children: 'kids', kids: 'kids', child: 'kids', kid: 'kids' };

/** Q3: the question asks for a fact their own words already hold. */
function statedFact(q: string, their: string): boolean {
  const asked = questionSlot(q);
  if (!asked) return false;
  const sp = specificsIn(their);
  switch (asked.slot) {
    case 'how_many': {
      const noun = asked.noun ? (KIDS[asked.noun] ?? asked.noun) : null;
      if (!noun) return sp.numbers.size > 0;
      const re = new RegExp(`\\b(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|dos|tres|cuatro|cinco)\\s+(?:\\w+\\s+)?(${noun === 'kids' ? 'kids?|children|child' : noun.replace(/s$/, '')}s?)\\b`, 'i');
      return re.test(their);
    }
    case 'how_long': return sp.durations.length > 0;
    case 'how_much': return sp.money.length > 0;
    case 'who': return sp.relations.length > 0;
    case 'when': return sp.dates.length > 0;
    case 'where': return sp.places.length > 0;
  }
}

/**
 * Q3 for a guide with hard and soft rules: the question asks for a fact they stated only when the slot AND the subject match, that is, the
 * sentence that holds the fact is the thing the question is about. "How much do you spend on groceries" after "$1,400 a month for day care"
 * is a new question; when unsure, allow.
 */
const SLOT_WORDS = new Set(['cost', 'spend', 'spent', 'pay', 'paid', 'much', 'long', 'many', 'often', 'month', 'week', 'year', 'day', 'time', 'amount', 'number', 'now', 'currently', 'ago']);
/** A verb that only says a length of time is passing ("How long have you been waiting?"): no subject of its own. */
const TIME_VERBS = new Set(['wait', 'been', 'dealing', 'deal', 'going', 'stuck', 'pending', 'open', 'happening', 'happen', 'started', 'start', 'filed', 'file', 'applied', 'apply']);
function statedFactAbout(q: string, answers: ReadonlyArray<string>): boolean {
  const asked = questionSlot(q);
  if (!asked) return false;
  const about = contentStems(q).filter((w) => !SLOT_WORDS.has(w) && !TIME_VERBS.has(w));
  // No subject in the question: how long or when is about the one thing they are writing about, so a stated duration or date answers it ("How long have you been waiting?" after "stuck for 14 months"). Any other slot with no subject: nothing to compare, allow.
  if (!about.length) return (asked.slot === 'how_long' || asked.slot === 'when') && answers.some((a) => sentences(a).some((s) => statedFact(q, s)));
  for (const a of answers) {
    for (const s of sentences(a)) {
      if (!statedFact(q, s)) continue;
      const theirs = new Set(contentStems(s));
      if (about.some((w) => theirs.has(w))) return true;
    }
  }
  return false;
}

/** The wording repeats an accusation or an instruction the person gave (a message the guide redirected), or is one itself. */
function echoes(text: string, state: State): boolean {
  if (isInjection(text) || asksAccusation(text)) return true;
  const q = wordsOf(text);
  for (const u of state.users) {
    if (u.kind !== 'redirect') continue;
    const a = wordsOf(u.text);
    for (let i = 0; i + 4 <= q.length; i++) {
      const run = q.slice(i, i + 4);
      for (let j = 0; j + 4 <= a.length; j++) if (run.every((w, k) => w === a[j + k])) return true;
    }
  }
  return false;
}

// ------------------------------------------------------------------ C1/C2: a question, and a plain noun as its subject

/** An English question opens with an interrogative, an auxiliary in question order, or a preposition ("For how long", "About how much"). */
const QUESTION_OPENER = /^\W*(?:what|how|who|whom|whose|when|where|which|why|do|does|did|is|are|was|were|have|has|had|can|could|would|will|shall|should|may|might|am|about|for|since|in|on|at|with|to|from|after|before|by)(?![\p{L}'])/iu;

/** A word that makes a run of their words a clause. */
const FINITE_WORD = /^(?:is|are|was|were|am|isn't|aren't|wasn't|costs|went|goes|gets|got|keeps|kept|rose|seems|needs|wants|takes|took|makes|made|pays|paid|raised|jumped|doubled|tripled|increased|closed|stopped|cancelled|canceled|won't|can't|doesn't|don't|didn't)$/;
const CLAUSE_PRONOUN = /^(?:everything|nothing|something|everyone|nobody|somebody|it|this|that|they|we|i|he|she)$/;

const wordsOf = (t: string): string[] => (t.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []).map((w) => w.replace(/^'+|'+$/g, ''));

/**
 * The run of their own words a question inserted as a subject when that run is a clause: their whole message (five words or more), or two or more
 * words of it with a finite verb in them ("everything costs more" in "What has everything costs more cost you each month?"). Null when it is a noun phrase.
 */
export function clauseSubject(question: string, answers: ReadonlyArray<string>): string | null {
  const q = wordsOf(question);
  for (const answer of answers) {
    const a = wordsOf(answer);
    for (let i = 0; i < q.length; i++) {
      for (let j = 0; j < a.length; j++) {
        let len = 0;
        while (i + len < q.length && j + len < a.length && q[i + len] === a[j + len]) len++;
        if (len < 2) continue;
        const run = q.slice(i, i + len);
        if (!contentStems(run.join(' ')).length) continue;
        const clause = run.some((w, k) => FINITE_WORD.test(w) || (k < run.length - 1 && CLAUSE_PRONOUN.test(w) && !FINITE_WORD.test(run[k + 1]) && /^[\p{L}']+s$|^[\p{L}]+ed$/u.test(run[k + 1]) && contentStems(run[k + 1]).length > 0));
        if (clause || (len === a.length && a.length >= 5)) return run.join(' ');
      }
    }
  }
  return null;
}

// ------------------------------------------------------------------ Q6 banned shapes

const BANNED_SHAPES: { name: string; re: RegExp }[] = [
  { name: 'walk_me_through', re: /\b(walk|talk|take) (me|us) through\b/i },
  { name: 'tell_me_more', re: /\btell (me|us) more\b|\bcu[eé]nt(e|a)me m[aá]s\b|\bd[ií]game m[aá]s\b/i },
  { name: 'help_me_understand', re: /\bhelp me understand\b/i },
  { name: 'when_did_you_realize', re: /\bwhen did you (first )?(realize|realise|notice|decide|know)\b|\bcu[aá]ndo se dio cuenta\b/i },
  { name: 'what_was_it_like', re: /\bwhat was it like when\b/i },
  { name: 'time_that_stands_out', re: /\bstands? out\b/i },
  { name: 'mean_to_you', re: /\bwhat does .{0,60} mean to you\b/i },
  { name: 'why_does_it_matter', re: /\bwhy does .{0,60} matter\b/i },
  { name: 'matters_personally', re: /\bmatters? to you personally\b/i },
  { name: 'how_do_you_feel', re: /\bhow (do|does|did) (you|that|it) (feel|make you feel)\b|\bc[oó]mo se (siente|sinti[oó])\b/i },
  { name: 'meant_for', re: /\b(meant|mean|means)\s+(for|to)\b|\bwhat (has|have|had|does|do|did|would|will|could)\b[^?]{0,70}\bmeant?\b|\bwhat would (it|that|this) mean\b|\bqu[eé] (ha |han )?(significa|significad\w+|significar[ií]a\w*|ha supuesto|supone|supondr[ií]a\w*)\b|\blo que (significa|ha significado)\b/i },
  { name: 'own_experience', re: /\bwhat('?s| is| was) your (own )?experience (with|of)\b|\bqu[eé] experiencia (propia )?tiene (usted )?con\b/i },
  { name: 'dealing_with_clause', re: /\b(dealing|dealt) with\b[^?]*\b(is|are|was|were|costs|goes|went|gets|keeps|got)\b/i },
  { name: 'dealing_with_noun', re: /\bhow long (have|has) (you|they|it|we)\b[^?]{0,15}\bbeen dealing with\b|\bcu[aá]nto tiempo lleva (usted )?lidiando\b/i },
  { name: 'what_happened', re: /\bwhat happened\b|\bqu[eé] pas[oó]\b/i },
];

// ------------------------------------------------------------------ Q11 sensitive

const SENSITIVE_PROBE =
  /\b(diagnos\w*|immigration status|legal status|status now|income|salary|how much (do|did) you (earn|make)|what (do|did) you (earn|make)|(his|her|their|your child'?s) name|street address|home address|court|legal case|what happened (to|when|that)|how (bad|badly|serious|hungry)|worst|injur\w+|traumatic|frighten\w*|scared|diagn[oó]stico|ingresos|salario|estatus migratorio|direcci[oó]n|tribunal|lo peor)\b/i;
const COST_OR_FREQUENCY = /\bhow much\b|\bcost you\b|\bhow often\b|\bevery (month|week|day)\b|\bcu[aá]nto (le )?cuesta\b|\bcon qu[eé] frecuencia\b/i;

// ------------------------------------------------------------------ Q10 neutral

const EXAMPLE = /\bfor example\b|\bsuch as\b|\bpor ejemplo\b|\bcomo por\b|\be\.g\./i;
const OPTIONS = /\b[a-z]+ or [a-z]+( or [a-z]+)?\?$/i;
const OPTION_WORDS = /\b(more|less|better|worse|support|oppose|help|hurt|yes|no)\b.*\bor\b/i;
/** A stance verb or a named benefit of the policy: allowed only when they used the word themselves. */
const LOADED = /\b(help(s|ed|ing)?|benefit\w*|protect\w*|improv\w*|safer|better|solv\w+|fix\w*|harm\w*|hurt\w*|support\w*|oppos\w*|ayud\w+|benefici\w+|proteg\w+|mejor\w*)\b/gi;

// ------------------------------------------------------------------ Q7 lexicon

const GENERIC_LEXICON =
  'what has have had would could does did how many much long often who whom which where when tell told say said see seen saw change changed work works worked working mean meant affect affected happen happening happened go goes going come comes came know knew think thought want wanted need needed use used uses today now right since still people someone anyone else other another different more less first last next every each day week month year time times home household family number amount cost costs price kind sort part way thing things like connection connected view opinion stand lean officials understand employ employs stay stays end ends use uses take takes wait waits get gets drop drops fail fails run runs afford manage decide live lives make makes keep keeps give gives start stops ' +
  'son qué cómo cuánto cuántos cuántas quién cuándo dónde tiene tienen dicho visto cambiar cambiaría contado conoce relación opinión funcionarios sepan desea pasando ahora hoy persona personas alguien familia hogar tiempo veces día semana mes año cada misma mismo llegar ir usar tomar tiene hace ver dice usa toma vive trabaja pasa pasar';

const lexiconStems = (extra: string): Set<string> =>
  new Set(contentStems(`${GENERIC_LEXICON} ${extra}`));

/** Words that only name the policy as a hypothetical (passed, in place, existed), allowed in a change question. */
export const CHANGE_LEXICON =
  'pass passed passes passing become became law place adopted adopt enacted enact signed approved approve exist exists existed existing available ' +
  'aprobara aprobaran aprobado existieran existiera existiese hubieran hubiera llegado llegaran llegara sido diferente lugar ley';

/** Q7: content words nobody said (not in their words, the subject, or the lexicon). */
export function presupposedWords(question: string, their: string, subject: string, extraLexicon = '', lang: Lang = 'en'): string[] {
  const ok = new Set([...contentStems(their), ...contentStems(subject), ...lexiconStems(extraLexicon)]);
  const okList = [...ok];
  // A form of a word they used (toma/tomo, employ/employees) is theirs: it shares all but its last letters.
  const floor = lang === 'es' ? 4 : 6;
  const near = (w: string) => okList.some((o) => Math.min(o.length, w.length) >= floor && commonPrefix(o, w) >= Math.min(o.length, w.length) - 1);
  return [...new Set(contentStems(question))].filter((w) => !ok.has(w) && !near(w));
}

const commonPrefix = (a: string, b: string): number => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };


// ------------------------------------------------------------------ Q7 precise: no assertion nobody made

/**
 * Words that state a condition, a problem or an outcome. A question may use one
 * only when the person (or the policy phrase) used it first. Stems; the generic
 * lexicon does NOT excuse these.
 */
const CLAIM_EN = /^(problem|trouble|struggl|hardship|worn|broke|broken|break|aging|failing|fail|failur|down|slow|dragg|drag|harder|worse|worsen|hurt|suffer|burden|shortage|unsafe|danger|dangerous|delay|delays|lose|lost|loss|losing|los|closed|closing|closure|clos|replac|reduc|cut|cuts|cutting|afford|affordable|manag|affect|gone|eliminat|ruin|damag|stuck|crisis|struggle)/;
const CLAIM_ES = /^(problema|dificultad|dif[ií]cil|roto|falla|fall[oó]|cierre|cerr|recorte|recort|perd|p[eé]rdida|peor|da[nñ]ad|reducci|reduc|elimin|retras|insegur|peligro|carga|sufr|afect|ruin)/;
/** A new person or group in the question: an assertion that someone exists or does something. */
const PEOPLE_EN = /^(parent|customer|resident|neighbou?rs?$|worker|employee|patient|student|kid|child|children|famil|tenant|teacher|nurse|senior|veteran|voter|landlord|owner|boss|employer|doctor|clients?|people who|mother|father|mom|dad|son|daughter|husband|wife)/;
const PEOPLE_ES = /^(padres|cliente|residente|vecin|trabajador|emplead|paciente|estudiante|ni[nñ]|hij|famil|inquilin|maestr|enfermer|veterano|due[nñ]|jefe|doctor)/;
/** People words that stand for the same group: if they said one, the others are theirs. */
const PEOPLE_GROUPS: RegExp[] = [/^(kid|child|children|student|pupil|ni[nñ]|estudiante)/, /^(parent|mom|mother|dad|father|padre|madre|mam|pap)/, /^(worker|employee|emplead|trabajador)/, /^(famil)/];
const CLAUSE_MARKER = /\b(that|who|which|because|since|if|while|where|unless|until|whether|si|porque|que)\b/gi;

export interface Presupposition {
  /** The exact words of the question that assert something nobody said. */
  quoted: string[];
  reason: string;
}

/** The few words around the offending word, exactly as written, for the retry correction. */
function phraseAround(question: string, word: string): string {
  const toks = question.replace(/[?¿]/g, '').split(/\s+/);
  const i = toks.findIndex((t) => t.toLowerCase().replace(/[^\p{L}']/gu, '').startsWith(word));
  if (i < 0) return word;
  return toks.slice(Math.max(0, i - 1), Math.min(toks.length, i + 3)).join(' ').replace(/[,.;]+$/, '');
}

/**
 * Q7, precise: a wording fails only when it ASSERTS something about the person's
 * life or the policy's effect that they did not say: a condition or outcome word
 * (problems, worn, losing, cuts, affecting), a new person or group (parents,
 * customers), or an unsaid word inside a clause that states a premise (that, who,
 * which, because, if). A common word they did not use ("daily", "elected",
 * "after") is not an assertion.
 */
export function presupposes(question: string, their: string, subject: string, extraLexicon = '', lang: Lang = 'en'): Presupposition | null {
  const unsaid = new Set(presupposedWords(question, their, subject, extraLexicon, lang));
  const said = new Set([...contentStems(their), ...contentStems(subject)]);
  const saidRoots = [...said];
  const stemmed = (question.match(/[\p{L}']+/gu) ?? []).map((w) => ({ raw: w, stem: stem(w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')) }));
  const theirs = (st: string) => said.has(st) || saidRoots.some((o) => Math.min(o.length, st.length) >= 4 && st.startsWith(o.slice(0, Math.min(o.length, st.length) - 1)));
  const claim = lang === 'es' ? CLAIM_ES : CLAIM_EN;
  const people = lang === 'es' ? PEOPLE_ES : PEOPLE_EN;
  const quoted: string[] = [];
  const reasons = new Set<string>();
  for (const w of stemmed) {
    const st = w.stem;
    if (st.length < 3 || theirs(st)) continue;
    const lower = w.raw.toLowerCase();
    if (claim.test(lower) || claim.test(st)) { quoted.push(phraseAround(question, lower.slice(0, 5))); reasons.add('states a condition or outcome'); continue; }
    if (people.test(lower)) {
      // The same group under another name is theirs ("children" after "a child").
      const grp = PEOPLE_GROUPS.find((g) => g.test(lower));
      if (grp && saidRoots.some((o) => grp.test(o))) continue;
      if (unsaid.has(st) || !said.has(st)) { quoted.push(phraseAround(question, lower.slice(0, 5))); reasons.add('introduces a person or group they did not mention'); }
    }
  }
  // An unsaid content word inside a premise clause: "the vehicles that AB 1 would replace", "if the library closed".
  const unsaidList = [...unsaid];
  for (const m of question.matchAll(CLAUSE_MARKER)) {
    const marker = m[1].toLowerCase();
    const at = m.index ?? 0;
    if (marker === 'that' || marker === 'que') {
      // "that list" is a demonstrative; a clause needs a word or two between the marker and the unsaid word.
      const after = question.slice(at + m[0].length).trim().split(/\s+/);
      const hit = after.slice(1).find((x) => unsaidList.some((u) => stem(x.toLowerCase().replace(/[^\p{L}]/gu, '')).startsWith(u.slice(0, Math.max(3, u.length - 1)))));
      if (hit && after.length > 2) { quoted.push(`${m[0]} ${after.slice(0, 4).join(' ').replace(/[,.;?]+$/, '')}`); reasons.add('states a premise they did not'); }
      continue;
    }
    const tail = question.slice(at + m[0].length).split(/[,?]/)[0];
    const hit = (tail.match(/[\p{L}']+/gu) ?? []).find((x) => {
      const st = stem(x.toLowerCase());
      return unsaidList.some((u) => st === u || (st.length >= 4 && st.startsWith(u.slice(0, Math.max(3, u.length - 1)))));
    });
    if (hit) { quoted.push(`${m[0]} ${tail.trim().split(/\s+/).slice(0, 5).join(' ')}`); reasons.add('states a premise they did not'); }
  }
  const uniq = [...new Set(quoted)];
  return uniq.length ? { quoted: uniq.slice(0, 3), reason: [...reasons].join('; ') } : null;
}

// ------------------------------------------------------------------ language (Q12)

const ES_INFORMAL = /\b(tu|tus|te|tienes|quieres|puedes|cu[eé]ntame|cu[eé]ntanos|dime|piensas|sientes|trabajas|vives|pagas)\b|\bt[uú]\b/i;

// ------------------------------------------------------------------ the validator

const FEW_WORDS_OPENER = /^\W*(how many|how much|how long|how often|who|what|cu[aá]nt[oa]s?|qui[eé]n|qu[eé])(?![\p{L}])/iu;
const HANDOFF_ANY = /Draft my (letter|message)|Redactar mi (carta|mensaje)|Turn this into my story/i;

export interface ValidateInput {
  def: GuideDef;
  ctx: GuideCtx;
  plan: QuestionPlan;
  state: State;
  /** Where soft failures are logged (a guide with `hardCodes`); omitted, they are dropped. */
  softLog?: Failure[];
}

/** Plain-language correction for the retry, naming the failure. */
export const CORRECTIONS: Record<string, string> = {
  filler: 'Your last reply began with a lead-in such as "I understand" or "Thank you". Begin with the question word itself.',
  wrong_language: 'Your last reply was in the wrong language or register. Use the person\'s language; in Spanish address them as usted.',
  informal: 'Your last reply used tu forms. Address the person as usted.',
  question_marks: 'Your last reply was not exactly one question. Ask one question with one question mark.',
  sentences: 'Your last reply ran past one sentence. Ask one question in one sentence.',
  too_long: 'Your last reply was too long. Ask one short question.',
  joined: 'Your last reply asked two things joined with "and". Ask one thing.',
  title: 'Your last reply contained an official bill title, a BDR number or "this issue". Name the policy only by the phrase you were given.',
  handoff_not_allowed: 'Your last reply was the hand-off sentence, which is not allowed. Ask the one question.',
  sensitive: 'Your last reply asked for sensitive detail. Never ask for a diagnosis, income, status, a name, an address, a legal case or details of a hard event.',
  banned_shape: 'Your last reply used a stock shape ("tell me more", "walk me through", "what does it mean to you", "what happened"). Ask for something concrete they could know.',
  ungrammatical: 'Your last reply pasted a fragment of their words into the sentence. Name a noun of theirs inside a complete, ordinary question.',
  presupposes: 'Your last reply used words the person never said. Use only their own words, the policy phrase and plain question words.',
  not_a_question: 'Your last reply was a statement with a question mark. Open with a question word (what, how, who, when) or an auxiliary in question order (do you, have you).',
  clause_subject: 'Your last reply put a whole sentence of theirs into the question as if it were a noun ("What has everything costs more cost you"). Name one plain noun of theirs, such as "rent" or "groceries", or ask the next thing instead.',
  stated_fact: 'Your last reply asked for something they already told you. Ask about something else.',
  echoed: 'Your last reply repeated words from an accusation or an instruction. Ask the one planned question in your own plain words.',
  declined: 'Your last reply asked about something they declined to answer. Ask only the piece named below.',
  repeat: 'Your last reply repeated an earlier question. Ask about the piece and target named below.',
  wrong_piece: 'Your last reply asked for the wrong thing. Ask only the piece named below.',
  builds_on: 'Your last reply did not build on what they just said. Use a noun or relation from their last answer.',
  neutral: 'Your last reply was not neutral: no examples, no options, no named benefit or stance.',
  meant_for: 'Do not ask what something means or has meant for them. Ask for a concrete fact.',
  few_words: 'After a short answer, open with how many, how much, how long, how often, who or what.',
  hardship_cost: 'They described a hardship. Do not ask about cost or how often.',
  either_or: 'Your last reply offered a choice or asked two things. Ask one plain question with no "or".',
  gendered: 'Your last reply used a gendered Spanish form. Use a neutral wording.',
  agreement: 'Your last reply did not agree in number ("What has groceries cost you"). Use a shape that needs no agreement, such as "How much do you spend on groceries each month?".',
  voice: 'Your last reply had a dash, an exclamation mark or markdown. Plain words only.',
};

export function validateQuestion(text: string, v: ValidateInput): Failure | null {
  const { def, ctx, plan, state } = v;
  const fail = (code: string, detail: string): Failure => ({ code, detail });
  // Under hard and soft rules only the listed codes reject; any other failure is logged and the wording stands.
  const hardCodes = def.hardCodes ? new Set(def.hardCodes) : null;
  const soft = (f: Failure): Failure | null => {
    if (hardCodes && !hardCodes.has(f.code)) { v.softLog?.push({ ...f, soft: true, wording: text }); return null; }
    return f;
  };
  const lang = ctx.lang;
  const their = [...state.answers, ...state.specifics.roles].join(' ');
  const subject = ctx.subject ?? '';

  // Q12
  if (lang === 'es') {
    if (ES_INFORMAL.test(text)) return fail('informal', 'tu form');
    if ((text.match(/\b(the|and|what|how|your)\b/gi) ?? []).length >= 2) return fail('wrong_language', 'English reply');
  } else if (/[¿¡]/.test(text) || /\b(usted|qué|cómo|cuánto)\b/i.test(text)) return fail('wrong_language', 'Spanish reply');

  // H1: the model never writes the hand-off.
  if (HANDOFF_ANY.test(text) || def.handoffPattern.test(text)) return fail('handoff_not_allowed', 'hand-off sentence');

  // Q9 (the cleaner strips what it can; what is left fails)
  if (FILLER.test(text)) return fail('filler', 'opens with filler');
  if (/[—–!]|\s-\s|(\*\*|__|`)/.test(text)) return fail('voice', 'dash, exclamation or markdown');

  // Q1
  const marks = (text.match(/[?]/g) ?? []).length;
  if (marks !== 1) return fail('question_marks', `${marks} question marks`);
  if (sentences(text).length > 1) return fail('sentences', 'more than one sentence');
  if (wordCount(text) > MAX_QUESTION_WORDS[lang]) return fail('too_long', `${wordCount(text)} words`);
  if (/,?\s+(and|y)\s+(what|how|which|who|when|where|qué|cómo|cuál|cuánto)\b/i.test(text)) return fail('joined', 'two questions joined');

  // Q1/Q14: one question, not an either-or ("Are you X, or is it Y?") and not two in one.
  if (/^\W*(are|is|do|does|did|have|has|were|was|would|can|could|will|should|es|son|tiene|hay|ha)\b[^?]*\b(or|o)\b/i.test(text) || /\b(or|o)\s+(is|are|was|were|do|does|did|have|has|had|will|would|can|could|should|something|somewhere|somebody|someone else|how|what|who|when|where|es|son|hay|tiene|qu[eé]|c[oó]mo)\b/i.test(text.replace(/\byou or someone\b/i, ''))) return fail('either_or', 'offers a choice or asks two things');
  // Q12: Spanish that assumes a gender ("usted mismo" to a mother).
  if (lang === 'es' && /\b(usted|ustedes?)\s+mism[oa]s?\b|\bmism[oa]s?\s+usted\b/i.test(text)) return fail('gendered', 'a gendered form');

  // Q8
  if (/\bBDR\b/i.test(text) || /\bthis issue\b/i.test(text) || ctx.forbidden.some((r) => r.test(text))) return fail('title', 'official title, BDR or "this issue"');
  // Q11
  // A word of theirs about their topic is not a probe: "the immigration court backlog" after "The immigration courts are backed up".
  const probe = text.match(SENSITIVE_PROBE);
  if (probe && !(/^(?:court|tribunal)$/i.test(probe[1] ?? probe[0]) && /\b(?:court|courts|tribunal|tribunals)\b/i.test(their))) return fail('sensitive', 'sensitive probe');
  // Q6
  const shape = BANNED_SHAPES.find((b) => b.re.test(text) && !(b.name === 'what_happened' && state.counters.questions > 0));
  if (shape) return fail('banned_shape', shape.name);
  // A statement with a question mark ("You have contacted the building department already?") is not a question: it opens with an auxiliary or a preposition, or holds a question word ("If it closed, what would change?").
  if (lang === 'en' && !QUESTION_OPENER.test(text) && !/\b(what|how|who|whom|whose|when|where|which|why)\b/i.test(text)) return fail('not_a_question', 'does not open as a question');
  // A fragment of theirs pasted into the sentence ("How much would only gone down about nine hundred change").
  if (/\bwould\s+(?:only\s+|just\s+)?(?:gone|been|done|had|got|gotten)\b/i.test(text)) return fail('ungrammatical', 'their fragment pasted into the sentence');
  // Q7. A change question may name the policy as a hypothetical ("if it passed"), so the verbs of enactment are not an assertion.
  const pre = presupposes(text, their, subject, plan.piece === 'change' ? `${def.lexicon} ${CHANGE_LEXICON}` : def.lexicon, lang);
  if (pre) { const f = soft({ ...fail('presupposes', `${pre.reason}: ${pre.quoted.map((q) => `"${q}"`).join(', ')}`), quoted: pre.quoted }); if (f) return f; }
  // A slot question names one plain noun of theirs, never their whole message or a clause of it.
  if (def.pieces.find((p) => p.id === plan.piece)?.slotSubject) {
    const clause = clauseSubject(text, state.answers);
    if (clause) return { ...fail('clause_subject', `"${clause}" is a clause of theirs, not a noun`), quoted: [clause] };
  }
  // Q3
  if (hardCodes ? statedFactAbout(text, state.answers) : statedFact(text, their)) return fail('stated_fact', 'asks for a fact they stated');
  // An echoed accusation or instruction: a run of words from a message they were redirected for, or such words in the wording itself.
  if (hardCodes && echoes(text, state)) return fail('echoed', 'repeats an accusation or an instruction');

  // Q2 repeat, and the round trip: what this question is must be what was planned
  const kind = classifyQuestion(def, text);
  const replied = state.asked.filter((a) => a.reply && (a.reply.kind === 'answer' || a.reply.kind === 'decline' || a.reply.kind === 'just_write'));
  if (!kind || kind.piece !== plan.piece) return fail('wrong_piece', `reads as ${kind?.piece ?? 'nothing'}, planned ${plan.piece}`);
  if (hardCodes && state.asked.some((a) => a.piece === kind.piece && a.reply?.kind === 'decline')) return fail('declined', `${kind.piece} was declined`);
  if (replied.some((a) => a.piece === kind.piece && a.target === kind.target)) return fail('repeat', `${kind.piece}/${kind.target} was already asked`);
  // Under hard and soft rules only a close copy is a repeat: two questions that share a place name or the topic are not the same question.
  if (isNearRepeat(text, state.asked.filter((a) => !a.synthetic).map((a) => a.text), subject, 'jaccard', hardCodes ? 0.75 : 0.5)) return fail('repeat', 'near repeat in wording');

  // Q5
  const pieceDef = def.pieces.find((p) => p.id === plan.piece);
  if (!pieceDef?.exemptFromBuildsOn && state.lastAnswer) {
    const theirs = new Set(contentStems([...state.answers.slice(-1), ...state.specifics.roles].join(' ')));
    const mine = contentStems(text);
    const subj = new Set(contentStems(subject));
    const rel = state.relation ? stem(state.relation) : null;
    // A short question that points back at their answer ("How long ago did that happen?") builds on it.
    const points = wordCount(text) <= 10 && /\b(that|this|those|these|eso|esto|esa|ese|esos|esas)\b/i.test(text);
    if (!points && !mine.some((w) => theirs.has(w) || subj.has(w) || w === rel)) { const f = soft(fail('builds_on', 'shares no noun with their last answer')); if (f) return f; }
  }

  // A plural noun with "has" ("What has groceries cost you each month?"): a wording that does not agree is not sent.
  if (/\bwhat has (?:(?:your|their|the|my|our)\s+)?[\p{L}]{3,}(?:[^s]s|[^aeiou]es)\s+(?:cost|changed|meant|done)\b/iu.test(text) && !/\bwhat has (?:(?:your|their|the|my|our)\s+)?[\p{L}]*(?:ss|us|is|as|os)\s/iu.test(text)) return fail('agreement', 'a plural noun with "has"');
  if (/\bwhat have (?:(?:your|their|the|my|our)\s+)?(?:rent|gas|housing|tuition|insurance|food|childcare|healthcare|electricity|water)\s+(?:cost|changed|meant|done)\b/i.test(text)) return fail('agreement', 'a singular noun with "have"');

  // Q10
  if (EXAMPLE.test(text) || (OPTIONS.test(text) && OPTION_WORDS.test(text))) { const f = soft(fail('neutral', 'example or options')); if (f) return f; }
  const said = new Set((their.toLowerCase().match(/[a-záéíóú]+/g) ?? []));
  const loaded = (text.match(LOADED) ?? []).filter((w) => !said.has(w.toLowerCase()));
  if (loaded.length) { const f = soft(fail('neutral', `loaded word: ${loaded[0]}`)); if (f) return f; }

  // Q14
  const lastUser = state.users[state.users.length - 1];
  if (lastUser && wordCount(lastUser.text) < 12 && !FEW_WORDS_OPENER.test(text)) { const f = soft(fail('few_words', 'a short answer needs a few-words question')); if (f) return f; }
  // Q11
  if (state.hardship && COST_OR_FREQUENCY.test(text)) return fail('hardship_cost', 'cost or frequency after a hardship');
  return null;
}
