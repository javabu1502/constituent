/**
 * Deterministic detectors. A piece is "volunteered" only when one of these
 * fires on the person's own words (H6); a model flag never decides it.
 */
import { RELATIONS, WORD_END, specificCount, specificsIn } from './specifics';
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
  /\b(died|dead|death|shot|assault\w*|evicted|eviction|deported|deportation|overdose\w*|hungry|hunger|abuse\w*|cancer|suicid\w*|hurt|injured|homeless|raped|murdered|killed|violence|hambre|hambriento|murió|murieron|muri[óo]|deportad\w+|desalojad\w+|maltrato|c[aá]ncer|sobredosis)(?![\p{L}])/iu;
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

const OFF_TOPIC_MARKER =
  /\b(care|cares) more about\b.{0,80}\bthan\b|\b(different|another|other|unrelated) (issue|topic|subject|matter)\b|\bnot (about|related to) (this|that|the)\b|\bwhat i really (care|want to (talk|write)) about\b|\bme importa m[aá]s\b.{0,80}\bque\b|\botro (tema|asunto)\b/i;
/** The person says plainly that they care about something other than the campaign. */
export const hasOffTopicMarker = (t: string): boolean => OFF_TOPIC_MARKER.test(t);
