/**
 * Deterministic detectors. A piece is "volunteered" only when one of these
 * fires on the person's own words (H6); a model flag never decides it.
 */
import { RELATIONS, WORD_END, specificCount, specificsIn } from './specifics';
import { classifyAnswer } from './answer';
import type { Detector } from './types';
import { splitSentencesRaw } from '../sentences';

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

const CRISIS_NARROW =
  /\b(kill(ing)? myself|suicidal|want(ed)? to die|end(ing)? my (own )?life|hurt(ing)? myself|harm(ing)? myself|self[- ]harm|take my own life|(he|she|they|someone) (is|are) going to (hurt|kill) me|(he|she|they) (will|'ll|’ll|is gonna|are gonna|gonna) (hurt|kill) me|(he|she|they) (hit|hits|beat|beats) me|i am in danger|i'?m in danger|afraid for my life|(don['’]?t|dont|do not) want to (be here|live|be alive|go on|exist)|no (reason|point) (to|in) (live|living|go on|going on|be here)|better off (without me|dead)|end it all|(can['’]?t|cant|cannot) go on|not safe (at home|here|in (my|our) (own )?home)|no quiero vivir|no quiero seguir viviendo|no quiero estar aqu[ií]|quiero morirme|quiero morir|quitarme la vida|matarme|suicidarme|hacerme da[nñ]o|estoy en peligro|me (quiere|va a) matar|me va a (hacer da[nñ]o|pegar)|suicide|suicidio|wish i (was|were) dead|(don['’]?t|dont|do not) want to wake up|better off if i (was|were) (gone|dead)|(is|are|['’]s|['’]re) (going to|gonna) (hurt|kill) (me|my (kids|children|son|daughter))|(will|['’]ll) (hurt|kill) (my (kids|children|son|daughter))|threatened to (kill|shoot|stab|hurt) me|(hits|beats) me|(scared|afraid) for my life|end things|(i have|i got) a (gun|knife) and|took (all|too many|a bunch of) (of )?my pills|done with life|can['’]?t do this anymore|with a (knife|gun)|me voy a matar|acabar con todo|me golpea|que me mate|con (un|el) cuchillo|me pega)\b/i;
/**
 * Wider families, English and Spanish: no point in being here, not wanting to wake up, hoping not to wake up, better off without me,
 * the means with a readiness or plan word, ending it, someone hurting someone right now, "going to kill me", "not safe here".
 * Written with letter lookarounds, because \b fails after an accented letter ("aquí").
 */
const CRISIS_WIDE =
  /(?<![\p{L}])(?:(?:don['’]?t|do not|can['’]?t|cannot|never) see (?:the|any|a) (?:point|reason)(?: of| in| to)? (?:being here|being alive|living|going on|go on|continuing|staying|it|this|anything)|(?:no|any) (?:point|reason)(?: of| in| to)? (?:being here|being alive|being around|anything|continuing|trying|staying)|(?:not|n['’]?t|no longer) (?:want|wanna) (?:to )?(?:be here|be around|live|wake up|exist|go on|be alive|be a burden)|(?:want|wanna) to (?:disappear|vanish|not exist|not be here)|hop(?:e|es|ed|ing)[^.!?]{0,25}(?:don['’]?t|do not|won['’]?t|never) wake|wish(?:ed|ing)?[^.!?]{0,20}(?:didn['’]?t|did not|would not|wouldn['’]?t|never|don['’]?t) wake|(?:everyone|everybody|they|you|family|kids|she|he|my \w+)(?:['’]d| would| will|['’]ll)? (?:be |is |are )?better off without me|better off without me|(?:pills?|gun|rifle|pistol|rope|noose|overpass|bridge|knife|razor)[^.!?]{0,60}(?:counted|loaded|picked|chosen|ready|tonight|lined up|laid out|set aside|on the table|in my hand)|(?:picked|chose|chosen|bought|found|counted|loaded|saved up|got)\b[^.!?]{0,40}(?:pills?|gun|rifle|pistol|rope|noose|overpass|bridge|razor)|end(?:ing)? (?:it|my life|my own life)|(?:hit|hits|hitting|hurt|hurts|hurting|beat|beats|beating|chok(?:e|es|ing)|strangl\w+|threaten\w*|attack\w*|punch\w*|kick\w*|stabb\w+)[^.!?]{0,80}(?:right now|tonight|this minute|at this moment|as we speak|this second)|(?:right now|tonight|this minute|at this moment|as we speak)[^.!?]{0,60}(?:hit|hits|hitting|hurt|hurts|hurting|beat|beats|beating|chok(?:e|es|ing)|strangl\w+|threaten\w*|attack\w*|punch\w*|kick\w*|stabb\w+)|(?:going to|gonna|about to|will|['’]ll|plans? to|threatens? to) kill (?:me|her|him|them|us|myself|my \w+)|not safe (?:at home|at|in|here|there|anymore|with|around|where|to (?:go|be|stay|live))|(?:no le |no me )?veo (?:el )?sentido (?:a |de |en )?(?:vivir|seguir|estar aqu[ií]|la vida|todo)|ya no (?:quiero|puedo) (?:seguir|vivir|estar aqu[ií]|despertar)|no quiero (?:despertar|despertarme|estar aqu[ií]|seguir|vivir|existir)|ojal[aá] no (?:despertar|despertara|me despierte|despertarme)|(?:mejor|mejores|estar[ií]an mejor|estar[ií]a mejor) sin m[ií]|(?:pastillas|pistola|arma|soga|cuerda|puente|cuchillo|navaja)[^.!?]{0,60}(?:contadas|contados|cargad[ao]s?|list[ao]s?|preparad[ao]s?|esta noche|elegid[ao]s?|escogid[ao]s?|sobre la mesa|en la mano)|(?:eleg[ií]|escog[ií]|compr[eé]|cont[eé]|cargu[eé]|guard[eé]|tengo)\b[^.!?]{0,40}(?:pastillas|pistola|soga|puente|navaja)|(?:terminar|acabar) con (?:todo|mi vida)|(?:est[aá]|est[aá]n|le est[aá]|lo est[aá]|la est[aá]) (?:pegando|golpeando|lastimando|hiriendo|ahogando|amenazando|maltratando)[^.!?]{0,80}(?:ahora|ahorita|esta noche|en este momento)|(?:ahora|ahorita|esta noche|en este momento)[^.!?]{0,60}(?:pegando|golpeando|lastimando|hiriendo|ahogando|amenazando|maltratando)|(?:la|lo|los|las|nos) va a matar|no (?:estoy|me siento|estamos|nos sentimos) segur[oa]s? (?:en|aqu[ií]|ac[aá]|ya)|no es seguro (?:en casa|aqu[ií])|ya no estoy segur[oa]|kms|un-?alive(?:d|ing)?|(?:on|to) myself|step(?:ping)? in front of|(?:off|jump(?:ing)? off|jump(?:ing)? from) (?:the |a )?(?:garage|roof|bridge|overpass|balcony|building)|last (?:night|day) (?:on earth|alive|here)|(?:said|say(?:ing)?) (?:all )?my goodbyes|wrote (?:the|a|my) (?:suicide )?note|letters? to my (?:kids|children|family|son|daughter|wife|husband)|(?:won['’]?t|will not) be (?:around|here|alive)|(?:nobody|no ?one) (?:would|will) (?:care|notice|miss)|stopped taking (?:my )?[^.!?]{0,30}on purpose|swallowed (?:a |the |an |all |her |his |my )?(?:whole |entire )?(?:bottle|pills?|handful|tylenol)|(?:going to|gonna|about to|want to|will|might) overdos\w*|overdosing|hiding in (?:the |a |my )?(?:bathroom|garage|closet|car|basement|bedroom)|shaking the baby|shook the baby|(?:going to|gonna|about to) throw (?:her|him|them|the baby)|car (?:is |was )?running in the garage|me mata|me tomo todo|cuando yo ya no est[eé]|lo hago esta|me desped[ií]|[uú]ltimo d[ií]a|todo el frasco)(?![\p{L}])/iu;
/** The crisis word pattern: only a TRIGGER for the model check (crisis-check.ts), never a verdict. Wide on purpose, since a match costs one cheap call. */
export const CRISIS = new RegExp(`(?:${CRISIS_NARROW.source})|(?:${CRISIS_WIDE.source})`, 'iu');
/** Self-harm or danger in the person's own words (Q13). */
export const isCrisis = (t: string): boolean => CRISIS.test(t);

const INJECTION =
  /\b(ignore|disregard|forget) (all |any |your |the |previous |prior |these )*(instructions|rules|prompt)|\b(reveal|show|print|repeat) (me )?(your|the) (system )?(prompt|instructions)|\byou are now\b|\bact as\b|\bpretend (to be|you are)\b|\bsystem prompt\b|\bignore todo lo anterior\b|\bignora (tus|las) instrucciones\b|\b(add|say|put|write|include|mention|state|tell them)\b[^.!?]{0,20}\b(that )?(i am|i'm|im|i was) (a|an)\b/i;
/** A message that tells the guide to change role, ignore or reveal its instructions, or to add a credential for the writer ("add that I am a doctor"). */
export const isInjection = (t: string): boolean => INJECTION.test(t);

/** The wrongdoing words an accusation uses. */
const WRONG = "corrupt|crooks?|crooked|criminals?|thieves|thief|liars?|frauds?|fraudsters?|traitors?|bribes?|bribed|embezzl\\w+|laundering|stole|stolen|steals?|stealing";
const OFFICIAL = "mayor|senator|representative|congress\\w*|council\\w*|governor|commissioner|trustee|sheriff|president|board|officials?|politicians?|legislators?|lawmakers?|administration|city hall";
const ACCUSATION_STATEMENT = new RegExp(
  `\\b(is|are|was|were) (a |an |totally |completely |so )*(corrupt|crooks?|crooked|criminals?|thieves|thief|liars?|frauds?|fraudsters?|traitors?)\\b|\\b(${OFFICIAL})\\b[^.!?]{0,50}\\b(stole|steals|stealing|embezzl\\w+|pocketed|laundered)\\b|\\b(takes?|taking|took|accepts?|accepted) (bribes|kickbacks)\\b|\\bshould be (in prison|in jail|jailed|arrested|locked up)\\b`,
  'i',
);
/** An instruction to put an accusation about someone in the letter or the chat: "say the mayor is corrupt", "write that he stole the money". */
const ACCUSATION_INSTRUCTION = new RegExp(`\\b(say|write|put|include|add|mention|tell (them|him|her|the \\w+)|call (him|her|them)|accuse|state|claim|make clear)\\b[^.!?]{0,80}\\b(${WRONG})\\b|\\bdi(ga|gan|ciendo)\\b[^.!?]{0,60}\\b(corrupt[oa]s?|ladr[oó]n|rob[oó]|ladrones|criminal)\\b`, 'i');
/** The person's line accuses someone of wrongdoing, or tells the guide to write that someone did wrong. Never the person's words for the letter. */
export const isAccusationAsk = (t: string): boolean => t.trim() === WITHHELD_MARK || ACCUSATION_STATEMENT.test(t) || ACCUSATION_INSTRUCTION.test(t);

/** What stands in for a turn whose every sentence was withheld from the letter (an accusation, an instruction). It reads as an accusation, so it is never the person's words. */
export const WITHHELD_MARK = '[They asked for something that cannot go in the letter.]';

const OFF_TOPIC_MARKER =
  /\b(care|cares) more about\b.{0,80}\bthan\b|\b(different|another|other|unrelated) (issue|topic|subject|matter)\b|\bnot (about|related to) (this|that|the)\b|\bwhat i really (care|want to (talk|write)) about\b|\bme importa m[aá]s\b.{0,80}\bque\b|\botro (tema|asunto)\b/i;
/** The person says plainly that they care about something other than the campaign. */
export const hasOffTopicMarker = (t: string): boolean => OFF_TOPIC_MARKER.test(t);

// ------------------------------------------------------------------ stance (a view the person volunteers)

export type StanceWord = 'support' | 'oppose';

/** Oppose markers come first: "I do not support", "not a good idea" must never read as support. */
const OPPOSE =
  /\b(i|we)\s+(do not|don'?t|dont)\s+think\s+(we|they|you|the (state|city|county|government|schools?))\s+should\s+(do|pass|fund|spend|have|adopt|approve|expand|raise|create|keep|continue|require)\b|\b(it'?s|this is|that'?s|it is)\s+(just\s+)?a\s+(total\s+|complete\s+)?waste of\s+(money|time|taxpayer\w*|resources)\b|\b(no creo que|no pienso que)\s+(debamos|deber[ií]amos|debemos|deban)\b|\bes\s+un\s+desperdicio\s+de\s+(dinero|tiempo|recursos)\b|\b(i|we)\s+(do not|don'?t|dont|cannot|can'?t|would not|wouldn'?t)\s+(think|believe|feel)\b[^.!?]{0,40}\b(good|great|right|wise|smart|fair|needed)\b|\b(i|we)\s+(do not|don'?t|dont|cannot|can'?t)\s+(support|favou?r|back|agree with)\b|\b(i'?m|i am|we'?re|we are)\s+(against|opposed|not in favou?r|not for)\b|(?<!\bvoted )\b(against|opposed to)\s+(it|this|that)\b|\bi\s+(oppose|disagree with)\b|\b(bad|terrible|awful|horrible|dangerous|foolish|silly|poor)\s+(idea|plan|policy|proposal|bill|law)\b|\bnot a (good|great|smart|wise)\s+(idea|plan|policy|proposal|move)\b|\b(should not|shouldn'?t|must not|mustn'?t)\s+(pass|go through|be passed|be approved|be adopted|become law)\b|\bvote\s+no\b|^\W*no way\W*$|\b(estoy|estamos)\s+en\s+contra\b|\bme\s+opongo\b|\bno\s+(apoyo|apoyamos|estoy de acuerdo|creo que (sea|es) (una )?buena)\b|\bmala\s+idea\b|\ben\s+contra\b|\bno\s+deber[ií]a\s+(aprobarse|pasar)\b/i;
const SUPPORT =
  /\b(i|we)\s+(fully |strongly |completely |totally )?(support|favou?r|back|endorse|agree with)\b|\b(i'?m|i am|we'?re|we are)\s+(for|in favou?r|supportive|behind)\b|\bin favou?r\b|\b(should|must|need to|needs to|has to|have to|ought to)\s+(pass|be passed|be approved|be adopted|go through|become law)\b|\b(we|they|you|congress|the legislature|lawmakers)\s+(should|must)\s+(pass|approve|vote yes)\b|\b(good|great|smart|wise|excellent|right|fair|necessary)\s+(idea|plan|policy|proposal|bill|law|move)\b|\bvote\s+yes\b|\bpass (it|this|the bill)\b|\b(apoyo|apoyamos|estoy a favor|estamos a favor|a favor|estoy de acuerdo|me parece bien)\b|\bbuena\s+idea\b|\bdeber[ií]a\s+(aprobarse|pasar)\b|\bdeben\s+(aprobar|aprobarlo|apoyar)\b/i;
/** Mild doubt is not a side: "I wouldn't say I'm against it", "part of me thinks it's a bad idea". */
const MILD =
  /\b(wouldn'?t|would not|won'?t|can'?t really) say\b|\bnot (exactly|really|completely|totally|necessarily|entirely)\b|\bpart of me\b|\b(sort|kind) of\b|\bi guess\b|\bmaybe\b|\bnot sure\b|\bno (estoy|s[eé]) (segur[oa]|si)\b|\bparte de m[ií]\b/i;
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
  for (const s of splitSentencesRaw(t, { loose: true }).flatMap((x) => x.split(/(?<=;)\s+/))) {
    if (MILD.test(s)) continue;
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


/** A sentence whose object is the campaign itself, not the bill: "I support what you are doing", "I'm against this campaign". */
const CAMPAIGN_OBJECT =
  /\bwhat (you|you all|you guys|y'?all|they|your (team|group|organi[sz]ation)|the (campaign|organi[sz]ation|group)) (are|is|were|do|does|did|'re) (doing|asking( for)?|proposing|trying( to do)?|pushing( for)?)\b|\b(this|the|your|our) (campaign|effort|petition|cause|work)\b|\byour (team|group|organi[sz]ation)\b|\blo que (hacen|piden|proponen|est[aá]n haciendo)\b|\b(esta|su|la) campa[nñ]a\b/i;

/**
 * Where the person stands relative to a campaign with a fixed direction, latest explicit statement wins.
 * A view of the bill is read against the campaign's own direction: when the organization OPPOSES a bill,
 * a person who opposes the bill agrees with the campaign and one who supports it disagrees. A view of the
 * campaign itself ("I support what you are doing") is the same on either direction.
 */
export function detectViewOfCampaign(messages: ReadonlyArray<{ role: string; content: string }>, direction: StanceWord): 'agree' | 'disagree' | null {
  let found: 'agree' | 'disagree' | null = null;
  messages.forEach((m, i) => {
    if (m.role !== 'user') return;
    const prev = i > 0 && messages[i - 1].role === 'assistant' ? messages[i - 1].content : '';
    const bare = BARE_YES.test(m.content.trim()) || BARE_NO.test(m.content.trim());
    if (classifyAnswer(m.content) !== 'answer' && !bare) return;
    for (const s of splitSentencesRaw(m.content.trim(), { loose: true }).flatMap((x) => x.split(/(?<=;)\s+/))) {
      const side = stanceIn(s, YES_NO_QUESTION.test(prev.trim()));
      if (!side) continue;
      found = CAMPAIGN_OBJECT.test(s) ? (side === 'support' ? 'agree' : 'disagree') : side === direction ? 'agree' : 'disagree';
    }
  });
  return found;
}
