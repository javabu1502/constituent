/**
 * The last-resort question generator. Builds a concrete question from the
 * nouns and relations in the person's own answers, using the guide
 * definition's templates for the planned piece (English and Spanish). Every
 * candidate runs through the same validators as a model question; the first
 * that passes is the question. Used when the model fails twice, and for the
 * fixed write-it question, so it never needs a model.
 */
import { hasFirstPersonSituation } from './detectors';
import { RELATIONS } from './specifics';
import { ES_STOP, STOP } from './text';
import { validateQuestion } from './validate';
import type { GuideCtx, GuideDef, Lang, QuestionPlan, State, Template } from './types';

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
  const plural = [...text.matchAll(/\b([a-z]{4,}s)\b/g)].map((m) => m[1]).filter((w) => !STOP.has(w) && !REL_WORDS.has(w) && !PRESENT_VERBS.has(w) && !/ss$/.test(w));
  return plural.length ? `the ${plural[plural.length - 1]}` : null;
}

/** "en cuanto" + about: "el costo" becomes "al costo", "los aumentos" becomes "a los aumentos". */
const VERB_NOT_ROLE = new Set(['work', 'works', 'working']);

const aboutEs = (s: string): string => (/^el /i.test(s) ? s.replace(/^el /i, 'al ') : `a ${s}`);

function fill(t: Template, ctx: GuideCtx, state: State, noun: string | null): string | null {
  const needs = t.needs ?? [];
  const role = state.specifics.roles.find((r) => r.length >= 3 && !VERB_NOT_ROLE.has(r)) ?? null;
  if (needs.includes('relation') && !state.relation) return null;
  if (needs.includes('role') && !role) return null;
  if (needs.includes('self') && !(role || state.answers.some(hasFirstPersonSituation))) return null;
  const es = ctx.lang === 'es';
  const subject = ctx.subject ?? (es ? 'este tema' : 'this');
  // A question must hold something of THEIRS: their noun, their relation or their role. Only a relation question may fall back to the policy phrase for its noun.
  const needsNoun = /\{noun\}/.test(t.text[ctx.lang]);
  if (needsNoun && !noun && !needs.includes('relation')) return null;
  return t.text[ctx.lang]
    .replace(/\{relation\}/g, state.relation ?? '')
    .replace(/\{role\}/g, role ?? '')
    .replace(/\{noun\}/g, noun ?? subject)
    .replace(/\{subject\}/g, subject)
    .replace(/\{about\}/g, es ? aboutEs(subject) : subject);
}

/** The first template for the plan that passes every validator, or null. */
export function generateQuestion(def: GuideDef, ctx: GuideCtx, plan: QuestionPlan, state: State): string | null {
  const piece = def.pieces.find((p) => p.id === plan.piece);
  if (!piece) return null;
  let noun: string | null = plan.about ?? null;
  for (let i = state.answers.length - 1; i >= 0 && !noun; i--) noun = nounIn(state.answers[i], ctx.lang);
  for (const t of piece.templates) {
    if (t.target === '@relation' ? !state.relation || plan.target !== state.relation : t.target !== undefined && t.target !== plan.target) continue;
    const text = fill(t, ctx, state, noun);
    if (text && !validateQuestion(text, { def, ctx, plan, state })) return text;
  }
  return null;
}
