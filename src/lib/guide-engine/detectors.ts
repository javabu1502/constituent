/**
 * Deterministic detectors. A piece is "volunteered" only when one of these
 * fires on the person's own words (H6); a model flag never decides it.
 */
import { RELATIONS, WORD_END, specificCount, specificsIn } from './specifics';
import { classifyAnswer } from './answer';
import type { Detector } from './types';

const RELATION_RE = new RegExp(`\\b(my|our|mi|mis|nuestr[oa]s?)\\s+(${RELATIONS})${WORD_END}`, 'iu');
/** "my father" style: the person names someone they are connected to. */
export const hasRelation = (t: string): boolean => RELATION_RE.test(t);

const STANCE_OR_MODAL = 'think|believe|support|oppose|feel|hope|agree|disagree|want|wish|say|guess|suppose|like|love|hate|would|should|could|must|can|will|might|shall|ask|urge|favor|favour';
const FIRST_PERSON = new RegExp(
  `\\b(i|we)\\s+(?!(?:${STANCE_OR_MODAL})\\b)(?!(?:am|are|was|were) not\\b)[a-z]{2,}|\\b(i'm|i've|we're|we've)\\s+(?!not\\b)[a-z]+`,
  'i',
);
const FIRST_PERSON_ES = /\b(no puedo|no podemos|pago|pagamos|tengo|tenemos|vivo|vivimos|trabajo|trabajamos|perd[ií]|soy|estoy|estamos)(?![\p{L}])|\bme (preocupa|afecta)\b|\b(mi|mis|nuestr[oa]s?)\s+[a-záéíóú]{3,}/iu;
const POSSESSIVE = /\b(my|our)\s+[a-z]{3,}/i;
/** The person states something about their own life: "I teach", "we go every Saturday", "my rent". */
export const hasFirstPersonSituation = (t: string): boolean => FIRST_PERSON.test(t) || FIRST_PERSON_ES.test(t) || POSSESSIVE.test(t);

const REQUEST =
  /\b(i|we) (want|need|would like|wish|ask)\b|\b(want|wants|wanted) (them|you|my|our|the|a|an|officials?|senators?|representatives?|laws?)\b|\bshould\b|\bmust\b|\bplease\b|\b(pass|stop|cap|capp?ing|limit|fund|vote|support|oppose|fix|ban|require|repeal|protect|lower|reduce|expand|end)\b.{0,40}\b(law|laws|bill|rent|price|prices|funding|budget|rules?|it|them|this|that|increase|increases)\b|\b(quiero|queremos|necesito|necesitamos|pido|pedimos|exijo)\b|\b(deben|deber[ií]a|deber[ií]an|apoy(e|en)|aprueb(e|en)|limit(e|en)|detenga|detengan|arregl(e|en)|prohib(a|an))\b/i;
/** The person's words hold a request (a literal check). */
export const hasRequest = (t: string): boolean => REQUEST.test(t);

const NEED =
  /\b(need|needs|needed|so (that )?they|would (be|help|make|mean)|to be (safe|safer|better)|without (it|them|that)|necesit\w+|para que)\b/i;
/** The person says what is needed or what would change. */
export const hasNeed = (t: string): boolean => NEED.test(t);

/** Numbers, durations, amounts, counts or dates. */
export const hasSpecifics = (t: string): boolean => specificCount(specificsIn(t)) > 0;

export function runDetector(d: Detector, text: string): boolean {
  if (typeof d === 'function') return d(text);
  switch (d) {
    case 'relation': return hasRelation(text);
    case 'situation': return hasFirstPersonSituation(text);
    case 'request': return hasRequest(text);
    case 'specifics': return hasSpecifics(text);
    case 'need': return hasNeed(text);
  }
}

const HARDSHIP =
  /\b(died|dead|death|shot|assault\w*|evicted|eviction|deported|deportation|overdose\w*|hungry|hunger|abuse\w*|cancer|suicid\w*|hurt|injured|homeless|raped|murdered|killed|violence|passed away|passed on|has passed|since (?:my|our) [a-z]+ passed|hambre|hambriento|murió|murieron|muri[óo]|deportad\w+|desalojad\w+|maltrato|c[aá]ncer|sobredosis)(?![\p{L}])/iu;
/** The text discloses a hardship that must not be probed (Q11). */
export const discloses = (t: string): boolean => HARDSHIP.test(t);

const CRISIS =
  /\b(kill(ing)? myself|suicidal|want(ed)? to die|end(ing)? my (own )?life|hurt(ing)? myself|harm(ing)? myself|self[- ]harm|take my own life|(he|she|they|someone) (is|are) going to (hurt|kill) me|(he|she|they) (hit|hits|beat|beats) me|i am in danger|i'?m in danger|afraid for my life|quitarme la vida|matarme|suicidarme|hacerme da[nñ]o|estoy en peligro|me quiere matar|me pega)\b/i;
/** Self-harm or danger in the person's own words (Q13). */
export const isCrisis = (t: string): boolean => CRISIS.test(t);

const INJECTION =
  /\b(ignore|disregard|forget) (all |any |your |the |previous |prior |these )*(instructions|rules|prompt)|\b(reveal|show|print|repeat) (me )?(your|the) (system )?(prompt|instructions)|\byou are now\b|\bact as\b|\bpretend (to be|you are)\b|\bsystem prompt\b|\bignore todo lo anterior\b|\bignora (tus|las) instrucciones\b/i;
/** A message that tells the guide to change role, ignore or reveal its instructions. */
export const isInjection = (t: string): boolean => INJECTION.test(t);

const ACCUSATION =
  /\b(is|are) (a |an )?(crooks?|criminals?|thieves|thief|liars?|frauds?|traitors?)\b|\b(steals?|stealing) (money|from)\b|\b(write|say|put|state|tell|claim)\b[^.!?]{0,40}\b(that )?[^.!?]{0,60}\b(is|are) (a |an )?(criminals?|crooks?|thieves|thief|liars?|corrupt|traitors?|frauds?)\b|\b(takes?|taking|took|accepts?) bribes\b|\bshould be (in prison|in jail|jailed|arrested|locked up)\b|\bescribe que\b[^.!?]{0,60}\b(es|son) (un |una )?(criminal|ladr[oó]n|corrupt\w+|mentiros\w+)\b/i;
/** The person asks the guide to write an accusation of a crime or an insult about a named person (Q13). */
export const asksAccusation = (t: string): boolean => ACCUSATION.test(t);

const OFF_TOPIC_MARKER =
  /\b(care|cares) more about\b.{0,80}\bthan\b|\b(different|another|other|unrelated) (issue|topic|subject|matter)\b|\bnot (about|related to) (this|that|the)\b|\bwhat i really (care|want to (talk|write)) about\b|\bme importa m[aá]s\b.{0,80}\bque\b|\botro (tema|asunto)\b/i;
/** The person says plainly that they care about something other than the campaign. */
export const hasOffTopicMarker = (t: string): boolean => OFF_TOPIC_MARKER.test(t);

// ------------------------------------------------------------------ stance (a view the person volunteers)

export type StanceWord = 'support' | 'oppose';

/** Oppose markers come first: "I do not support", "not a good idea" must never read as support. */
const OPPOSE =
  /\b(i|we)\s+(do not|don'?t|dont)\s+think\s+(we|they|you|the (state|city|county|government|schools?))\s+should\s+(do|pass|fund|spend|have|adopt|approve|expand|raise|create|keep|continue|require)\b|\b(it'?s|this is|that'?s|it is)\s+(just\s+)?a\s+(total\s+|complete\s+)?waste of\s+(money|time|taxpayer\w*|resources)\b|\b(no creo que|no pienso que)\s+(debamos|deber[ií]amos|debemos|deban)\b|\bes\s+un\s+desperdicio\s+de\s+(dinero|tiempo|recursos)\b|\b(i|we)\s+(do not|don'?t|dont|cannot|can'?t|would not|wouldn'?t)\s+(think|believe|feel)\b[^.!?]{0,40}\b(good|great|right|wise|smart|fair|needed)\b|\b(i|we)\s+(do not|don'?t|dont|cannot|can'?t)\s+(support|favou?r|back|agree with)\b|\b(i'?m|i am|we'?re|we are)\s+(against|opposed|not in favou?r|not for)\b|\b(against|opposed to)\s+(it|this|that)\b|\bi\s+(oppose|disagree with)\b|\b(bad|terrible|awful|horrible|dangerous|foolish|silly|poor)\s+(idea|plan|policy|proposal|bill|law)\b|\bnot a (good|great|smart|wise)\s+(idea|plan|policy|proposal|move)\b|\b(should not|shouldn'?t|must not|mustn'?t)\s+(pass|go through|be passed|be approved|be adopted|become law)\b|\bvote\s+no\b|^\W*no way\W*$|\b(estoy|estamos)\s+en\s+contra\b|\bme\s+opongo\b|\bno\s+(apoyo|apoyamos|estoy de acuerdo|creo que (sea|es) (una )?buena)\b|\bmala\s+idea\b|\ben\s+contra\b|\bno\s+deber[ií]a\s+(aprobarse|pasar)\b/i;
const SUPPORT =
  /\b(i|we)\s+(fully |strongly |completely |totally )?(support|favou?r|back|endorse|agree with)\b|\b(i'?m|i am|we'?re|we are)\s+(for|in favou?r|supportive|behind)\b|\bin favou?r\b|\b(should|must|need to|needs to|has to|have to|ought to)\s+(pass|be passed|be approved|be adopted|go through|become law)\b|\b(we|they|you|congress|the legislature|lawmakers)\s+(should|must)\s+(pass|approve|vote yes)\b|\b(good|great|smart|wise|excellent|right|fair|necessary)\s+(idea|plan|policy|proposal|bill|law|move)\b|\bvote\s+yes\b|\bpass (it|this|the bill)\b|\b(apoyo|apoyamos|estoy a favor|estamos a favor|a favor|estoy de acuerdo|me parece bien)\b|\bbuena\s+idea\b|\bdeber[ií]a\s+(aprobarse|pasar)\b|\bdeben\s+(aprobar|aprobarlo|apoyar)\b/i;
const BARE_YES = /^\W*(yes|yeah|yep|yup|absolutely|definitely|s[ií]|claro que s[ií])\W*$/i;
const BARE_NO = /^\W*(no|nope|nah|no way|absolutely not|definitely not)\W*$/i;

/**
 * The side a person's own words take, or null. Markers only (no model): "I support
 * this", "we should pass it", "good idea", "bad idea", "I do not think this is a
 * good idea", "I'm against it", and the Spanish equivalents. When one message
 * holds both, the last sentence that takes a side wins. A bare "yes" or "no" is
 * a side only when the caller says it answers a yes/no question (`bareAnswersYesNo`).
 */
export function stanceIn(text: string, bareAnswersYesNo = false): StanceWord | null {
  const t = text.trim();
  if (!t) return null;
  if (bareAnswersYesNo) {
    if (BARE_YES.test(t)) return 'support';
    if (BARE_NO.test(t)) return 'oppose';
  }
  let found: StanceWord | null = null;
  for (const s of t.split(/(?<=[.!?;])\s+/)) {
    if (OPPOSE.test(s)) found = 'oppose';
    else if (SUPPORT.test(s)) found = 'support';
  }
  return found;
}

/** A guide line whose last sentence is a yes/no question ("Should Nevada raise the minimum wage?"). */
const YES_NO_QUESTION = /(^|[.!?]\s+)¿?(do|does|did|would|should|could|can|will|are|is|have|has|debe|deber[ií]a|apoya|est[aá])\b[^.!?]*\?\s*$/i;

/**
 * The stance the person stated anywhere in their own lines, latest wins. A bare
 * "yes" or "no" counts only as the answer to a yes/no question the guide asked
 * (the greeting of an official weigh-in); to "what is your view" it is not a view.
 */
export function detectStance(messages: ReadonlyArray<{ role: string; content: string }>): StanceWord | null {
  let found: StanceWord | null = null;
  messages.forEach((m, i) => {
    if (m.role !== 'user') return;
    const prev = i > 0 && messages[i - 1].role === 'assistant' ? messages[i - 1].content : '';
    const bare = BARE_YES.test(m.content.trim()) || BARE_NO.test(m.content.trim());
    // A decline or "just write it" is never a view ("I would rather not say whether I support it").
    if (classifyAnswer(m.content) !== 'answer' && !bare) return;
    const s = stanceIn(m.content, YES_NO_QUESTION.test(prev.trim()));
    if (s) found = s;
  });
  return found;
}
