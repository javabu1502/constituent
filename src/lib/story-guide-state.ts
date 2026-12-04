/**
 * The storytelling guide, as a guide definition for the shared engine
 * (src/lib/guide-engine, docs/guide-engine.md). Data, not logic.
 *
 * Pieces, in order:
 *   role    who they are in this (usually volunteered in the first answer).
 *   moment  what happened, when: a concrete moment or situation.
 *   detail  a concrete specific about what they named; up to two, about
 *           different targets. A hardship closes it (no cost or logistics
 *           question follows a disclosure, and none probes it).
 *   now     where things stand.
 *   ask     what they want a decision-maker to understand or do. The subject
 *           is the campaign's topic phrase. When the reply is not an ask it is
 *           asked once more in other words; a decline closes it.
 *
 * The guide closes once the ask is given or declined and at least one concrete
 * specific exists. A teller who stays under about 12 words per answer but keeps
 * adding specifics gets up to 8 questions; one whose answers average under 5
 * words and add nothing gets 3; everyone else 5.
 *
 * Client-safe: no server imports. The Draft button calls `storyCanDraft`, the
 * same engine function the server plans its hand-off with (H7).
 */
import { canDraft, classifyAnswer, hasFirstPersonSituation, hasRelation, sentences, specificCount, specificsIn, wordCount, type GuideCtx, type GuideDef, type Lang, type Msg, type PieceDef, type State } from './guide-engine';
import { addedSpecific } from './campaign-guide-state';
import { CRISIS_LINE, LAST_QUESTION, USEFUL_ANSWER_STORY } from './guide-wording';
import { isAskReply, volunteeredAsk } from './story-ask';
import { ASK_QUESTION_RE } from './copy/storyteller';

/** The plain hand-off sentence. The quoted label is the real button's label (copy/storyteller.ts `turnIntoStory`). */
export const STORY_HANDOFF_EN = "I have what I need to draft your story. Press 'Turn this into my story' when you're ready. You can edit and add to it.";
export const STORY_HANDOFF_ES = "Tengo lo que necesito para redactar su historia. Pulse 'Convertir esto en mi historia' cuando quiera. Puede editarla y agregarle más.";
/** Every detector of the closing sentence (server and client) reads this: the button label is in it, in both languages. */
export const STORY_HANDOFF_PATTERN = /Turn this into my story|Convertir esto en mi historia/i;

export const STORY_NEED_MORE: Record<Lang, string> = {
  en: 'There is not enough here yet to draft from. Add a few more sentences in your own words whenever you are ready.',
  es: 'Todavía no hay suficiente para redactar. Agregue unas cuantas frases más con sus propias palabras cuando quiera.',
};
export const STORY_CONSENT: Record<Lang, string> = {
  en: "Nothing is shared until you have read your final story, chosen how you are credited, and agreed. I can't promise anything beyond that.",
  es: 'No se comparte nada hasta que usted lea su historia final, elija cómo se le acredita y esté de acuerdo. No puedo prometer nada más allá de eso.',
};

/** Questions the guide may ask: 5, 8 for a short-answer teller who keeps adding specifics, 3 for one who adds nothing. */
export const STORY_MAX_QUESTIONS = 5;
export const STORY_THIN_MAX_QUESTIONS = 8;
export const STORY_TERSE_MAX_QUESTIONS = 3;
export const STORY_TERSE_AVG_WORDS = 5;
export const STORY_SHORT_AVG_WORDS = 12;
/** The fewest of their own words a draft can be built from (the draft step refuses less); 15 once they have declined or asked to just write it. */
export const STORY_MIN_WORDS = 40;
export const STORY_MIN_WORDS_DECLINED = 15;

/** What "declined" means for the floor: they asked to just write it, declined before any question, or declined twice in a row. */
function declinedForFloor(s: State): boolean {
  if (s.counters.wroteIt) return true;
  const kinds = s.users.map((u) => u.kind);
  if (kinds[0] === 'decline') return true;
  return kinds.some((k, i) => k === 'decline' && kinds[i + 1] === 'decline');
}
export const storyMinWords = (s: State): number => (declinedForFloor(s) ? STORY_MIN_WORDS_DECLINED : STORY_MIN_WORDS);

/** Their own words: every answer, plus the story in a message that ends "just write it" (the instruction itself is not their words). */
export const tellerWords = (s: State): number =>
  s.users.reduce((n, u) => (u.kind === 'answer' ? n + u.words : u.kind === 'just_write' ? n + sentences(u.text).filter((x) => classifyAnswer(x) === 'answer').reduce((m, x) => m + wordCount(x), 0) : n), 0);

const NOW = /\b(right now|now|today|currently|at the moment|these days|still|as things are|ahora|hoy|todav[ií]a|actualmente)\b/i;
const EVENT = /\b(closed|lost|cut|raised|moved|quit|fired|laid off|sent home|had to|went|started|stopped|left|missed|waited|called|applied|found|took|paid|spent|cerr[oó]|perd[ií]|tuve que|dej[eé]|llam[eé]|pagu[eé])\b/i;

/** A concrete moment or situation: they say when, or what happened, in the first person. */
// "closed on us", "for us", "our": the teller as one of the people it happened to.
const WE_OBJECT = /\b(on|for|to|with|by) (us|me)\b|\b(we|our|nosotros|nuestr[oa]s?)\b/i;
const momentIn = (t: string): boolean => {
  const sp = specificsIn(t);
  return sp.dates.length > 0 || sp.durations.length > 0 || ((hasFirstPersonSituation(t) || WE_OBJECT.test(t)) && EVENT.test(t)) || (hasRelation(t) && EVENT.test(t));
};
// A bare one-word answer is not a role here ("expensive"): the teller says who they are in a sentence.
const roleIn = (t: string): boolean => hasRelation(t) || hasFirstPersonSituation(t) || (t.trim().split(/\s+/).length > 3 && WE_OBJECT.test(t)) || (t.trim().split(/\s+/).length > 1 && specificsIn(t).roles.length > 0);

const CHILD_RELATION = /^(daughter|son|child|children|kid|kids|baby|babies|grand\w*|niece|nephew|boy|girl|hij[oa]s?|beb[eé]|nieto|nieta)$/i;
const DETAIL_RELATION = /\byour\s+(\w+)\b.*\b(told you)\b/i;
const targetOfDetail = (text: string): string => (/seen or been told|visto|ha escuchado/i.test(text) ? 'seen' : DETAIL_RELATION.test(text) ? (DETAIL_RELATION.exec(text)?.[1].toLowerCase() ?? 'self') : 'self');

const pieces: PieceDef[] = [
  {
    id: 'role',
    required: true,
    exemptFromBuildsOn: true,
    volunteeredBy: [roleIn],
    match: [/\bconnection to\b|\bhow are you (connected|involved)\b|\brelaci[oó]n tiene usted con\b|\bc[oó]mo est[aá] usted (conectad|relacionad)/i],
    // Built from the campaign's subject, else the teller's own noun, else what they just described: a missing topic phrase never skips the piece.
    templates: [
      { needs: ['subject'], text: { en: 'What is your own connection to {subject}?', es: '¿Qué relación tiene usted con {subject}?' } },
      { needs: ['noun'], text: { en: 'What is your own connection to {noun}?', es: '¿Qué relación tiene usted con {noun}?' } },
      { text: { en: 'What is your own connection to what you just described?', es: '¿Qué relación tiene usted con lo que acaba de describir?' } },
    ],
  },
  {
    id: 'moment',
    required: true,
    exemptFromBuildsOn: true,
    volunteeredBy: [momentIn],
    // Any "when" question or "a time when" is a moment question: natural wordings such as "When did the day care close?" are recognised.
    match: [/\b(a|one)\s+(specific |particular |recent )?(time|moment)\b|\bsurgi[oó](?![\p{L}])|\bwhen (did|was|were)\b|\bwhat was going on\b|\bcu[aá]ndo (pas[oó]|empez[oó]|comenz[oó]|cerr[oó]|fue|se|ocurri[oó])(?![\p{L}])/iu],
    templates: [
      { needs: ['subject'], text: { en: 'What is a time when {subject} came up for you?', es: '¿Cuándo surgió {subject} para usted?' } },
      { needs: ['noun'], text: { en: 'What is a time when {noun} came up for you?', es: '¿Cuándo surgió {noun} para usted?' } },
      { text: { en: 'What is one time this came up for you?', es: '¿Cuándo surgió esto para usted?' } },
    ],
  },
  {
    id: 'detail',
    required: true,
    extraAsks: 1,
    noProbe: true,
    // One number is not yet a detail about the thing they named; two or more are.
    volunteeredBy: [(t) => { const sp = specificsIn(t); return sp.numbers.size >= 2 || sp.durations.length + sp.money.length + sp.counts.length + sp.dates.length >= 2; }],
    match: [],
    targetOf: targetOfDetail,
    // A relation is asked about only when it is someone who could have told them something; a child is not asked what they "told" the teller.
    targets: (s) => (s.relation && !CHILD_RELATION.test(s.relation) ? [s.relation, 'self'] : ['self', 'seen']),
    templates: [
      { target: '@relation', needs: ['relation'], text: { en: 'What has your {relation} told you about {noun}?', es: '¿Qué le ha contado su {relation} sobre {noun}?' } },
      { target: 'self', needs: ['subject'], text: { en: 'How long have you dealt with {subject}?', es: '¿Cuánto tiempo lleva usted con {subject}?' } },
      { target: 'self', needs: ['noun'], text: { en: 'How long have you dealt with {noun}?', es: '¿Cuánto tiempo lleva usted con {noun}?' } },
      { target: 'self', text: { en: 'How long has this been going on?', es: '¿Cuánto tiempo lleva esto?' } },
      { target: 'seen', needs: ['subject'], text: { en: 'What have you seen or been told about {subject}?', es: '¿Qué ha visto o qué le han contado sobre {subject}?' } },
      { target: 'seen', needs: ['noun'], text: { en: 'What have you seen or been told about {noun}?', es: '¿Qué ha visto o qué le han contado sobre {noun}?' } },
      { target: 'seen', text: { en: 'What have you seen or been told about this?', es: '¿Qué ha visto o qué le han contado sobre esto?' } },
    ],
  },
  {
    id: 'now',
    required: true,
    volunteeredBy: [(t) => NOW.test(t)],
    match: [/\bhappening with\b.*\bnow\b|\bqu[eé] est[aá] pasando con\b.*\bahora\b/i],
    templates: [
      { needs: ['subject'], text: { en: 'What is happening with {subject} now?', es: '¿Qué está pasando con {subject} ahora?' } },
      { needs: ['noun'], text: { en: 'What is happening with {noun} now?', es: '¿Qué está pasando con {noun} ahora?' } },
      { text: { en: 'What is happening with this now?', es: '¿Qué está pasando con esto ahora?' } },
    ],
  },
  {
    id: 'ask',
    required: true,
    gatesHandoff: true,
    exemptFromBuildsOn: true,
    lastPiece: true,
    fixedOnWriteIt: () => true,
    volunteeredBy: [volunteeredAsk],
    // A reply that is not an ask leaves the ask open for one more question in other words; a decline closes it.
    answerOk: isAskReply,
    match: [ASK_QUESTION_RE],
    targetOf: (t) => (/\bwould you tell\b|\bqu[eé] le dir[ií]a\b/i.test(t) ? 'again' : ''),
    targets: () => ['', 'again'],
    templates: [
      { target: '', text: { en: 'What do you want decision-makers to understand or do about {subject}?', es: '¿Qué quiere que entiendan o hagan quienes toman decisiones sobre {subject}?' } },
      { target: 'again', text: { en: 'What would you tell a legislator about {subject}?', es: '¿Qué le diría usted a un legislador sobre {subject}?' } },
    ],
  },
];

const JUDGE_RUBRIC = `You judge whether a person telling a story to an advocacy organization has told a guide enough, in their own words, for a story that three readers could each use: an organization, a legislative office and a reporter. You see the campaign, the transcript and the pieces already asked. You do not write questions.

The story is enough when (1) the teller is placeable: their role in it and roughly where they are or who they are to the topic; (2) there is a concrete moment or situation with at least one repeatable specific (a number, a date, a length of time, what happened next, what someone said); (3) where things stand now; and (4) the ask: what they want a decision-maker to understand or do, or a clear decline of it. The code decides whether (4) was asked, volunteered or declined, so you judge (1) to (3). Judge substance, not length: three short concrete answers can be enough, a long general answer is not. Count only the person's lines, never the guide's. Stop on time: a first message that already holds the role, a concrete moment and where things stand is enough with no question. A terse or nervous person (answers of 3 to 6 words) cannot give more: once their lines hold a place in the story and one concrete fact, say enough rather than keep asking. Never ask for a fact they already stated. If a hardship was disclosed, never ask for its cost or how often it happened, and never ask them to describe it: judge on what they gave. If not enough, "missing" is the most useful piece still open (role, moment, detail, now, ask) and "about" is a short noun phrase copied from their words that the next question should be about.`;

const JUDGE_EXAMPLES = `Campaign: child care costs.

Person: "I'm a mom of two and I work. child care is just too much" / "we pay about 10k a year"
{"enough": false, "missing": "now", "about": "child care", "why": "Role and a number are there; where things stand now is not."}

Person: "I'm a mom of two and I work. child care is just too much" / "we pay about 10k a year" / "I might quit my job, almost all my pay goes to it"
{"enough": true, "missing": null, "about": null, "why": "A placeable teller, a concrete number and where things stand; the code checks the ask."}

Person: "It was hard." / "Yeah."
{"enough": false, "missing": "moment", "about": null, "why": "Nothing concrete yet: no role, no moment, no specific."}

Person: "My daughter's day care closed with one week of notice and I missed nine days of work." / "I'd rather not say"
{"enough": true, "missing": null, "about": null, "why": "A concrete moment with two specifics; they declined the next question and the code does not reopen it."}`;

/** The campaign's subject in the guide's own words. */
const REDIRECT_EN = (subject: string | null): string => `This campaign is collecting stories about ${subject ?? 'this topic'}. If you would rather write to your officials about a policy, you can do that from the Contact page.`;
const REDIRECT_ES = (subject: string | null): string => `Esta campaña recopila historias sobre ${subject ?? 'este tema'}. Si prefiere escribirles a sus funcionarios sobre una política, puede hacerlo desde la página de Contacto.`;

const CONSENT_QUESTION =
  /\bwhat (happens|will happen|do you do|are you doing) (to|with) (what|my|the|this)\b|\bwho (will |can |gets to )?(see|read|view)s? (this|it|my)\b|\bis (this|my (story|information|info|words)) (shared|public|private|published)\b|\bwhat happens to my (story|words|information|info)\b|\bwhere (does|will) (this|my (story|information|info|words)) go\b|\bworried about my (information|info|privacy)\b|\bqu[eé] pasa con (lo que|mi (historia|informaci[oó]n))\b|\bqui[eé]n (va a |puede )?(ver|leer)\b/i;

export const storyGuideDef: GuideDef = {
  id: 'story',
  pieces,
  defaultPiece: 'detail',
  classifyOrder: ['ask', 'now', 'role', 'moment'],
  ceiling: (_ctx, s) => {
    const n = s.answers.length;
    const avg = n ? s.counters.answerWords / n : 0;
    const added = addedSpecific(s.answers);
    if (n >= 2 && avg < STORY_TERSE_AVG_WORDS && !added) return STORY_TERSE_MAX_QUESTIONS;
    if (n >= 1 && avg < STORY_SHORT_AVG_WORDS && added) return STORY_THIN_MAX_QUESTIONS;
    return STORY_MAX_QUESTIONS;
  },
  floors: { words: STORY_MIN_WORDS, specifics: 1 },
  minimumWords: STORY_MIN_WORDS_DECLINED,
  handoffMinWords: storyMinWords,
  ownWords: tellerWords,
  // The ask is given or declined and one concrete specific exists: the story is closed.
  closeWhen: (s) => ['asked_answered', 'volunteered', 'declined', 'no_probe'].includes(s.pieces.ask) && (specificCount(s.specifics) > 0 || s.specifics.durations.length > 0 || s.specifics.money.length > 0 || s.specifics.counts.length > 0),
  alwaysRedirect: (t) => CONSENT_QUESTION.test(t),
  lines: {
    handoff: { en: STORY_HANDOFF_EN, es: STORY_HANDOFF_ES },
    usefulAnswer: USEFUL_ANSWER_STORY,
    lastQuestion: LAST_QUESTION,
    crisis: CRISIS_LINE,
    needMore: STORY_NEED_MORE,
    redirect: (ctx, lastUserText) => (lastUserText && CONSENT_QUESTION.test(lastUserText) ? STORY_CONSENT[ctx.lang] : ctx.lang === 'es' ? REDIRECT_ES(ctx.subject) : REDIRECT_EN(ctx.subject)),
  },
  ack: true,
  redirectOnAccusation: true,
  judge: { rubric: JUDGE_RUBRIC, examples: JUDGE_EXAMPLES, minOpeningWords: 30 },
  handoffPattern: STORY_HANDOFF_PATTERN,
  // Anchored: the greeting also says "Nothing is shared until you read the final story", and must not read as a redirect.
  redirectPattern: /^(This campaign is collecting stories about|Esta campaña recopila historias sobre|Nothing is shared until you have read your final story|No se comparte nada hasta que usted lea su historia final)/i,
  lexicon: 'quiere quienes diria sobre tema historia relación momento recuerda conexión conoce experiencia entiendan hagan toman decisiones supieran tenemos stories story connection moment remember decision makers understand know stand legislator legislators lawmaker lawmakers leaders representatives thing legislador legisladores legisladora legisladoras entienda entendieran hicieran haga gustaría diría',
};

export function storyGuideCtx(opts: { lang: Lang; subject: string | null }): GuideCtx {
  return { lang: opts.lang, subject: opts.subject, flags: {}, forbidden: [] };
}

/**
 * Whether the Draft button is enabled. The same engine function the server
 * plans its hand-off with, so the button is never enabled before the rule and
 * never disabled after a hand-off (H7), and it waits for the words the draft
 * step needs.
 */
export function storyCanDraft(messages: ReadonlyArray<Msg>, opts: { lang?: Lang } = {}): boolean {
  return canDraft(storyGuideDef, storyGuideCtx({ lang: opts.lang ?? 'en', subject: null }), messages);
}
