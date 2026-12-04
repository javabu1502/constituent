/**
 * The campaign letter guide, as a guide definition for the shared engine
 * (src/lib/guide-engine, docs/guide-engine.md). Data, not logic: the pieces,
 * their order, the floors and ceilings, the fixed lines and the templates the
 * last-resort generator uses.
 *
 * Pieces, in order:
 *   connection    who they are in this, or who they know (required).
 *   detail        one concrete thing they have seen, been told or lived, about
 *                 what they just named (required); a second, about a different
 *                 target, while the letter would still be thin.
 *   change        what the policy would change for them or the people they
 *                 named (required).
 *   view          only on an open weigh-in: where they lean (required there,
 *                 and still asked once after "just write it").
 *   officials_know what they want officials to know, while the letter is thin.
 *
 * Client-safe: no server imports. The Draft button calls canDraftFromGuide,
 * which is the same engine function the server plans its hand-off with (H7).
 */
import { resolveCampaignStance } from './campaign-stance';
import { canDraft, specificsIn, stanceIn, RELATIONS, WORD_END, type GuideCtx, type GuideDef, type Lang, type Msg, type PieceDef } from './guide-engine';

export type GuidePiece = 'connection' | 'detail' | 'change' | 'view' | 'officials_know';

/** Questions the guide may ask after the greeting. */
export const GUIDE_MAX_QUESTIONS = 5;
/** Answers averaging fewer words than this make the person terse (and the last answer must have added no new specific). */
export const TERSE_AVG_WORDS = 5;
/** A terse person gets at most this many questions, then the draft. */
export const TERSE_MAX_QUESTIONS = 3;
/** Words they must have written (or one specific) before a hand-off, when the pieces are in. */
export const GUIDE_HANDOFF_WORDS = 40;
/** Under this many words, with nothing answered, never enough. */
export const GUIDE_FLOOR_WORDS = 12;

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

const CRISIS: Record<Lang, string> = {
  en: 'If you are in danger or thinking about hurting yourself, call or text 988, the Suicide and Crisis Lifeline, or call 911 now. I cannot help with an emergency.',
  es: 'Si está en peligro o piensa en hacerse daño, llame o envíe un mensaje de texto al 988, la línea de ayuda para crisis y suicidio, o llame al 911 ahora. No puedo ayudar con una emergencia.',
};
const NEED_MORE: Record<Lang, string> = {
  en: 'Say a little more about how this touches you, and I will take it from there.',
  es: 'Cuénteme un poco más sobre cómo le afecta esto, y yo continúo desde ahí.',
};

const JUDGE_RUBRIC = `You judge whether a constituent has told a guide enough, in their own words, for a letter to their legislator that is specific to them and credible. You see the campaign, the transcript and the pieces already asked. You do not write questions.

A strong letter needs three things from the constituent: (1) who they are in this, their own connection to the policy; (2) at least one concrete thing they have seen, lived or been told that a legislative staffer could repeat (an event, a place, a number, what a named person said happens), not a feeling or a general complaint; (3) what the policy would change for them or the people they named. "Enough" means a letter drafted from their lines plus the organization's own points would be specific to this person and credible, not that every piece is long. Judge substance, not length: three short concrete answers can be enough; a long vague answer is not. Count only the constituent's lines, never the guide's. Stop on time. A first message that already gives the connection, a concrete detail and what the policy would change is enough with no question at all, however it is phrased. A terse or nervous person (answers of 3 to 6 words) cannot give more: once their lines hold a connection and one concrete fact, say enough rather than keep asking. Before you say enough, check that their lines hold one repeatable specific an office could quote: a number, a duration, a named place or role ("eight nights a month", "thirty years driving", "our hospital in Winnemucca"). A connection and a view with none of those is not enough, unless the person declined to give one. Do not say enough after a single answered question unless their first message already gave the connection, a concrete specific and what the policy would change; the code does not hand off before two questions were answered, so a first answer is never the end. Do not ask for what they already told you in other words. If a hardship was disclosed, never ask them to describe it: judge on what they gave. If not enough, "missing" is the most useful piece still open (connection, detail, change, view, officials_know) and "about" is a short phrase copied from their words that the next question should be about.`;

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
{"enough": false, "missing": "change", "about": null, "why": "A connection, a number and a view, but nothing yet about what the cap would change for her; one answered question is not the end."}

Policy: school breakfast. Constituent lines: "This is such an important issue for our whole community and lawmakers need to do the right thing for every single child, it really matters to all of us."
{"enough": false, "missing": "connection", "about": "our whole community", "why": "Long but vague: no connection of their own and nothing concrete."}`;

/** The campaign letter guide. */
export const campaignGuideDef: GuideDef = {
  id: 'campaign',
  pieces,
  defaultPiece: 'detail',
  classifyOrder: ['officials_know', 'view', 'change', 'connection'],
  // A terse person gets three questions, not five, but only while their answers average under 5 words AND the last one added nothing specific.
  ceiling: (_ctx, s) => (s.answers.length >= 2 && s.counters.answerWords / s.answers.length < TERSE_AVG_WORDS && !addedSpecific(s.answers) ? TERSE_MAX_QUESTIONS : GUIDE_MAX_QUESTIONS),
  // The hand-off waits for two answered questions, unless they declined, said to just write it, or gave connection, a specific and what would change in one message.
  minAnsweredQuestions: 2,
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

/**
 * Whether the Draft button is enabled. The same engine function the server
 * plans its hand-off with, so the button is never enabled before the rule and
 * never disabled after a hand-off (H7). `open` and `openingQuestion` are the
 * two facts about the campaign the plan depends on.
 */
export function canDraftFromGuide(messages: ReadonlyArray<Msg>, opts: { open?: boolean; openingQuestion?: boolean; contrary?: boolean } = {}): boolean {
  const ctx = campaignGuideCtx({ lang: 'en', subject: null, flags: { positionOpen: !!opts.open, openingQuestion: !!opts.openingQuestion, contrary: !!opts.contrary } });
  return canDraft(campaignGuideDef, ctx, messages);
}
