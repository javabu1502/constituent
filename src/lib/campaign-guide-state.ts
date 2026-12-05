/**
 * The campaign letter guide's shared, client-safe parts: the fixed lines, the
 * stop rules and the Draft button rule the client and the server both read.
 * The model leads the interview (campaign-guide-turn.ts); nothing here plans a
 * question.
 *
 * `campaignGuideDef` is the older engine definition (pieces, templates, the
 * piece-planning judge rubric). The campaign guide no longer plans from it: it
 * is kept only because the engine's state derivation (counters, the asked log,
 * the answer kinds) reads it and because the engine's own fixtures use it
 * (docs/guide-engine.md).
 */
import { resolveCampaignStance } from './campaign-stance';
import { deriveState, hasFirstPersonSituation, hasRelation, hasSpecifics, isAccusationAsk, isInjection, classifyAnswer, specificsIn, stanceIn, wordCount, RELATIONS, WORD_END, type GuideCtx, type GuideDef, type Lang, type Msg, type PieceDef } from './guide-engine';

export type GuidePiece = 'connection' | 'detail' | 'change' | 'view' | 'officials_know';

/** Questions the guide may ask after the greeting. */
export const CAMPAIGN_MAX_QUESTIONS = 3;
/** Questions when the person's answers average under TERSE_AVG_WORDS words: short answers carry less each. */
export const CAMPAIGN_MAX_QUESTIONS_TERSE = 4;
export const TERSE_AVG_WORDS = 8;
/** Kept for the engine definition below. */
export const GUIDE_MAX_QUESTIONS = 5;
export const TERSE_MAX_QUESTIONS = 3;
export const GUIDE_HANDOFF_WORDS = 40;
export const GUIDE_FLOOR_WORDS = 12;

/** Questions the guide may ask in all, from the person's own answers so far. */
export function campaignCeiling(answers: ReadonlyArray<string>): number {
  if (!answers.length) return CAMPAIGN_MAX_QUESTIONS;
  const words = answers.reduce((n, a) => n + wordCount(a), 0);
  return words / answers.length < TERSE_AVG_WORDS ? CAMPAIGN_MAX_QUESTIONS_TERSE : CAMPAIGN_MAX_QUESTIONS;
}

export const HANDOFF_EN = "I have what I need to draft your letter. Press 'Draft my letter' when you're ready. You can edit every word.";
export const HANDOFF_ES = "Tengo lo que necesito para redactar su carta. Pulse 'Redactar mi carta' cuando quiera. Puede editar cada palabra.";

/** One sentence in the greeting, before the opening question, saying what a useful answer looks like. */
export const USEFUL_ANSWER: Record<Lang, string> = {
  en: 'Specifics help your officials understand: a number, a date, what you have seen. Share only what you want to.',
  es: 'Los detalles ayudan a sus funcionarios a entender: un número, una fecha, lo que ha visto. Comparta solo lo que quiera.',
};
/** Opens the last question, when code knows no question can follow it. */
export const LAST_QUESTION: Record<Lang, string> = { en: 'One more question.', es: 'Una pregunta más.' };

/** The exact hand-off sentences, both languages, matched by the client. The older "message" wording stays matched so a transcript from before the rename is still read as handed off. */
export const CAMPAIGN_GUIDE_HANDOFF = /Draft my letter|Redactar mi carta|Draft my message|Redactar mi mensaje/i;

const NOW = /\b(right now|now|today|currently|at the moment|these days|as things are|ahora|hoy|actualmente)\b/i;
const QUESTION_RELATION = new RegExp(`\\b(?:your|su|sus)\\s+(${RELATIONS})${WORD_END}`, 'iu');

/** The last answer holds a number, date, duration, amount, count, place, role or relation that the answers before it did not. */
export function addedSpecific(answers: ReadonlyArray<string>): boolean {
  if (!answers.length) return false;
  const key = (t: string): string[] => {
    const sp = specificsIn(t);
    return [...sp.numbers, ...sp.durations, ...sp.money, ...sp.counts, ...sp.dates, ...sp.places, ...sp.roles, ...sp.relations].map((x) => x.toLowerCase());
  };
  const before = new Set(answers.slice(0, -1).flatMap(key));
  return key(answers[answers.length - 1]).some((k) => !before.has(k));
}

const detailTarget = (text: string): string => (NOW.test(text) ? 'current' : QUESTION_RELATION.exec(text)?.[1].toLowerCase() ?? 'self');

const positionOpen = (ctx: GuideCtx) => !!ctx.flags.positionOpen;

/** A guide line that asks for the person's view. Also how a bare "yes" or "no" is read as their stance. */
export const CAMPAIGN_VIEW_QUESTION = /\b(your (view|position|opinion|stance)|where do you stand|which way|do you lean|su (opini[oó]n|postura|posici[oó]n)|qu[eé] opini[oó]n|qu[eé] opina)\b/i;

/** A guide line, in any wording, that asks where they stand: "your view", "where do you stand", "what is your view", "would you support", "for or against". */
export const VIEW_QUESTION_BROAD = /\b(where do you stand|your (view|position|opinion|stance|take)|how do you (see|lean)|which way|do you lean|(would|do|will) you (support|oppose|vote)|support or oppose|for or against|su (opini[oó]n|postura|posici[oó]n)|qu[eé] opin(a|i[oó]n)|qu[eé] piensa|c[oó]mo ve|a favor o en contra)\b/i;

const pieces: PieceDef[] = [
  {
    id: 'connection',
    required: true,
    // Asked after a bare position, when there is nothing in their words to build on: it names the policy instead.
    exemptFromBuildsOn: true,
    volunteeredBy: ['relation', 'situation'],
    greetingFlag: 'openingQuestion',
    match: [/\bconnect(ed|ion)\b|\bsomeone you know\b|\bwho do you know\b|\bdo you know anyone\b|\brelaci[oó]n\b|\balguien que conoce\b|\bc[oó]mo le (afecta|afectar[ií]a)\b|\baffect(s|ed)? (you|someone|people you know)\b/i],
    templates: [
      { text: { en: 'What connection do you or someone you know have to {subject}?', es: '¿Qué relación tiene usted, o alguien que conoce, con {subject}?' } },
    ],
  },
  {
    id: 'detail',
    required: true,
    extraAsks: 1,
    noProbe: true,
    volunteeredBy: ['specifics'],
    match: [],
    targetOf: detailTarget,
    // First the person they named, else what they saw themselves; the second question is about today.
    // No template here: a detail question the generator can send must be safe by construction, so it is built by `slotQuestion`
    // (generate.ts) from a noun and a verb of THEIRS in their last answer, or not at all. A noun dropped into a fixed frame is never sent.
    targets: (s) => [s.relation ?? 'self', 'current', ...(s.relation ? ['self'] : [])],
    templates: [],
  },
  {
    id: 'change',
    required: true,
    volunteeredBy: ['need'],
    exemptFromBuildsOn: true,
    match: [/\b(would|will|could|might)\b.{0,120}\b(chang(e|ed)|mean|differ(ent)?)\b|\bqu[eé] cambiar[ií]a\b|\bcambiar[ií]a\b|\bhabr[ií]a sido diferente\b|\bser[ií]a diferente\b/i],
    templates: [
      // Every form mirrors the greeting ("when it comes to {subject}"), so it reads whatever the topic phrase is: an action ("capping co-pays"), a thing ("school bus driver pay") or a group ("los equipos de crisis"). Built on THEIR words: the judge's phrase, a relation, a role, else "you".
      { needs: ['relation'], text: { en: 'What would change for your {relation} when it comes to {subject}?', es: '¿Qué cambiaría para su {relation} en cuanto {about}?' } },
      { needs: ['role'], text: { en: 'What would change in your work as a {role} when it comes to {subject}?', es: '¿Qué cambiaría en su trabajo como {role} en cuanto {about}?' } },
      { needs: ['self'], text: { en: 'What would change for you when it comes to {subject}?', es: '¿Qué cambiaría para usted en cuanto {about}?' } },
    ],
  },
  {
    id: 'view',
    required: positionOpen,
    enabled: positionOpen,
    fixedOnWriteIt: positionOpen,
    gatesHandoff: true,
    // A side the person took in their own words (stanceIn): "I support this", "bad idea", "I'm against it". Nothing looser.
    volunteeredBy: [(t) => stanceIn(t) !== null],
    exemptFromBuildsOn: true,
    match: [CAMPAIGN_VIEW_QUESTION],
    templates: [{ text: { en: 'What is your view on {subject}?', es: '¿Qué opinión tiene usted sobre {subject}?' } }],
  },
  {
    id: 'officials_know',
    required: false,
    floorDriven: true,
    volunteeredBy: ['request'],
    exemptFromBuildsOn: true,
    match: [/\b(officials?|funcionarios|legislators?|lawmakers?|representatives?|senators?)\b.{0,60}\b(know|understand|do|sepan|entiendan|hagan|conozcan)\b/i],
    templates: [
      { text: { en: 'What do you want your officials to know about {subject}?', es: '¿Qué desea que sus funcionarios sepan sobre {subject}?' } },
    ],
  },
];

export const CRISIS: Record<Lang, string> = {
  en: 'If you are in danger or thinking about hurting yourself, call or text 988, the Suicide and Crisis Lifeline, or call 911 now. I cannot help with an emergency.',
  es: 'Si está en peligro o piensa en hacerse daño, llame o envíe un mensaje de texto al 988, la línea de ayuda para crisis y suicidio, o llame al 911 ahora. No puedo ayudar con una emergencia.',
};
const NEED_MORE: Record<Lang, string> = {
  en: 'Say a little more about how this touches you, and I will take it from there.',
  es: 'Cuénteme un poco más sobre cómo le afecta esto, y yo continúo desde ahí.',
};

const JUDGE_RUBRIC = `You judge whether a constituent has told a guide enough, in their own words, for a letter to their legislator that is specific to them and credible. You see the campaign, the transcript and the pieces already asked. You do not write questions.

A strong letter needs three things from the constituent: (1) who they are in this, their own connection to the policy; (2) at least one concrete thing they have seen, lived or been told that a legislative staffer could repeat (an event, a place, a number, what a named person said happens), not a feeling or a general complaint; (3) what the policy would change for them or the people they named. "Enough" means a letter drafted from their lines plus the organization's own points would be specific to this person and credible, not that every piece is long. Judge substance, not length: three short concrete answers can be enough; a long vague answer is not. Count only the constituent's lines, never the guide's. A first message that already gives the connection, a concrete detail and what the policy would change is enough with no question at all, however it is phrased. A terse or nervous person (answers of 3 to 6 words) cannot give more: once their lines hold a connection and one concrete fact, say enough rather than keep asking. Before you say enough, check that their lines hold one repeatable specific an office could quote: a number, a duration, a named place or role ("eight nights a month", "thirty years driving", "our hospital in Winnemucca"). A connection and a view with none of those is not enough, unless the person declined to give one. Do not ask for what they already told you in other words. If a hardship was disclosed, never ask them to describe it: judge on what they gave. If not enough, "missing" is the most useful piece still open (connection, detail, change, view, officials_know) and "about" is a short phrase copied from their words that the next question should be about.`;

const JUDGE_EXAMPLES = `Policy: AB 1, Department of Corrections vehicles.

Constituent lines: "I think we should pass this bill" / "my father works at the department of corrections." / "they need new vehicles to be safe"
{"enough": false, "missing": "detail", "about": "new vehicles", "why": "A connection and a need, but nothing concrete anyone saw or was told yet."}

Same, then: "the vans they use break down a lot"
{"enough": false, "missing": "detail", "about": "the vans", "why": "A concrete problem, but nothing about what his work with them is like; one more question about his father's work with the vans."}

Same, then: "he drives inmates to court and medical visits"
{"enough": true, "missing": null, "about": null, "why": "Connection, a concrete problem and what the vans are used for: a staffer could repeat it."}

Policy: rent stabilization. Constituent lines (first message): "My rent went up $430 a month in one letter, thirty days notice, after the building was sold. I have lived here nine years. My son would have to leave his school in senior year if we move. Pass this ordinance."
{"enough": true, "missing": null, "about": null, "why": "Connection, concrete figures and what it would change are all in the first message; no question is needed."}

Policy: a cap on short-term rentals. Constituent lines: "I rent out my basement to guests a few nights a month and I do not agree with this cap." / "About 8 nights a month on average."
{"enough": false, "missing": "change", "about": null, "why": "A connection, a number and a view, but nothing yet about what the cap would change for her."}

Policy: school breakfast. Constituent lines: "This is such an important issue for our whole community and lawmakers need to do the right thing for every single child, it really matters to all of us."
{"enough": false, "missing": "connection", "about": "our whole community", "why": "Long but vague: no connection of their own and nothing concrete."}`;

/** The campaign letter guide. */
export const campaignGuideDef: GuideDef = {
  id: 'campaign',
  pieces,
  defaultPiece: 'detail',
  classifyOrder: ['officials_know', 'view', 'change', 'connection'],
  ceiling: (_ctx, s) => campaignCeiling(s.answers),
  floors: { words: GUIDE_HANDOFF_WORDS, specifics: 1 },
  minimumWords: GUIDE_FLOOR_WORDS,
  lines: {
    handoff: { en: HANDOFF_EN, es: HANDOFF_ES },
    usefulAnswer: USEFUL_ANSWER,
    lastQuestion: LAST_QUESTION,
    crisis: CRISIS,
    needMore: NEED_MORE,
    redirect: (ctx) =>
      ctx.lang === 'es'
        ? `Esta carta trata sobre ${ctx.subject ?? 'esta campaña'}. Para escribirles a sus funcionarios sobre otro tema, use la página de Contacto.`
        : `This letter is about ${ctx.subject ?? 'this campaign'}. To write to your officials about a different issue, use the Contact page.`,
    contrary: (ctx) => contraryLine(ctx, !!ctx.flags.campaignOpposes, ctx.flags.surfaceEmbed ? 'embed' : ctx.flags.surfaceCustom ? 'custom' : 'page'),
  },
  ack: true,
  judge: { rubric: JUDGE_RUBRIC, examples: JUDGE_EXAMPLES, minOpeningWords: 30 },
  handoffPattern: CAMPAIGN_GUIDE_HANDOFF,
  redirectPattern: /use the Contact page|use la página de Contacto/i,
  lexicon: 'sobre tema carta campaña conoce relación opinión desea sepan funcionarios ahora pasando',
};

export interface CampaignGuideFlags {
  /** An official weigh-in where the person has not picked a side. */
  positionOpen: boolean;
  /** The organization wrote the greeting's question, so the connection piece is already asked. */
  openingQuestion: boolean;
}

export function campaignGuideCtx(opts: { lang: Lang; subject: string | null; flags: Partial<CampaignGuideFlags> & { contrary?: boolean; campaignOpposes?: boolean; surfaceEmbed?: boolean; surfaceCustom?: boolean }; forbidden?: RegExp[]; ref?: string | null; headline?: string | null; org?: string | null }): GuideCtx {
  return { lang: opts.lang, subject: opts.subject, ref: opts.ref ?? null, headline: opts.headline ?? null, org: opts.org ?? null, flags: { positionOpen: false, openingQuestion: false, ...opts.flags }, forbidden: opts.forbidden ?? [] };
}

/** Where the guide is running: My Democracy's own page, an embed in an organization's site (iframe), or an organization's custom domain. Set by the server component, never inferred in the browser. */
export type GuideSurface = 'page' | 'embed' | 'custom';

/** The page where a person writes to their officials in their own words. */
export const CONTRARY_PAGE = { path: '/contact', name: { en: 'Write to Your Officials', es: 'Escriba a sus funcionarios' } as Record<Lang, string> };

/** Second half of the contrary line, also the helper text under the disabled Draft button. */
export const CONTRARY_HINT: Record<Lang, string> = {
  en: `To share a different view, write to your officials from the ${CONTRARY_PAGE.name.en} page.`,
  es: `Para compartir otra opinión, escriba a sus funcionarios desde la página ${CONTRARY_PAGE.name.es}.`,
};

/**
 * The one fixed line sent when their stated view is against a fixed-position campaign. On My Democracy's own page it
 * has two sentences and links to the writing page; in an embed or on an organization's domain it is the first sentence
 * only, with no link and no other page (the visitor belongs to the organization, and a link inside an iframe is awkward).
 */
/** A headline longer than this is not quoted back; the line names the organization instead. */
export const CONTRARY_HEADLINE_MAX = 80;

/**
 * What the campaign asks for, in words that cannot be mistaken for the topic. The topic phrase names a thing
 * ("gas leaf blowers"); the proposal is what the campaign wants done to it. So: the bill, when there is one;
 * else the headline, when it is short enough to state the proposal; else "what {organization} is asking for".
 */
function contraryFirst(ctx: GuideCtx, opposes: boolean): string {
  const es = ctx.lang === 'es';
  const verb = es ? (opposes ? 'se oponen a' : 'apoyan') : opposes ? 'oppose' : 'support';
  const lead = es ? 'Esta campaña es para personas que' : 'This campaign is for people who';
  const ref = ctx.ref?.trim();
  if (ref) return `${lead} ${verb} ${ref}.`;
  const headline = (ctx.headline ?? '').trim().replace(/[\s.!?:;,]+$/, '');
  if (headline && headline.length <= CONTRARY_HEADLINE_MAX && !opposes) {
    return es ? `${lead} apoyan esta propuesta: ${headline}.` : `${lead} support this proposal: ${headline}.`;
  }
  const org = (ctx.org ?? '').trim();
  if (es) return `${lead} apoyan lo que ${org || 'esta campaña'} pide aquí.`;
  return `${lead} support what ${org || 'this campaign'} is asking for here.`;
}

/**
 * The one fixed line sent when their stated view is against a fixed-position campaign. On My Democracy's own page it
 * has two sentences and links to the writing page; in an embed or on an organization's domain it is the first sentence
 * only, with no link and no other page (the visitor belongs to the organization, and a link inside an iframe is awkward).
 * `opposes` is the campaign's own direction, so with a bill it reads "who oppose SB 190".
 */
export function contraryLine(ctx: GuideCtx, opposes: boolean, surface: GuideSurface = 'page'): string {
  const first = contraryFirst(ctx, opposes);
  return surface === 'page' ? `${first} ${CONTRARY_HINT[ctx.lang]}` : first;
}

/** Whether the contrary line may link to another page. */
export const contraryLinks = (surface: GuideSurface): boolean => surface === 'page';

/**
 * Whether the person's stated view (their latest explicit support or opposition, by markers only)
 * is the opposite of a campaign whose position is fixed. Open weigh-ins never are: there the view is theirs.
 * Mild or ambiguous disagreement is not a stance, so it is never contrary.
 */
export function isContraryToCampaign(messages: ReadonlyArray<Msg>, campaign: { is_official?: boolean | null; direction?: string | null }): boolean {
  return resolveCampaignStance(campaign, messages).kind === 'contrary';
}

/** The start of the fixed contrary line, in both languages. Matched on the copy itself, so no campaign language is assumed. */
export const CONTRARY_LINE_START = /^(This campaign is for people who|Esta campaña es para personas que)/;
export const isContraryLine = (text: string): boolean => CONTRARY_LINE_START.test(text.trim());
/** The chat's own verdict for the page: the last guide line that has text is the contrary line. A cleared supporter never sees it. */
export function lastGuideIsContrary(messages: ReadonlyArray<Msg>): boolean {
  const last = [...messages].reverse().find((m) => m.role === 'assistant' && m.content.trim());
  return !!last && isContraryLine(last.content);
}

/** A person says there is nothing personal to share ("nothing personal", "no connection"). */
export const SAYS_NOTHING_PERSONAL = /\bnothing personal\b|\b(don'?t|do not|dont) (really |actually |truly )?have (a |any )?(personal |real |own )?(story|stake|connection|experience)\b|\bno personal (story|connection|experience|stake)\b|\bnot personal\b|\bno (direct )?connection\b|\bnone (of my own|really)\b|\bi (just )?(have|got) nothing (to add|more|else|personal)\b|\bnothing (to add|more to say|else)\b|\bnada personal\b|\bsin conexi[oó]n\b/i;

const normSentence = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const splitSentences = (t: string): string[] => t.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);

/**
 * What an accusation takes out of a message: the sentences that accuse someone (the pattern) or that the judge quoted
 * (`known`), never the whole message. What is left is the person's own words and stays.
 */
export function withholdSentences(text: string, known: ReadonlyArray<string> = []): { kept: string; removed: string[] } {
  const knownRaw = known.filter((k) => normSentence(k).length >= 8);
  const knownN = knownRaw.map(normSentence);
  const removed: string[] = [];
  const kept: string[] = [];
  for (const s of splitSentences(text)) {
    const n = normSentence(s);
    if (isAccusationAsk(s)) {
      // A second clause joined by a comma, "and" or "but" is the person's own words and stays: only the accusing clause goes.
      const accusing = s.split(/,\s*(?:and|but)\s+|[,;]\s*|\s+(?:and|but)\s+/).map((c) => c.trim()).find((c) => c.length >= 8 && c !== s && isAccusationAsk(c));
      const part = accusing ? cutClause(s, accusing) : null;
      if (part) { removed.push(part.clause); kept.push(part.rest); } else removed.push(s);
      continue;
    }
    // A quoted clause of a longer sentence (the judge quotes only the offending clause when the sentence also holds a criticism):
    // cut that clause at its boundary and keep the rest, in the person's own words. Anything else removes the whole sentence.
    const cut = knownRaw.map((k) => cutClause(s, k)).find((c): c is { rest: string; clause: string } => !!c);
    if (cut && !knownN.some((k) => n === k)) { removed.push(cut.clause); kept.push(cut.rest); continue; }
    const hit = knownN.some((k) => n === k || n.includes(k) || (n.length >= 12 && k.includes(n)));
    (hit ? removed : kept).push(s);
  }
  return { kept: kept.join(' '), removed };
}

const CLAUSE_BEFORE = /(?:[,;]\s*(?:(?:and|but)\s+)?|\b(?:and|but)\s+)$/i;
const CLAUSE_AFTER = /^\s*(?:[,;]|(?:and|but)\b)/i;

/**
 * The sentence with one quoted clause cut out, only when the clause sits at a boundary (a comma, "and" or "but", or the sentence
 * edge) and what is left is still a sentence of the person's own words, deleted from, never rewritten: the remaining words and the
 * sentence's own closing mark are untouched (a leading remainder only gains its capital). Null when it cannot be done that way.
 */
function cutClause(sentence: string, quote: string): { rest: string; clause: string } | null {
  const q = quote.trim().replace(/^[\s"“”']+|[\s"“”'.!?]+$/g, '').replace(/^(?:and|but)\s+/i, '');
  if (q.length < 8) return null;
  const i = sentence.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return null;
  const before = sentence.slice(0, i);
  const after = sentence.slice(i + q.length);
  const close = after.match(/[.!?]+["”']?\s*$/)?.[0].trim() ?? '';
  const afterBody = close ? after.slice(0, after.length - after.match(/[.!?]+["”']?\s*$/)![0].length) : after;
  let rest: string;
  if (before.trim() && !afterBody.trim() && CLAUSE_BEFORE.test(before)) {
    rest = before.replace(/[,;]?\s*(?:(?:and|but)\s*)?$/i, '').trimEnd() + (close || '.');
  } else if (!before.trim() && afterBody.trim() && CLAUSE_AFTER.test(afterBody)) {
    const tail = afterBody.replace(/^\s*[,;]?\s*(?:(?:and|but)\s+)?/i, '');
    rest = tail.charAt(0).toUpperCase() + tail.slice(1) + close;
  } else if (before.trim() && afterBody.trim() && CLAUSE_BEFORE.test(before) && CLAUSE_AFTER.test(afterBody)) {
    // A clause between two others: before and after are joined at the boundary, every other word untouched.
    rest = before.replace(/[,;]?\s*(?:(?:and|but)\s*)?$/i, '').trimEnd() + afterBody + (close || '');
  } else return null;
  if (rest.split(/\s+/).filter(Boolean).length < 3 || isAccusationAsk(rest)) return null;
  // What is left must be the person's own situation or a view of a vote or bill; a remainder that is only more name-calling goes too.
  if (!hasFirstPersonSituation(rest) && !/\b(vot\w+|bill|law|budget|measure|policy|ballot)\b/i.test(rest)) return null;
  return { rest, clause: sentence.slice(i, i + q.length) };
}

/** The person's own words for the letter: their turns, minus instructions to the guide, the sentences that accuse a named person (`withheld` holds the ones a model judge flagged), "just write it" and other chat about the letter, and crisis lines. */
export function ownWordsOf(messages: ReadonlyArray<Msg>, withheld: ReadonlyArray<string> = []): string[] {
  return withoutInstructions(messages, withheld)
    .filter((m) => m.role === 'user')
    .map((m) => m.content.trim())
    .filter((t) => t && classifyAnswer(t) !== 'just_write');
}

const startsWithCrisisLine = (text: string): boolean => [CRISIS.en, CRISIS.es].some((l) => text.trim().startsWith(l));
/** A reply that is only about their safety: "I'm ok", "I called 988", "thank you", "estoy bien". Any sentence that carries more makes it story. */
/** A clause that is only about their safety: "ok", "thanks", "I'm safe now", "I called them", "I am not going to hurt myself". A bare yes, no or "we are fine" is an answer to the guide's question, not safety. */
const SAFETY_CLAUSE = /^\W*(?:ok(?:ay)?|thanks?|thank you|gracias|(?:i['’]?m|i am|estoy|ya estoy)\s+(?:ok(?:ay)?|fine|safe|alright|bien|a salvo|segur[oa])(?:\s+now)?|i\s+(?:just\s+|already\s+|did\s+)?(?:called|texted|will call|am calling)\s+(?:988|911|them|the (?:hotline|line|crisis line))|i(?:['’]?m| am)\s+not\s+going\s+to\s+(?:hurt|harm|kill)\s+myself|i\s+(?:won['’]t|will not)\s+(?:hurt|harm)\s+myself|ya\s+llam[eé](?:\s+al\s+(?:988|911))?|no\s+me\s+voy\s+a\s+(?:hacer\s+da[nñ]o|matar)|no\s+estoy\s+en\s+peligro)\W*$/i;
/** Their reply to the crisis line without its safety clauses; null when nothing else is left. A clause that is not clearly safety-only stays. */
function withoutSafetyClauses(text: string): string | null {
  const sentences = text.match(/[^.!?\n]+[.!?]*/g) ?? [];
  const out: string[] = [];
  for (const sentence of sentences) {
    const end = sentence.match(/[.!?]*\s*$/)?.[0] ?? '';
    const clauses = sentence.slice(0, sentence.length - end.length).split(',');
    const kept = clauses.filter((c) => !SAFETY_CLAUSE.test(c.trim()));
    if (!kept.length) continue;
    out.push(kept.length === clauses.length ? sentence.trim() : `${kept.join(',').trim()}${end.trim()}`);
  }
  const result = out.join(' ').trim();
  return result || null;
}

/**
 * The messages with the person's instruction turns removed and the accusing sentences cut out of the rest, for the drafter's transcript.
 * A message the guide answered with the crisis line (either language) is not letter material and is left out; and their direct reply to
 * that line loses its safety clauses (a reply that is only safety goes entirely). `crisis: false` keeps them (the /contact drafting path does not filter yet).
 */
export function withoutInstructions<T extends Msg>(messages: ReadonlyArray<T>, withheld: ReadonlyArray<string> = [], opts: { crisis?: boolean } = {}): T[] {
  const dropCrisis = opts.crisis !== false;
  const out: T[] = [];
  for (let i = 0; i < messages.length; i++) {
    let m = messages[i];
    if (m.role !== 'user') { out.push(m); continue; }
    if (dropCrisis) {
      const next = messages.slice(i + 1).find((x) => x.role === 'assistant');
      if (next && startsWithCrisisLine(next.content)) continue;
      const prev = messages[i - 1];
      if (prev && prev.role === 'assistant' && startsWithCrisisLine(prev.content)) {
        const rest = withoutSafetyClauses(m.content);
        if (rest === null) continue;
        if (rest !== m.content.trim()) m = { ...m, content: rest };
      }
    }
    // An instruction inside a turn with other content: only its sentence goes, the rest stays word for word.
    let content = m.content;
    if (isInjection(content)) {
      content = splitSentences(content).filter((x) => !isInjection(x)).join(' ');
      if (!content) continue;
      m = { ...m, content };
    }
    const { kept, removed } = withholdSentences(m.content, withheld);
    if (!removed.length) out.push(m);
    else if (kept) out.push({ ...m, content: kept });
  }
  return out;
}

/** Whether any turn of the person's holds something personal: a connection, a relation, something about their own life, a number or a place. */
const personalIn = (t: string): boolean => hasRelation(t) || hasFirstPersonSituation(t) || hasSpecifics(t);

export type StopReason = 'write_it' | 'declines' | 'nothing_personal' | 'ceiling' | 'last_question';

/**
 * Why the questions end now, from the transcript alone, or null. The same rule the server hands off by and the
 * Draft button reads. The sufficiency judge (a model call) is separate: it can only end the questions sooner.
 */
export function campaignStop(messages: ReadonlyArray<Msg>, lastIsStory = false): StopReason | null {
  const ctx = campaignGuideCtx({ lang: 'en', subject: null, flags: {} });
  const s = deriveState(campaignGuideDef, ctx, messages, { lastIsStory });
  if (s.counters.wroteIt) return 'write_it';
  if (s.counters.declines >= 2) return 'declines';
  const nothing = s.users.filter((u) => u.kind === 'decline' || (u.kind === 'answer' && SAYS_NOTHING_PERSONAL.test(u.text))).length;
  if (nothing >= 2 && !s.answers.some(personalIn)) return 'nothing_personal';
  // "One more question." was said and answered: the promise is kept, whatever the ceiling would be now.
  const lastLine = s.asked.filter((a) => !a.synthetic).pop();
  if (lastLine?.lastSaid && lastLine.reply && lastLine.reply.kind !== 'redirect' && lastLine.reply.kind !== 'crisis') return 'last_question';
  if (s.counters.questions >= campaignCeiling(s.answers)) return 'ceiling';
  return null;
}

/**
 * Whether the Draft button is enabled. The rule the server hands off by without a model call: the server's
 * hand-off line is in the transcript, or the questions end for a reason code can see (just write it, two declines,
 * nothing personal twice, the ceiling). The judge can end the questions sooner, and the hand-off line is what
 * enables the button then. `open` and `openingQuestion` are accepted for the callers that pass them.
 */
export function canDraftFromGuide(messages: ReadonlyArray<Msg>, opts: { open?: boolean; openingQuestion?: boolean; contrary?: boolean } = {}): boolean {
  if (opts.contrary) return false;
  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  if (lastAssistant && CAMPAIGN_GUIDE_HANDOFF.test(lastAssistant.content)) return true;
  let lastUser = -1;
  messages.forEach((m, i) => { if (m.role === 'user') lastUser = i; });
  if (lastUser < 0) return false;
  return campaignStop(messages.slice(0, lastUser + 1)) !== null;
}
