/**
 * The last-resort question generator. Builds a concrete question from the
 * nouns and relations in the person's own answers, using the guide
 * definition's templates for the planned piece (English and Spanish). Every
 * candidate runs through the same validators as a model question; the first
 * that passes is the question. Used when the model fails twice, and for the
 * fixed write-it question, so it never needs a model.
 */
import { validAck } from './ack';
import { hasFirstPersonSituation, hasSpecifics } from './detectors';
import { RELATIONS } from './specifics';
import { ES_STOP, STOP } from './text';
import { validateQuestion } from './validate';
import type { GuideCtx, GuideDef, Lang, QuestionPlan, State, Template } from './types';

/** A short noun phrase the judge returned in their words, safe to put back to them: it opens with a determiner and has no clause. */
const NOUN_PHRASE = /^(the|their|his|her|my|our|your|these|those|a|an|el|la|los|las|su|sus)\s+[\p{L}'-]+(?:\s+[\p{L}'-]+){0,3}$/iu;
const CLAUSE_WORDS = /\b(is|are|was|were|has|have|had|do|does|did|will|would|can|could|break|breaks|work|works|that|who|which|because|they|he|she|it|we|to|not)\b|\w{3,}ed\b/i;
/** The judge's phrase when it is a plain noun phrase with no verb in it ("the vans"); a clause ("her copay jumped to two-ten") is not. */
export const cleanPhrase = (about: string | null | undefined): string | null => (about && NOUN_PHRASE.test(about.trim()) && !CLAUSE_WORDS.test(about) && !PRESENT_VERBS.has(about.trim().toLowerCase().split(/\s+/)[1] ?? '') ? about.trim() : null);

/** A subject that names nothing in particular. */
const GENERIC_SUBJECT = /^(the |these |those |all |todo |todos |las |los |la |el )?(costs?|prices?|things?|everything|stuff|it|this|that|money|economy|costos?|precios?|cosas?|todo|dinero)$/i;

/** The context holds a plain noun phrase of theirs to build a slot question on. */
export const hasAnchor = (ctx: GuideCtx): boolean => !!ctx.subject && !GENERIC_SUBJECT.test(ctx.subject.trim());

/** Words that say an issue is about what something costs them. */
const MONEYISH = /\b(rent|alquiler(es)?|renta|prices?|precios?|costs?|costos?|bills?|facturas?|groceries|comida|gas|gasolina|insurance|seguro|premiums?|tax(es)?|impuestos?|fees?|wages?|salary|sueldo|pay|paying|pago|pagar|afford|debt|deuda|loan|mortgage|hipoteca|prescriptions?|medicin\w+)\b/i;

/** "I am a mom" is who they are, not a vantage point to ask from. */
const FAMILY_ROLE = /^(mom|mother|dad|father|parent|mum|son|daughter|husband|wife|brother|sister|grand\w+|mam[aá]|pap[aá]|madre|padre)\b/i;

const CHILD_RELATION = /^(son|daughter|kid|child|baby|hij[oa]|ni[nñ][oa]|beb[eé])$/i;
const INFANT = /\b(born|newborn|baby|infant|toddler|\d+\s+(?:weeks?|months?)\s+old|reci[eé]n nacid[oa]|beb[eé]|nació|naci[oó])\b/i;

const ADJECTIVES = new Set('new old current same other only first last whole big small local many few good bad great main extra'.split(' '));
const REL_WORDS = new Set(RELATIONS.split('|').flatMap((r) => (r.includes('[') || r.includes('?') ? [] : [r])));
const PRESENT_VERBS = new Set('works needs drives means wants makes takes gets goes says lives keeps helps seems pays costs loses uses runs comes looks asks tells gives puts sees leaves believes thinks knows feels visits breaks stays starts stops tries turns wears does has is was'.split(' '));
const PEOPLE = /\b(kids|students|patients|children|workers|families|neighbors|neighbours|residents|teachers|nurses|officers|inmates|tenants|farmers|veterans|seniors|workers)\b/gi;

/** The head noun phrase of a sentence the person wrote: "the vans", "the department of corrections". Null when none is clear. */
export function nounIn(text: string, lang: Lang): string | null {
  if (lang === 'es') {
    for (const m of text.matchAll(/\b(el|la|los|las)\s+([a-záéíóúñ]{4,}(?:\s+(?:de|del)\s+[a-záéíóúñ]{3,})?)/gi)) {
      const head = m[2].split(' ')[0].toLowerCase();
      if (!ES_STOP.has(head) && !REL_WORDS.has(head)) return `${m[1].toLowerCase()} ${m[2]}`;
    }
    return null;
  }
  for (const m of text.matchAll(/\b(?:the|their|his|her|our|these|those)\s+((?:[a-z]+\s+){1,3}[a-z]+|[a-z]+)/gi)) {
    const words = m[1].toLowerCase().split(/\s+/);
    let i = 0;
    // "the new vehicles": skip an adjective to reach the head.
    if (ADJECTIVES.has(words[i]) && words.length > 1) i++;
    const head = words[i];
    if (!head || head.length < 3 || STOP.has(head) || REL_WORDS.has(head) || PRESENT_VERBS.has(head) || ADJECTIVES.has(head)) continue;
    return words[i + 1] === 'of' && words[i + 2] ? `the ${head} of ${words[i + 2]}` : `the ${head}`;
  }
  const people = [...text.matchAll(PEOPLE)];
  if (people.length) return `the ${people[people.length - 1][1].toLowerCase()}`;
  // Lower-case words only: a capitalised word is a place or a name ("Sparks"), not a thing.
  const plural = [...text.matchAll(/\b([a-z]{4,}s)\b/g)].map((m) => m[1]).filter((w) => !STOP.has(w) && !/^(years|months|weeks|days|hours|times|things|dollars|people|cents|minutes)$/.test(w) && !REL_WORDS.has(w) && !PRESENT_VERBS.has(w) && !/ss$/.test(w));
  return plural.length ? `the ${plural[plural.length - 1]}` : null;
}

/** "en cuanto" + about: "el costo" becomes "al costo", "los aumentos" becomes "a los aumentos". */
const VERB_NOT_ROLE = new Set(['work', 'works', 'working']);

const aboutEs = (s: string): string => (/^el /i.test(s) ? s.replace(/^el /i, 'al ') : `a ${s}`);

function fill(t: Template, ctx: GuideCtx, state: State, plan: QuestionPlan, noun: string | null): string | null {
  const needs = t.needs ?? [];
  const role = state.specifics.roles.find((r) => r.length >= 3 && !VERB_NOT_ROLE.has(r) && !FAMILY_ROLE.test(r)) ?? null;
  if (needs.includes('relation') && !state.relation) return null;
  if (needs.includes('subject') && !ctx.subject) return null;
  // A change question aimed at a baby ("What would paid leave change for your daughter?" when she is three months old) asks the impossible.
  if (needs.includes('relation') && CHILD_RELATION.test(state.relation ?? '') && INFANT.test(state.answers.join(' '))) return null;
  if (needs.includes('role') && !role) return null;
  // A subject too thin to build a question on ("costs", "everything") is no anchor: the piece is skipped, never asked as a stock line.
  if (needs.includes('anchor') && !hasAnchor(ctx)) return null;
  // A cost question only for an issue that is about money in their own words (rent, prices, bills), never "school funding".
  if (needs.includes('money') && !MONEYISH.test(`${ctx.subject ?? ''} ${state.answers.join(' ')}`)) return null;
  const phrase = cleanPhrase(plan.about);
  if (needs.includes('phrase') && !phrase) return null;
  if (needs.includes('self') && !(role || state.answers.some(hasFirstPersonSituation))) return null;
  const es = ctx.lang === 'es';
  const subject = ctx.subject ?? (es ? 'este tema' : 'this');
  // A question must hold something of THEIRS: their noun, their relation or their role. Only a relation question may fall back to the policy phrase for its noun.
  const needsNoun = /\{noun\}/.test(t.text[ctx.lang]);
  if (needsNoun && !noun && !needs.includes('relation')) return null;
  return t.text[ctx.lang]
    // Verb agreement with a plural phrase of theirs ("rent increases" have, "rent" has).
    .replace(/\{has\}/g, (/[^s]s$|[^aeiou]es$/i.test((ctx.subject ?? '').trim()) && !/(ss|us|is|as|os)$/i.test((ctx.subject ?? '').trim()) ? (es ? 'han' : 'have') : es ? 'ha' : 'has'))
    .replace(/\{relation\}/g, state.relation ?? '')
    .replace(/\{role\}/g, role ?? '')
    .replace(/\{phrase\}/g, phrase ?? '')
    .replace(/\{noun\}/g, noun ?? subject)
    .replace(/\{subject\}/g, subject)
    .replace(/\{about\}/g, es ? aboutEs(subject) : subject);
}

/** The first template for the plan that passes every validator, or null. */
export function generateQuestion(def: GuideDef, ctx: GuideCtx, plan: QuestionPlan, state: State, echoOk = false): string | null {
  const piece = def.pieces.find((p) => p.id === plan.piece);
  if (!piece) return null;
  let noun: string | null = cleanPhrase(plan.about);
  for (let i = state.answers.length - 1; i >= 0 && !noun; i--) noun = nounIn(state.answers[i], ctx.lang);
  // Templates built on the judge's phrase come first (they name something of THEIRS); the plain forms follow. Which phrase form is used rotates with the number of questions asked, so two questions in a row do not read alike.
  const order = [...piece.templates].sort((a, b) => Number(!!b.needs?.includes('phrase')) - Number(!!a.needs?.includes('phrase')));
  const phrased = order.filter((t) => t.needs?.includes('phrase') && (t.target === undefined || t.target === plan.target));
  if (phrased.length > 1) order.unshift(...order.splice(order.indexOf(phrased[state.counters.questions % phrased.length]), 1));
  // A detail question is built only from a noun and a verb of THEIRS ("the vans ... break down"): "How often do the vans break down?".
  if (piece.id === 'detail' && ctx.lang === 'en' && !piece.templates.length) {
    const q = slotQuestion(state.lastAnswer ?? '');
    if (q && !validateQuestion(q, { def, ctx, plan, state })) return withEcho(q, def, ctx, plan, state, echoOk);
    return null;
  }
  for (const t of order) {
    if (t.target === '@relation' ? !state.relation || plan.target !== state.relation : t.target !== undefined && t.target !== plan.target) continue;
    const text = fill(t, ctx, state, plan, noun);
    if (text && !validateQuestion(text, { def, ctx, plan, state })) return withEcho(text, def, ctx, plan, state, echoOk);
  }
  return null;
}

/**
 * When the judge's phrase is a fact of theirs (a duration, number or place) and
 * the conversation may still carry its one acknowledgement, the question opens
 * with that fact in their own words: "Every Saturday for eleven years. What
 * would library funding change for you?". The same code check as the model's
 * acknowledgement clause (validAck) decides; otherwise the plain question stands.
 */
function withEcho(q: string, def: GuideDef, ctx: GuideCtx, plan: QuestionPlan, state: State, echoOk: boolean): string {
  const a = plan.about?.trim();
  if (!echoOk || !a || !def.ack || !hasSpecifics(a) || FIRST_PERSON_PHRASE.test(a)) return q;
  const clause = a.charAt(0).toUpperCase() + a.slice(1);
  return validAck(clause, state.answers.join(' ')) ? `${clause.replace(/[.,]+$/, '')}. ${q}` : q;
}
const FIRST_PERSON_PHRASE = /\b(i|me|my|mine|we|our|yo|mi|mis)\b/i;


/** Verbs that, with a noun in front of them in the same clause, make a frequency question that is safe by construction (base form, third person). */
const SLOT_VERBS: [string, string][] = [
  ['break down', 'breaks down'], ['fail', 'fails'], ['run late', 'runs late'], ['go up', 'goes up'], ['shut down', 'shuts down'],
  ['leave', 'leaves'], ['quit', 'quits'], ['miss', 'misses'], ['close early', 'closes early'], ['get cancelled', 'gets cancelled'],
  ['get canceled', 'gets canceled'], ['stop working', 'stops working'], ['run out', 'runs out'], ['sell out', 'sells out'],
];
const VERB_ALT = SLOT_VERBS.flatMap(([b, t]) => [t, b]).join('|');
const SLOT_RE = new RegExp(`\\b(the|their|his|her|our|my)\\s+((?:[a-z]+\\s+)?[a-z]{3,})(?:\\s+(?:they|he|she|we|that|which)\\s+[a-z]+)?(?:\\s+(?:and|but)\\s+(?:they|it))?\\s+(${VERB_ALT})\\b`, 'i');

/**
 * "the vans they use break down a lot" becomes "How often do the vans break down?". It needs a noun phrase and a
 * verb the person used together in one clause; with none it returns null and the engine moves on. A bare noun
 * dropped into a fixed frame ("What is happening with the kids right now?") is never produced.
 */
export function slotQuestion(lastAnswer: string): string | null {
  const m = SLOT_RE.exec(lastAnswer);
  if (!m) return null;
  const words = m[2].toLowerCase().split(' ');
  if (words.some((w) => STOP.has(w) || PRESENT_VERBS.has(w))) return null;
  const used = m[3].toLowerCase();
  const pair = SLOT_VERBS.find(([b, t]) => b === used || t === used)!;
  const plural = /s$/.test(words[words.length - 1]) && !/(ss|us|is)$/.test(words[words.length - 1]);
  return `How often ${plural ? 'do' : 'does'} ${m[1].toLowerCase()} ${words.join(' ')} ${pair[0]}?`;
}
