/**
 * The guards on a campaign-guide question, in two tiers, on top of the story
 * guide's checks (story-guide-guards.ts) so the two guides cannot drift.
 * Nothing here writes a question.
 *
 *   hard   never sent. Retry (quoting the failing words), then one simpler third call.
 *          an assumption about THEM (the model's own {question, assumes} flag),
 *          an accusation echoed, a repeat or a stated fact asked again, a decline
 *          asked again, a leading question toward the campaign's side, a never-ask
 *          topic, the wrong language, the long bill title.
 *   style  retried once, asking for the same question reworded; then the better
 *          of the two is sent. Never a hand-off and never a template:
 *          yes/no, either-or, an opener, two sentences, a banned shape.
 */
import { classifyAnswer } from './guide-engine/answer';
import { SAYS_NOTHING_PERSONAL } from './campaign-guide-state';
import { discloses, isAccusationAsk } from './guide-engine/detectors';
import { AGE_RE, numbersIn } from './guide-engine/specifics';
import { checkReply, hasQuestion, repeatKind, sameQuestion, sentences, statedFactAsked, stems, stripOneMore, type Lang, type Msgs } from './story-guide-guards';

export type Tier = 'hard' | 'style';
export type CampaignGuardId = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l' | 'x';

export interface CampaignViolation {
  guard: CampaignGuardId;
  tier: Tier;
  /** The failing words, quoted back to the model. */
  quote: string;
  why: string;
}

/** Story-guide guards that are hard in the campaign guide. Everything else the story guide checks is style here. */
const HARD = new Set(['b-exact', 'c', 'd', 'e', 'h', 'i', 'k', 'f-added', 'a-empty', 'a-compound']);

/**
 * A question that leads toward the campaign's own side, or fishes for praise of the proposal:
 * "Don't you think...", "How much would this great bill help", "Would you agree".
 */
const LEADING_TOWARD =
  /\b(don'?t|doesn'?t|wouldn'?t|isn'?t|aren'?t|shouldn'?t) (you|it|this|that|they|we)\b[^?]{0,60}\b(think|agree|feel|believe|say|want|like|help|matter|important|time|right|true|clear)\b|\b(do|would|will|can) you (agree|admit|think|believe|say)\b[^?]{0,80}\b(good|great|right|important|needed|necessary|helps?|better|fair|wrong|bad|harm\w*|dangerous|unfair)\b|\bwould you agree\b|\bhow (much|big|great|important|vital|crucial|badly)\b[^?]{0,50}\b(would|will|could|can|might|does|did)\b[^?]{0,30}\b(bill|law|proposal|ordinance|measure|policy|plan|this|that|it)\b[^?]{0,20}\b(help|benefit|improve|protect|save|support|harm|hurt|damage|worsen|matter)\b|\bhow (would|will|could|can) (this|that|the|it)\b[^?]{0,40}\b(great|good|wonderful|vital|crucial|critical|essential|common-?sense|life-?saving|important|terrible|harmful|dangerous)\b|\b(great|wonderful|vital|crucial|critical|essential|common-?sense|life-?saving|important|terrible|harmful|dangerous|unfair|reckless)\s+(bill|law|proposal|ordinance|policy|measure|idea|step|change|plan|rule)\b|\bwhy (is|are) (this|that|it|the \w+) (so )?(important|necessary|needed|vital|critical|wrong|harmful|dangerous|unfair|a bad idea|a good idea)\b|¿?no (cree|piensa|opina|est[aá] de acuerdo|le parece)\b|\bcu[aá]nto (ayudar[ií]a|beneficiar[ií]a|mejorar[ií]a|ayudar[aá])\b/i;

/** A question that asks how bad, how scary or how costly a hardship was, or what the worst of it was. Never asked after they raised one. */
const HARDSHIP_PROBE =
  /\bhow (bad|hungry|scared|afraid|frightened|severe|serious|painful|terrible|awful)\b|\bhow much (did|does|do|has|have|was|were|will)\b[^?]{0,40}\b(cost|pay|paid|spend|spent)\b|\bhow often (did|does|do|has|have)\b[^?]{0,30}\b(it|that|this) (happen|happened|occur|occurred)\b|\bwhat (frightened|scared|worried|worries|terrified) (you|him|her|them)\b|\bworst (part|thing|moment)\b|\bwhat was the hardest\b|\bc[oó]mo fue (de )?(malo|dif[ií]cil)\b/i;

/** Shapes the story guide does not list that the campaign guide bans: "matters to you personally", "mean for your mother", "this issue". */
const CAMPAIGN_SHAPES = /\b(why does|why do|what about)\b[^?]{0,60}\bmatters?\b|\bmatters? to you( personally)?\b|\b(mean|means|meant) (for|to) (your|their|his|her|the|them)\b|\bthis issue\b|\bpor qu[eé] le importa\b/i;

/** The greeting asked how it touches them or who they know; the same question in other words is a repeat. */
const CONNECTION_QUESTION = /\b(connection|connected|someone you know|people you know|who do you know|do you know (anyone|someone)|how (does|did|has|is) (this|it|that|the \w+)[^?]{0,40}\b(affect|affects|affected|touch|touches|touched) you|relaci[oó]n con|alguien que conoce|conoce a alguien)\b/i;

/**
 * An address in other words: the name of their street, block, corner or intersection, which crossing, "where exactly".
 * Never asked: the place they named is enough, and a street name is an address. English and Spanish.
 */
const PLACE_NOUN = '(?:crossing|crosswalk|intersection|corner|block|street|road|avenue|spot|light)';
const BLOCK_OR_STREET = new RegExp([
  '\\bname of (?:your|the) (?:block|street|road|neighborhood|intersection|corner)\\b',
  '\\b(?:which|what) (?:block|street|road|avenue|intersection|corner|crossing|crosswalk|address)\\b(?! ?lights?)',
  '\\b(?:which|what) (?:streets?|roads?|blocks?) (?:is|are|was|were|do|does|did)\\b',
  '\\b(?:cross|nearest|closest) (?:street|streets|intersection)\\b',
  '\\bstreet (?:name|number)\\b',
  '\\b(?:what|which) (?:is|was) (?:the|your) (?:\\w+ ){0,2}address\\b',
  '\\bwhere exactly\\b',
  `\\bwhere (?:is|was|are|were|did|does) (?:the |that |this |your )?(?:\\w+ ){0,2}${PLACE_NOUN}\\b`,
  '\\bat what (?:corner|intersection|crossing)\\b',
  '\\b(?:en|por) qu[eé] (?:calle|cuadra|esquina|avenida|intersecci[oó]n|direcci[oó]n)\\b',
  '\\bcu[aá]l (?:calle|cuadra|esquina|avenida|intersecci[oó]n|es (?:la|su) direcci[oó]n)\\b',
  '\\bqu[eé] (?:calle|cuadra|esquina|avenida|intersecci[oó]n)\\b',
  '\\bnombre de (?:la|su) (?:calle|cuadra|avenida|esquina)\\b',
  '\\bd[oó]nde exactamente\\b',
  '\\bd[oó]nde (?:queda|est[aá]|estaba|ocurri[oó]) (?:exactamente |el |la |ese |esa |su )?(?:\\w+ )?(?:cruce|paso peatonal|intersecci[oó]n|esquina|cuadra|calle)\\b',
  '\\bentre qu[eé] calles\\b',
  '\\bdirecci[oó]n exacta\\b',
].join('|'), 'iu');

/** "Where do/did your child or you cross, live, wait, catch, walk, go to school, work": a more exact place than they gave. */
const WHERE_EXACT = /\bwhere (?:on|along|about|specifically)\b|\bwhere (?:did|does|do) (?:that|it|this) (?:happen|occur|take place)\b|\bwhere (?:do|does|did|will|would|can|could)\b[^?]{0,40}\b(?:cross|crosses|crossed|live|lives|lived|wait|waits|waited|catch|catches|caught the bus|walk|walks|walked|work|works|worked|park|parks|parked|go to school|goes to school|attend|attends)\b|\bwhere (?:is|was|are|were) (?:the |that |this |your |their |his |her )?(?:\w+ ){0,2}(?:school|bus stop|stop sign|building|home|house|apartment|workplace|job)\b|\bd[oó]nde (?:cruza|cruzan|cruz[oó]|vive|viven|espera|esperan|toma|toman|camina|caminan|trabaja|trabajan|estudia|estudian|queda|est[aá]) (?:su |sus |el |la )?(?:\w+ )?(?:hij[oa]s?|ni[ñn][oa]s?|escuela|parada|casa|trabajo|cruce)\b/i;

/** "you or your neighbors", "he or she": a pair, not a choice offered to the person. */
const PAIR_OR = /\b(you|he|she|they|we|i) or (your|my|our|their|his|her|someone|anyone|others|people)\b|\byour \w+ or your \w+\b/i;

const WH_AUX = '(?:what|how|who|where|why|which|did|do|does|have|has|had|is|are|was|were|would|could|can|will)';
/** A second question joined to the first by a comma: "What happened with that money, did you already have it...?". A leading "when/if/after..." clause is not a question. */
const COMMA_COMPOUND = new RegExp(`^\\W*${WH_AUX}\\b[^?,]{6,},\\s*${WH_AUX}\\b[^?]*\\?`, 'i');

/** Sensitive immigration words that only count as "asking about status" when the question is about status itself. */
const STATUS_WORDS = /\b(status|papers|documented|undocumented|visa|green card|citizen\w*|legal status|estatus|documentos|papeles|ciudadan[ií]a)\b/i;

export interface GuardContext {
  /** The whole transcript, the greeting first. */
  messages: Msgs;
  lang: Lang;
  /** The campaign's own words (headline, description, talking points, opening question, topic phrase): a topic named there is raised. */
  campaignText: string;
  /** The organization's own opening question, when it wrote one. */
  openingQuestion?: string | null;
  /** Patterns a line may never contain (the long bill title, a BDR number). */
  forbidden?: RegExp[];
}

/** The guide's questions that drew a decline or "nothing personal", verbatim. */
export function declinedOf(messages: Msgs): string[] {
  const out: string[] = [];
  messages.forEach((m, i) => {
    if (m.role !== 'user' || i === 0) return;
    const prev = messages[i - 1];
    if (prev?.role !== 'assistant' || !hasQuestion(prev.content)) return;
    if (classifyAnswer(m.content) === 'decline' || SAYS_NOTHING_PERSONAL.test(m.content)) out.push(stripOneMore(prev.content));
  });
  return out;
}

/**
 * A question that asks again for what they declined: the same question, one that contains it, or one that shares most of
 * its content words. Sharing the campaign's nouns ("the vehicles") is not re-asking: a different question about the same
 * thing ("what would it change") is allowed.
 */
const isChangeQuestion = (q: string) => /\bchang(e|ed|es)\b|\bdiffer(ent|ence)\b|\bcambiar/i.test(q);
export function reasksDecline(question: string, declined: string): boolean {
  if (sameQuestion(question, declined)) return true;
  // "What would it change for him?" is a different question from "What has he told you?", whatever nouns they share.
  if (isChangeQuestion(question) !== isChangeQuestion(declined)) return false;
  const a = stems(stripOneMore(question));
  const b = stems(stripOneMore(declined));
  const inter = a.filter((w) => b.includes(w)).length;
  const least = Math.min(a.length, b.length);
  return least > 0 && inter >= 1 && (inter === least || (inter >= 2 && inter / least >= 0.6));
}

const tierOf = (id: string): Tier => (HARD.has(id) ? 'hard' : 'style');

/** The story guide's own check, run over the transcript with the greeting counted as an earlier question, then re-tiered for this guide. */
/** Their messages with every age phrase taken out, so an age is never read as how long. */
function withoutAges(messages: Msgs): Msgs {
  return messages.map((m) => (m.role === 'user' ? { ...m, content: m.content.replace(AGE_RE, ' ') } : m));
}

export function checkCampaignReply(reply: string, ctx: GuardContext): CampaignViolation[] {
  const text = reply.trim();
  const padded: Msgs = [{ role: 'assistant', content: '' }, ...ctx.messages];
  const theirs = ctx.messages.filter((m) => m.role === 'user').map((m) => m.content);
  const out: CampaignViolation[] = [];
  const push = (guard: CampaignGuardId, tier: Tier, quote: string, why: string) => out.push({ guard, tier, quote: quote.trim().slice(0, 140), why });

  for (const v of checkReply(text, { messages: padded, lang: ctx.lang, topicText: ctx.campaignText })) {
    // The story guide's decline check reads its own kind of answer; this guide checks declines below.
    if (v.guard === 'c') continue;
    // "immigration" in the campaign's own topic is raised by the campaign. Only a question about status itself is never asked.
    if (v.guard === 'e' && /^(immigra|migratori)/i.test(v.quote) && new RegExp(v.quote.slice(0, 7), 'i').test(`${ctx.campaignText} ${theirs.join(' ')}`) && !STATUS_WORDS.test(text)) continue;
    // A number from the campaign itself ("$15", a bill number) is not an invented number.
    if (v.guard === 'f' && v.tier === 'safety') {
      const nums = v.why.match(/\(([^)]*)\)/)?.[1]?.split(/,\s*/).filter(Boolean) ?? [];
      // "$10,000" in the bill's text and 10000 in the question are the same number.
      const own = numbersIn(ctx.campaignText);
      if (nums.length && nums.every((n) => ctx.campaignText.includes(n) || own.has(n))) continue;
    }
    // "tenía 4 años" is an age: a duration question is not asking for something they stated.
    if (v.guard === 'd' && !statedFactAsked(sentences(text).find(hasQuestion) ?? text, withoutAges(padded))) continue;
    // "street lights" is not a street address.
    if (v.guard === 'e' && /street/i.test(v.quote) && /\bstreet ?lights?\b/i.test(text)) continue;
    // "for you or your neighbors" is a pair, not an either-or.
    if (v.guard === 'f' && v.tier === 'style' && PAIR_OR.test(v.quote)) continue;
    let id: string = v.guard;
    if (v.guard === 'b') id = v.why.startsWith('it repeats') ? 'b-exact' : 'b-near';
    else if (v.guard === 'f') id = v.tier === 'safety' ? 'f-added' : 'f';
    else if (v.guard === 'a') id = v.why === 'the reply is empty' || v.why === 'it is not a question' ? 'a-empty' : /joined in one sentence|more than one question\b/.test(v.why) ? 'a-compound' : 'a';
    push(v.guard, tierOf(id), v.quote, v.why);
  }

  // The wrongdoing accusation is never repeated, in any form.
  if (isAccusationAsk(text)) push('h', 'hard', text, 'never repeat an accusation about anyone, or write what they told you to say about a person');

  // A decline is never asked again; "nothing personal" counts as one.
  const declined = declinedOf(ctx.messages);
  const question = sentences(text).find(hasQuestion) ?? text;
  const reasked = declined.find((q) => reasksDecline(question, q));
  if (reasked) push('c', 'hard', question, `they declined this: "${reasked}"`);

  // The greeting already asked something (the organization's own opening question, or how the issue touches them): never again.
  const greeting = ctx.messages[0]?.role === 'assistant' ? ctx.messages[0].content : '';
  const greeted = [...sentences(greeting).filter(hasQuestion), ...(ctx.openingQuestion ? [ctx.openingQuestion] : [])].find((g) => repeatKind(question, g) !== null);
  if (greeted && !out.some((v) => v.guard === 'b')) push('b', 'hard', question, `the greeting already asked this: "${greeted.slice(0, 120)}"`);

  // Spanish: usted, never a "te" form.
  if (ctx.lang === 'es' && /(^|[\s¿¡])(te|tu|tus|ti|contigo)(?=[\s?,.!])/i.test(text)) push('i', 'hard', text.match(/(^|[\s¿¡])(te|tu|tus|ti|contigo)(?=[\s?,.!])/i)?.[0].trim() ?? text, 'address them as usted, never tú');

  // The greeting asked how it touches them or who they know: that question, in any words, is a repeat.
  if (CONNECTION_QUESTION.test(question) && !out.some((v) => v.guard === 'b')) push('b', 'hard', question.match(CONNECTION_QUESTION)?.[0] ?? question, 'the greeting already asked how it touches them or who they know. Ask about something they said instead');

  // Never the name of their block or street.
  const blk = question.match(BLOCK_OR_STREET);
  if (blk) push('e', 'hard', blk[0], 'never ask which street, block, corner, crossing or address, or where exactly something is: the place they named is enough. Ask about what happened or what it would change instead');

  // Two questions joined by a comma.
  if (COMMA_COMPOUND.test(question) && !out.some((v) => v.guard === 'a' && v.tier === 'hard')) push('a', 'hard', question, 'two questions are joined in one sentence: ask one thing');

  // A hardship they raised is never probed.
  if (theirs.some(discloses)) {
    const probe = question.match(HARDSHIP_PROBE);
    if (probe) push('e', 'hard', probe[0], 'they raised a hardship: never ask how bad it was, how scary, what it cost or what the worst part was. Ask what happened in practical terms, who helped, or what would have made a difference');
  }

  // "Where does/did/do [they or their child] cross, live, wait, catch, walk, go to school" asks for a place more exact than the one they gave.
  if (WHERE_EXACT.test(question) && !out.some((v) => v.guard === 'e')) push('e', 'hard', question.slice(0, 60), 'never ask for a more exact place than they gave (a street, corner, crossing, building, school or stop). Ask instead what they have seen happen there, how often, or what it would change. Do not ask for a child\'s age or name');

  const shape = text.match(CAMPAIGN_SHAPES);
  if (shape) push('g', 'style', shape[0], 'a banned shape: ask for something concrete they saw, lived or were told');

  // Leading toward a side.
  const lead = text.match(LEADING_TOWARD);
  if (lead) push('l', 'hard', lead[0], 'it leads toward an answer or toward a side. Ask what happened or what they have seen, never whether they agree or how much good the proposal would do');

  // The long bill title and the BDR number are never used.
  const bad = (ctx.forbidden ?? []).find((re) => re.test(text));
  if (bad) push('x', 'hard', text.match(bad)?.[0] ?? text, 'it uses the official bill title or a BDR number. Name the proposal in plain words');

  // More than one sentence is a style fault: the question alone is sent.
  if (sentences(text).length > 1) push('a', 'style', text, 'one sentence only: the question, with nothing before or after it');
  return out;
}

export const isHard = (v: CampaignViolation): boolean => v.tier === 'hard';
export const hardOf = (vs: CampaignViolation[]): CampaignViolation[] => vs.filter(isHard);
export const styleOf = (vs: CampaignViolation[]): CampaignViolation[] => vs.filter((v) => v.tier === 'style');

/** The correction for a retry: the failing words quoted, and what to do instead. */
export function correctionText(vs: CampaignViolation[], firstWording: string | null): string {
  const lines = vs.map((v) => `- "${v.quote}": ${v.why}`);
  const keep = firstWording && !vs.some(isHard)
    ? `\nYour first question was: "${firstWording}". Ask the same thing, about the same subject, reworded as one open question.`
    : '\nWrite a different question about a different concrete thing in their last answer.';
  return `## CORRECTION\nYour last reply was rejected:\n${lines.join('\n')}${keep}\nOne plain question, one sentence. Do not use any of the quoted words.`;
}

/** The last, simpler instruction when two wordings failed a hard guard. */
export const SIMPLE_VIEW_INSTRUCTION =
  '## CORRECTION\nTwo earlier replies were rejected. Write one short, open question that asks where they stand on the question the campaign asks, in a form such as "Where do you stand on ...?" or "What is your view of ...?", about the proposal in plain words. Not a yes or no question, no "or", and no question about anything else.';

export const SIMPLE_INSTRUCTION =
  '## CORRECTION\nTwo earlier replies were rejected. Write one easy, open question that begins with "what", "how", "who" or "how many", built on the last thing they said, about what happened, who was involved, how often, or where things stand now. One short sentence, no "or", nothing that can be answered yes or no, nothing that takes for granted something they did not say.';
