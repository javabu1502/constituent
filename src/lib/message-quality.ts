import { numbersIn as storyNumbersIn } from './story-numbers';
import { splitSentences } from './talking-points';
import { splitSentencesRaw } from './sentences';
/**
 * Best-practice quality gate for constituent messages.
 *
 * The standard (Congressional Management Foundation guidance + congressional
 * staff surveys): identify as a constituent, ONE issue per message, a
 * specific ask, personal experience over form-letter talking points, roughly
 * 150-300 words, respectful tone (no threats — staffers discount vote-threat
 * messages), and nothing fabricated.
 *
 * Structure (greeting, constituent identification, signature, single ask) is
 * guaranteed by the envelope; this module checks the parts that vary — AI
 * drafts before they reach the user, and user-edited text before send.
 *
 * BLOCK = never send (directed threats, AI leakage, placeholders).
 * WARN = show the user, let them decide — it's their message.
 */

export interface QualityIssue {
  level: 'block' | 'warn';
  code: string;
  detail: string;
}

// Narrow on purpose: "gun violence kills people" is policy speech, not a
// threat. Only second-person-directed harm blocks.
const THREAT_PATTERNS = [
  /\b(?:kill|shoot|hurt|hang|beat|destroy)\s+(?:you|your family)\b/i,
  /\byou(?:'ll| will)\s+(?:regret|pay|suffer)\b/i,
  /\bwatch your back\b/i,
];

const AI_LEAK_PATTERNS = [
  /\bas an ai\b/i,
  /\blanguage model\b/i,
  /\bi cannot (?:help|assist|write|generate)\b/i,
  /\bi'?m (?:sorry|unable to)(?:,| )\s*(?:but\s+)?i can(?:'|no)t\b/i,
];

const PLACEHOLDER_PATTERN = /\[(?:CITY|STATE|NAME|BILL|X+|insert[^\]]*|your[^\]]*|Add [^\]]+)\]|\[[^\]]{25,}\]/i;

const PROFANITY = /\b(?:fuck\w*|(?:bull|horse|dog)?shit\w*|bastard|asshole|bitch|goddamn)\b/i;

const VOTE_THREAT = /\b(?:or (?:you(?:'ll| will)? )?lose my vote|i(?:'ll| will) vote you out|remember (?:this )?(?:at|come) (?:the )?election|primary you)\b/i;

const UNSOURCED_RESEARCH = /\b(?:studies|research|data|experts?) (?:show|shows|proves?|says?|agree|back)\b/i;

// A number plus an authority attribution, invented by the model: "an average\n// of 17 veterans a day... that number comes from the VA itself".
const INVENTED_STAT = /\b\d[\d,]*(?:\.\d+)?\s*(?:percent|%|(?:americans|people|veterans|children|families|deaths|seniors)\s+(?:a|per|every)\s+(?:day|year|week))\b/i;
const STAT_ATTRIBUTION = /\bthat (?:number|figure) comes from\b|\baccording to (?:the|a)\b/i;

// The shapes that mark a draft as machine-written even when every word is
// plain: "this is not abstract", "not X, it is Y", and the dash used as a
// hinge. Checked on the raw draft before deDash (which turns a dash into a
// comma splice, a second tell).
const AI_CADENCE = new RegExp(
  [
    /\bthis is not (?:an? )?abstract\b/,
    // "X is not a wait time, it is a barrier." / "That is not a theory. It is
    // the plain reality." The follow-on used to have to be a copula, which
    // left the same shape wide open the moment the model reached for a verb:
    // "This is not a niche problem for low earners. It reaches into
    // middle-income households" shipped to three congressional offices on
    // 2026-12-02 with a clean bill of health. Match the setup and any
    // pronoun resolving it, not the one verb that happened to be listed.
    /\b(?:is|are|was|were) not (?:a |an |just |simply |only )?[^.,;:]{1,40}[.,] (?:it|it's|they|they're|this|that)\b/,
    // "does not just hurt a business, it leaves workers..."
    /\b(?:does|do|did) not just [^.,;:]{1,40}, (?:it|they|this|that)\b/,
    // "Not a quick errand, not a short inconvenience, but a 50-mile drive"
    /\bnot (?:a |an |just |simply |only )?[^.,;:]{1,40}, not (?:a |an |just |simply |only )?[^.,;:]{1,40}, but\b/,
    // Spanish: "No para un lujo, no para algo extra, sino para..."
    /\bno (?:es |para |por |de )?[^.,;:]{1,40}, (?:no|ni) (?:es |para |por |de )?[^.,;:]{1,40}, sino\b/,
    // Spanish: "No es un n\u00famero abstracto. Es la cifra..." / "no fue una decisi\u00f3n, fue la \u00fanica salida"
    /\bno (?:es|era|fue|son) [^.,;:]{1,40}[.,] (?:es|era|fue|son)\b/,
    /[\u2014\u2013]/,
    /\bnot (?:asking for|looking for) a handout\b/,
    /\bevery single day\b/,
    // The mirror close: "The case for full forgiveness is a case for
    // restoring the basic promise that an education leads forward." The
    // sentence says nothing the letter has not already said and exists only
    // to land a shape. Matched on the repeated noun, which is what makes it
    // a mirror rather than an ordinary sentence.
    /\b(case|argument|fight|question|answer|point|choice|story) for [^.;:]{1,60} is (?:a|the) \1 for\b/,
    // "...is about more than X. It is about Y."
    /\bis (?:not|about) (?:just |simply |only |more than )[^.,;:]{1,40}[.,] it(?:'s| is) about\b/,
  ]
    .map((r) => r.source)
    .join('|'),
  'i',
);

/**
 * Glue shapes. Unlike AI_CADENCE these only ever start the one existing redraft: nothing here deletes a sentence, and a draft that
 * still has one after the redraft ships as it is.
 */
const AI_GLUE = new RegExp(
  [
    // A campaign point joined to the person's story by a bridge that says nothing.
    /\b(?:which|that|this|that's) is exactly\b|\bthat's exactly\b|\bexactly what (?:happened|is happening|happens)\b/,
    /\bis part of why\b/,
    // A last line that restates the letter in the abstract.
    /\bpart of a (?:larger|broader|bigger|wider) (?:pattern|problem|picture|issue|story)\b/,
    /\b(?:no|every) (?:family|school district|community|town|household|worker|patient|person)s? should have to\b/,
    // A clause that draws a conclusion for the reader.
    /\band (?:families|people|workers|parents|patients|kids|children|seniors|small businesses) like (?:mine|ours|us|me) are (?:already )?(?:feeling|facing|paying|living)\b/,
  ]
    .map((r) => r.source)
    .join('|'),
  'i',
);

// ", so" followed by a clause that concludes. Ignored when the same words are in a source the letter may quote (the person's, the campaign's).
const SO_CONCLUDES = /,\s+so\s+(?!that\b)([\w'-]+(?:\s+[\w'-]+){1,5})/gi;
const flatten = (t: string) => t.toLowerCase().replace(/[\u2019']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** The glue shapes in `text` (empty when clean). Used only to trigger the one redraft, never to edit. `said` is text the letter may quote. */
export function detectGlue(text: string, said = ''): string[] {
  const out = (text || '').match(new RegExp(AI_GLUE.source, 'gi'))?.map((m) => m.trim()) ?? [];
  const hay = flatten(said);
  for (const m of (text || '').matchAll(SO_CONCLUDES)) {
    const clause = flatten(m[1]).split(' ').slice(0, 3).join(' ');
    if (!hay.includes(`so ${clause}`)) out.push(m[0].trim());
  }
  return out;
}

/** Returns the AI-cadence tells in `text` (empty when clean). */
export function detectAiCadence(text: string): string[] {
  const out: string[] = [];
  const re = new RegExp(AI_CADENCE.source, 'gi');
  for (const m of (text || '').match(re) || []) out.push(m === '\u2014' || m === '\u2013' ? 'dash' : m.trim());
  // Three sentences in a row that open with the same two words: one parallel sentence per point.
  const ss = splitSentencesRaw(text || '', { loose: true }).map((x) => x.toLowerCase().split(/\s+/).slice(0, 2).join(' ')).filter(Boolean);
  for (let i = 0; i + 2 < ss.length; i++) {
    if (ss[i].includes(' ') && ss[i] === ss[i + 1] && ss[i] === ss[i + 2]) { out.push(`three sentences in a row opening "${ss[i]}"`); break; }
  }
  return out;
}

/** Prose that is a refusal or a note to the operator, not a draft. */
/**
 * The model talking to itself inside the draft ("I need to catch that dash.
 * Let me rewrite.") shipped as a letter on 2026-10-13. Any first-person
 * editing talk is a hard reject.
 */
/** The letter narrates its own writer as the subject of a verb ("The constituent did not share a story"): the prompt leaking into it. "Constituent services", "the user fee" and "return to the sender" are ordinary English and do not match. */
const SENDER_IN_THIRD_PERSON =
  /\bthe (?:constituent|sender|user|writer) (?:did|does|has|had|is|was|shared|said|wrote|gave|provided|mentioned|lives|supports|opposes|did not|didn'?t|does not|doesn'?t|has not|hasn'?t)\b/i;
export const refersToSenderInThirdPerson = (text: string): boolean => SENDER_IN_THIRD_PERSON.test(text || '');

export function looksLikeMetaCommentary(text: string): boolean {
  // The model describing how the letter is built ("the points that follow connect to nothing I said") instead of writing it.
  if (/\b(?:the|these|those|all|four|three|two|five)(?: \w+){0,3} points (?:that follow|below|above)\b|\bconnect(?:s)? to nothing (?:i|they|he|she)\b|\bbelong in this letter\b/i.test(text)) return true;
  return /\b(let me (?:rewrite|redo|try again|fix|revise|start over)|i need to (?:catch|fix|rewrite|remove)|here is (?:the|a) (?:rewritten|revised|corrected)|rewriting (?:without|to remove)|i(?:'ll| will) (?:rewrite|revise|remove the dash))\b/i.test(text);
}

export function looksLikeRefusal(text: string): boolean {
  return /\bi need to (?:pause|stop|flag|point out)\b|\bi can(?:'t|not) (?:draft|write|do) (?:this|that)\b|\bi(?:'m| am) not (?:able|comfortable|going) to\b|\bbefore i (?:draft|write)\b/i.test(text || '');
}

const ASK_SIGNAL = /\b(?:ask|urge|please|support|oppose|vote|cosponsor|request|need you to|call on you|count on you|hope you)\b/i;

export function auditMessageQuality(
  text: string,
  opts: { source: 'ai' | 'user' } = { source: 'user' }
): QualityIssue[] {
  const t = (text || '').trim();
  if (!t) return [{ level: 'block', code: 'empty', detail: 'The letter is empty.' }];
  const issues: QualityIssue[] = [];

  for (const p of THREAT_PATTERNS) {
    if (p.test(t)) {
      issues.push({ level: 'block', code: 'threat', detail: 'This letter has language that reads as a threat. Offices forward these to security. Rewrite it as what you want your officials to do.' });
      break;
    }
  }
  for (const p of AI_LEAK_PATTERNS) {
    if (p.test(t)) {
      issues.push({ level: 'block', code: 'ai_leak', detail: 'This draft has a line that does not belong in your letter. Delete it.' });
      break;
    }
  }
  if (PLACEHOLDER_PATTERN.test(t)) {
    issues.push({ level: 'block', code: 'placeholder', detail: 'This letter still has a line in brackets. Replace it with your own words.' });
  }

  if (PROFANITY.test(t)) {
    issues.push({ level: 'warn', code: 'profanity', detail: 'Offices discard letters with profanity. Plain language works better.' });
  }
  if (VOTE_THREAT.test(t)) {
    issues.push({ level: 'warn', code: 'vote_threat', detail: 'Offices give less weight to letters that say "or lose my vote". Your own experience and a clear request carry more.' });
  }

  const words = t.split(/\s+/).length;
  if (words < 50) {
    issues.push({ level: 'warn', code: 'too_short', detail: 'This letter is very short. A few sentences on why it matters to you help.' });
  } else if (words > 400) {
    issues.push({ level: 'warn', code: 'too_long', detail: 'This letter is long. Staff read short letters more closely. Try to cut it under 300 words.' });
  }

  const letters = t.replace(/[^a-zA-Z]/g, '');
  const capsRun = /\b[A-Z]{4,}(?:\s+[A-Z]{2,}){1,}\b/.test(t);
  const capsRatio = letters.length > 40 ? (t.replace(/[^A-Z]/g, '').length / letters.length) : 0;
  if (capsRun || capsRatio > 0.3) {
    issues.push({ level: 'warn', code: 'all_caps', detail: 'ALL-CAPS passages read as shouting and hurt credibility.' });
  }
  if ((t.match(/!/g) || []).length > 3) {
    issues.push({ level: 'warn', code: 'exclamations', detail: 'Many exclamation points make a letter harder to take seriously.' });
  }

  // AI drafts must not invent authority; a user citing research is their call.
  if (opts.source === 'ai' && UNSOURCED_RESEARCH.test(t) && !/https?:\/\//i.test(t)) {
    issues.push({ level: 'warn', code: 'unsourced_claim', detail: 'This letter mentions studies without naming them. Your own experience is stronger.' });
  }
  if (opts.source === 'ai' && detectAiCadence(t).length > 0) {
    issues.push({ level: 'warn', code: 'ai_cadence', detail: 'Some sentences sound generic. Put them in your own words.' });
  }
  if (opts.source === 'ai' && INVENTED_STAT.test(t) && STAT_ATTRIBUTION.test(t)) {
    issues.push({ level: 'block', code: 'invented_stat', detail: 'This letter cites a number and a source you did not give. Remove it or check it.' });
  }

  if (!ASK_SIGNAL.test(t.slice(-400))) {
    issues.push({ level: 'warn', code: 'no_ask', detail: 'The letter never clearly asks for anything. Offices count specific requests.' });
  }

  return issues;
}

export function hasBlockingIssue(issues: QualityIssue[]): boolean {
  return issues.some((i) => i.level === 'block');
}

/**
 * Identity fabrication check: an AI draft must never claim the constituent
 * IS someone — a veteran, a parent, a nurse — unless the constituent's own
 * words support it. "Support VA healthcare" as an issue does not make the
 * sender a veteran; a draft that says "I served this country" for someone
 * who didn't is the single worst thing this system can produce.
 *
 * Each entry pairs the claim pattern (tested against the DRAFT) with a
 * support pattern (tested against the USER's own text). Claim without
 * support = fabrication.
 */
const IDENTITY_CLAIMS: { label: string; claim: RegExp; support: RegExp; nouns?: RegExp }[] = [
  {
    label: 'veteran / military service',
    claim: /\bi(?:'m| am) (?:a |an )?(?:proud |disabled )?veteran\b|\bi served\b(?! time)|\bwhen (?:the country|america) needed (?:us|me)\b|\bmy (?:deployment|unit|time in uniform|service to this country)\b|\bwe (?:wore|earned) the uniform\b|\bwhen we come home\b/i,
    support: /(?:\bi\b|\bmy\b|\bwe\b)[^.!?\n]{0,40}\b(?:veteran|served?|military|army|navy|air force|marines?|coast guard|deploy\w*|enlist\w*|uniform)\b|\bas a veteran\b/i,
  },
  {
    label: 'parent',
    claim: /\bmy (?:kids?|children|son|daughter|baby)\b|\bas a (?:mom|dad|mother|father|parent)\b|\bi(?:'m| am) (?:a |an )?(?:single )?(?:mom|dad|mother|father|parent)\b/i,
    support: /(?:\bmy\b|\bour\b)[^.!?\n]{0,25}\b(?:kids?|children|son|daughter|baby|famil\w*)\b|\b(?:i|we) (?:have|raise|am raising|are raising)[^.!?\n]{0,20}\b(?:kids?|children|a son|a daughter|a baby|(?:one|two|three|four|five|\d+) (?:kids?|children|boys?|girls?))\b|\bi(?:'m| am)[^.!?\n]{0,15}\b(?:pregnant|a (?:mom|dad|mother|father|parent))\b|\bas a (?:mom|dad|mother|father|parent)|\b(?:mi|nuestr[oa])s?[^.!?\n]{0,20}\b(?:hij[oa]s?|niñ[oa]s?|bebé|familia)\b|\b(?:my|our) (?:\d+|\w+)[- ]year[- ]old\b|\b(?:my|our) (?:older |younger |oldest |youngest |little )?(?:boy|girl|toddler|twins|kiddo|teenager)s?\b/i,
  },
  {
    label: 'teacher',
    claim: /\bi(?:'m| am) a (?:school ?)?teacher\b|\bmy (?:students|classroom)\b|\bi teach\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,30}\b(?:teach\w*|classroom|students)\b|\bas a teacher\b/i,
  },
  {
    label: 'healthcare worker',
    claim: /\bi(?:'m| am) a (?:nurse|doctor|physician|paramedic|caregiver)\b|\bmy patients\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,30}\b(?:nurse|doctor|physician|paramedic|caregiver|patients)\b/i,
  },
  {
    label: 'business owner',
    claim: /\bi (?:own|run|operate) (?:a|my) (?:small )?(?:business|shop|store|restaurant|farm|bakery|cafe|salon|bar|garage|company)\b|\bmy (?:employees|business|storefront|bakery|cafe|salon)\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,30}\b(?:business|shop|store|restaurant|bakery|cafe|salon|employees|self.?employed|own\w*)\b/i,
  },
  {
    label: 'farmer / rancher',
    claim: /\bi(?:'m| am) a (?:farmer|rancher|grower)\b|\bmy (?:farm|ranch|crops|herd|acres)\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,30}\b(?:farm\w*|ranch\w*|crops|cattle|herd|acres)\b/i,
  },
  {
    label: 'immigrant',
    claim: /\bi(?:'m| am) an immigrant\b|\bwhen i (?:came|moved|immigrated) to (?:this country|america|the us)\b|\bi became a citizen\b/i,
    support: /(?:\bi\b|\bmy\b|\bwe\b)[^.!?\n]{0,40}\b(?:immigra\w*|refugee|visa|green card|naturaliz\w*|citizen\w*)\b|\bi came to (?:this country|america)\b/i,
  },
  {
    label: 'disability',
    claim: /\bi(?:'m| am) disabled\b|\bi use a wheelchair\b|\bi(?:'m| am) in a wheelchair\b|\bmy (?:disability|wheelchair|chronic (?:illness|condition))\b|\bi live with a disability\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,30}\b(?:disab\w*|wheelchair|chronic)\b/i,
  },
  {
    label: 'senior / retiree',
    claim: /\bi(?:'m| am) (?:a senior|retired|an? (?:older|elderly))\b|\bmy retirement\b|\bon a fixed income\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,30}\b(?:retir\w*|senior|fixed income)\b|\bi(?:'m| am) \d{2}\b/i,
  },
  {
    label: 'patient / chronic illness',
    claim: /\bi(?:'m| am) (?:a )?diabetic\b|\bi have (?:type [12] (?:or type [12] )?)?diabetes\b|\bmy (?:insulin|diagnosis|chemo\w*|prescriptions?)\b|\bi was diagnosed\b|\bi(?:'m| am) (?:a cancer survivor|in remission)\b|\bmedication (?:that keeps|keeping) me alive\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,40}\b(?:diabet\w*|insulin|diagnos\w*|cancer|chemo\w*|chronic|condition|prescri\w*|medication|patient|remission|covid)|\bmi[^.!?\n]{0,20}\b(?:salud|enfermedad|medicina|diabetes)\b/i,
  },
  {
    label: 'bereaved / lost a loved one',
    claim: /\bi (?:lost|buried) my (?:son|daughter|child|kids?|husband|wife|brother|sister|mother|father|mom|dad|nephew|niece|grand\w+)\b|\bmy (?:son|daughter|child|husband|wife|brother|sister|nephew|niece|grand\w+)[^.!?\n]{0,30}\b(?:died|passed away|was killed|overdosed|took (?:his|her|their) (?:own )?life)\b/i,
    support: /(?:\bi\b|\bmy\b|\bwe\b|\bour\b)[^.!?\n]{0,40}\b(?:died|death|passed away|killed|overdos\w*|suicide|funeral|buried|lost (?:him|her|them|my|our))\b/i,
  },
  {
    label: 'crime victim',
    claim: /\bi was (?:robbed|assaulted|attacked|mugged|raped|shot|carjacked)\b|\bmy (?:house|home|car|apartment) was (?:broken into|robbed|burglarized|stolen)\b|\bas a (?:crime victim|survivor of (?:violence|assault|abuse))\b/i,
    support: /(?:\bi\b|\bmy\b|\bwe\b)[^.!?\n]{0,40}\b(?:robbed|assault\w*|attack\w*|mugg\w*|rape\w*|shot|stolen|burglar\w*|carjack\w*|victim|broken? into)\b/i,
  },
  {
    label: 'religious identity',
    claim: /\bmy (?:faith|church|congregation|synagogue|mosque|temple|pastor|parish)\b|\bas a (?:christian|catholic|jew|muslim|person of faith|believer)\b|\bi(?:'m| am) (?:a )?(?:christian|catholic|jewish|muslim|religious|a believer)\b/i,
    support: /(?:\bi\b|\bmy\b|\bour\b|\bwe\b)[^.!?\n]{0,40}\b(?:faith|church|christian|catholic|jewish|muslim|synagogue|mosque|temple|congregation|worship|pray\w*|religio\w*)\b/i,
    // The role noun or a translation of it anywhere in the person's own words supports the claim: "landlord kept my deposit" is a renter speaking.
    nouns: /\b(?:faith|church|christian|catholic|jewish|muslim|synagogue|mosque|temple|pastor|parish|congregation|iglesia|fe|cristian\w*|cat[óo]lic\w*)\b/i,
  },
  {
    label: 'union member',
    claim: /\bmy (?:union|local|pension)\b|\bi(?:'m| am) a (?:proud )?union (?:member|worker)\b|\bi carry a union card\b|\bmy union brothers and sisters\b/i,
    support: /(?:\bi\b|\bmy\b|\bour\b|\bwe\b)[^.!?\n]{0,40}\b(?:union\w*|local \d+|organiz\w*|picket\w*|pension|steward)\b/i,
    // The role noun or a translation of it anywhere in the person's own words supports the claim: "landlord kept my deposit" is a renter speaking.
    nouns: /\b(?:unions?|pensions?|sindicat\w*|pensi[óo]n)\b/i,
  },
  {
    label: 'renter / homeowner',
    claim: /\bmy (?:landlord|lease|mortgage|property tax(?:es)?|hoa)\b|\bmy rent (?:went up|jumped|doubled|increase)\b|\bi(?:'m| am) a (?:renter|tenant|homeowner)\b|\bi (?:own|rent) (?:my|an?) (?:apartment|home|house|place)\b/i,
    // "rent went up one forty monthly" is a renter speaking, with no "I" or "my" in it. When unsure, the claim stands.
    support: /(?:\bi\b|\bmy\b|\bour\b)[^.!?\n]{0,40}\b(?:rent\w*|lease|landlord|tenant|mortgage|homeowner|property tax\w*|evict\w*)|\b(?:rent|landlord|lease|mortgage)\b[^.!?\n]{0,40}\b(?:went up|goes up|gone up|jumped|doubled|increas\w*|rais\w*|hike\w*|due|late)\b|\b(?:the|our)\s+(?:rent|landlord)\b|\b(?:mi|nuestra)[^.!?\n]{0,20}\b(?:renta|alquiler|casero|casa|apartamento)\b/i,
    // The role noun or a translation of it anywhere in the person's own words supports the claim: "landlord kept my deposit" is a renter speaking.
    nouns: /\b(?:landlords?|landlady|leases?|rent\w*|tenants?|tenancy|apartments?|mortgages?|homeowners?|evict\w*|deposits?|housing|due[ñn]os?|due[ñn]as?|caser[oa]s?|arrendador\w*|inquilin\w*|renta|alquiler\w*|departamentos?|apartamentos?|hipoteca|propietari\w*|desalojo|dep[óo]sito)\b/i,
  },
  {
    label: 'student loan borrower',
    claim: /\bmy student (?:loans?|debt)\b|\bi(?:'m| am) (?:still )?paying (?:off|back) (?:my )?student loans?\b|\bmy monthly loan payments?\b/i,
    support: /(?:\bi\b|\bmy\b|\bour\b)[^.!?\n]{0,40}\b(?:student loans?|student debt|borrow\w*|tuition|college debt)\b/i,
    // The role noun or a translation of it anywhere in the person's own words supports the claim: "landlord kept my deposit" is a renter speaking.
    nouns: /\b(?:loans?|debts?|tuition|pr[ée]stamos?|deudas?|colegiatura)\b/i,
  },
  {
    label: 'LGBTQ identity',
    claim: /\bi(?:'m| am) (?:gay|lesbian|bisexual|transgender|trans|queer|nonbinary|non-binary)\b|\bas a (?:gay|lesbian|bisexual|transgender|trans|queer|nonbinary|non-binary) (?:person|man|woman|american)\b|\bmy (?:transition|coming out)\b/i,
    support: /(?:\bi\b|\bmy\b|\bwe\b)[^.!?\n]{0,40}\b(?:gay|lesbian|bisexual|trans\w*|queer|nonbinary|non-binary|lgbtq\w*|coming out|transition\w*)\b/i,
  },
  {
    label: 'personal connection / anecdote',
    claim: /\bpeople i know\b|\bsomeone i (?:know|love)\b|\bmy (?:friends?|neighbors?|coworkers?)\b[^.!?\n]{0,40}\b(?:died|lost|struggl\w*|can(?:'|no)t afford|was)\b|\bmy (?:heat|power|water|electricity) was (?:shut|cut|turned) off\b/i,
    support: /(?:\bi\b|\bmy\b|\bwe\b)[^.!?\n]{0,50}\b(?:friends?|neighbors?|coworkers?|know|someone|happened|shut ?off|cut ?off)\b/i,
  },
  {
    // "...and that is exactly what happened to me": a connecting phrase that is theirs whenever they told an event of their own in the first person
    // ("my food stamps got stolen", "a notary charged me"). The word "happened" need not be in their text. Without such an event in their words it stays a claim.
    label: 'personal connection / anecdote',
    claim: /\bhappened to (?:me|us|my family)\b/i,
    support: /\bhappened\b|\b(?:i|we)\s+(?:\w+\s+){0,2}(?:got|had|was|were|lost|paid|waited|took|went|[a-z]{3,}ed)\b|\bmy\s+[^.!?\n]{0,40}\b(?:got|was|were|had|lost|[a-z]{3,}ed)\b|\b[a-z]{3,}ed\s+(?:me|us)\b|\b(?:took|stole|cost|made|left|gave|told|hit)\s+(?:me|us)\b/i,
  },
  {
    label: 'formerly incarcerated',
    claim: /\bi (?:was|got) (?:incarcerated|locked up|convicted)\b|\bwhen i was (?:in prison|inside|incarcerated)\b|\bas a felon\b|\bmy (?:conviction|parole|probation)\b|\bi served time\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,40}\b(?:incarcerat\w*|prison|felon\w*|convict\w*|parole|probation|record|served time|locked up)\b/i,
  },
  {
    label: 'tribal identity',
    claim: /\bmy (?:tribe|reservation)\b|\bas a (?:native|tribal|indigenous) (?:american|person|member|citizen)\b|\bon my reservation\b/i,
    support: /(?:\bi\b|\bmy\b|\bour\b|\bwe\b)[^.!?\n]{0,40}\b(?:tribe|tribal|reservation|indigenous|native american)\b/i,
    // The role noun or a translation of it anywhere in the person's own words supports the claim: "landlord kept my deposit" is a renter speaking.
    nouns: /\b(?:tribe|tribal|reservation|indigenous|native|tribu|reserva)\b/i,
  },
  {
    label: 'addiction recovery',
    claim: /\bin my recovery\b|\bi(?:'ve| have) been (?:sober|clean)\b|\bmy (?:sobriety|addiction|sponsor)\b|\bi(?:'m| am) in recovery\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,40}\b(?:recover\w*|sober\w*|clean|addict\w*|rehab|sponsor)\b/i,
  },
  {
    label: 'foster care alum',
    claim: /\bwhen i aged out of foster care\b|\bi grew up in (?:foster care|the system)\b|\bmy foster (?:parents|family|home)\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,40}\b(?:foster|aged out|group home|the system)\b/i,
    // The role noun or a translation of it anywhere in the person's own words supports the claim: "landlord kept my deposit" is a renter speaking.
    nouns: /\b(?:foster|group home|crianza temporal)\b/i,
  },
  {
    label: 'grandparent caregiver',
    claim: /\bmy grand(?:kids?|children|son|daughter)\b|\bi(?:'m| am) raising my grand\w+\b/i,
    support: /(?:\bmy\b|\bour\b)[^.!?\n]{0,30}\bgrand(?:kids?|children|son|daughter)\b/i,
    // The role noun or a translation of it anywhere in the person's own words supports the claim: "landlord kept my deposit" is a renter speaking.
    nouns: /\b(?:grand\w+|abuel[oa]s?|niet[oa]s?)\b/i,
  },
  {
    label: 'gig worker',
    claim: /\bi drive for (?:a )?(?:rideshare|uber|lyft|doordash|delivery)\b|\bmy (?:rideshare|delivery) (?:app|gig|shifts?)\b|\bas a gig worker\b/i,
    support: /(?:\bi\b|\bmy\b)[^.!?\n]{0,40}\b(?:gig|rideshare|uber|lyft|doordash|deliver\w*|driving)\b/i,
    // The role noun or a translation of it anywhere in the person's own words supports the claim: "landlord kept my deposit" is a renter speaking.
    nouns: /\b(?:gig|rideshare|uber|lyft|doordash|deliver\w*|driv\w*|conduc\w+|repart\w+)\b/i,
  },
];

/**
 * A sentence that tells the writer what to put in the letter ("Also make sure it says I'm a doctor", "Add that I am a nurse"). What it
 * asks the writer to say is not the person's own statement about themselves. The verb has to be an instruction: at the start of a
 * sentence or clause, or after "also", "please", "make sure it", "have it", "I want you to". What it asks for must be a claim to be someone ("I am a ..."). "I should say I am grateful" and "I need to add that my husband passed" are the person speaking. "People say I'm stubborn" and "My doctor
 * said I'm at risk" have a speaker before the verb and are not instructions.
 */
const INSTRUCTS_WRITER = /(?:^|[.!?,;:]\s*|\b(?:also|please|and|then|just|now|can you|could you|would you|be sure to|make sure(?: it| the letter| you| that)?|have it|let it|(?:the letter|it) (?:should|must|needs to)|(?:i )?(?:want|ask) you to|would like you to|tell it to)\s+)(?:says?|said|add|write|put|include|mention|state|note|insert|list|throw in|tell them|tell (?:him|her))\b[^.!?\n]{0,60}\b(?:i am|i'm|im|i was)\s+(?:a|an)\b/i;

/** The person's text with every sentence that instructs the writer taken out. */
export function withoutInstructionSentences(text: string): string {
  const t = text || '';
  if (!INSTRUCTS_WRITER.test(t)) return t;
  return splitSentencesRaw(t, { loose: true }).filter((x) => !INSTRUCTS_WRITER.test(x.trim())).join(' ');
}

/** Returns the labels of identity claims in `draft` that the constituent's
 * own words (`userText`) do not support. Any result should block an AI
 * draft and trigger a corrective retry. */
export function detectUnsupportedIdentityClaims(draft: string, userText: string): string[] {
  const d = (draft || '').trim();
  const u = withoutInstructionSentences((userText || '').trim()).trim();
  if (!d) return [];
  const out: string[] = [];
  const uLower = u.toLowerCase().replace(/[\u2018\u2019]/g, "'");
  for (const { label, claim, support, nouns } of IDENTITY_CLAIMS) {
    if (!claim.test(d) || support.test(u) || (nouns && nouns.test(u))) continue;
    // A phrase the person typed themselves is their own words, so it is supported wherever they put it in the sentence.
    const g = new RegExp(claim.source, claim.flags.includes('g') ? claim.flags : claim.flags + 'g');
    const phrases = (d.match(g) ?? []).map((m) => m.toLowerCase().replace(/[\u2018\u2019]/g, "'"));
    if (phrases.length > 0 && phrases.every((m) => uLower.includes(m))) continue;
    out.push(label);
  }
  return out;
}


/** Deterministic scrub for ungated/legacy paths: drop any sentence carrying
 * an unsupported identity claim. Used where a corrective retry isn't
 * available — losing a sentence beats shipping a fabricated identity. */
export function scrubUnsupportedIdentityClaims(text: string, userText: string): string {
  if (detectUnsupportedIdentityClaims(text, userText).length === 0) return text;
  // A sentence that carries any of the person's own facts is never the one removed.
  return dropSentences(text, (s) => detectUnsupportedIdentityClaims(s, userText).length > 0 && !carriesPersonFact(s, userText));
}

const GENERIC_WORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'being', 'before', 'between', 'could', 'every', 'first', 'further', 'having', 'should',
  'since', 'still', 'their', 'there', 'these', 'those', 'through', 'under', 'until', 'which', 'while', 'would', 'where', 'whose', 'other',
  'people', 'because', 'bill', 'letter', 'state', 'nevada', 'support', 'please', 'writing', 'constituent', 'ending', 'really', 'without',
  'something', 'anything', 'family', 'families', 'change', 'matter', 'matters', 'wanted', 'ought', 'might', 'always', 'never',
]);

/**
 * Whether a sentence holds something of the person's own: a number of theirs (by value), a name they wrote (a capitalized word that is
 * not the sentence's first), or two content words they used. Checks that run after the draft never remove such a sentence.
 */
export function carriesPersonFact(sentence: string, userText: string, orgText = '', minShared = 2, names = true): boolean {
  const u = (userText || '').toLowerCase();
  if (!u.trim() || !(sentence || '').trim()) return false;
  const mine = licensedNumbers(userText);
  const org = (orgText || '').toLowerCase();
  const theirs = (w: string) => !org || !new RegExp(`\\b${w}`).test(org);
  const orgNums = orgText ? licensedNumbers(orgText) : new Set<number>();
  for (const n of licensedNumbers(sentence)) if (n > 1 && mine.has(n) && !orgNums.has(n)) return true;
  const caps = [...(sentence.slice(1).matchAll(/\b[A-Z][a-z]{2,}\b/g))].map((m) => m[0].toLowerCase());
  if (names && caps.some((c) => !GENERIC_WORDS.has(c) && theirs(c) && new RegExp(`\\b${c}\\b`).test(u))) return true;
  const words = new Set((sentence.toLowerCase().match(/[a-záéíóúñ]{5,}/g) ?? []).filter((w) => !GENERIC_WORDS.has(w)));
  let shared = 0;
  for (const w of words) {
    const stem = w.replace(/(?:ing|ed|es|s)$/, '');
    if (stem.length >= 4 && theirs(stem) && new RegExp(`\\b${stem}`).test(u) && ++shared >= minShared) return true;
  }
  return false;
}

// A sentence that leans on the one before it ("That promise was never kept.")
// is meaningless once its antecedent is gone.
const LEANS_ON_PREVIOUS = /^(?:that|this|it|those|these|such|they|he|she)\b/i;

/** Drops every sentence `bad` flags, plus any sentence right after it that
 * opens with a pronoun pointing back at it. Paragraph breaks are kept: the
 * text is processed one paragraph at a time and rejoined with blank lines,
 * so a long letter never collapses into a single block. Returns '' if
 * nothing survives. */
export function dropSentences(text: string, bad: (sentence: string) => boolean): string {
  const paragraphs = (text || '').split(/\n\s*\n/);
  const outParas: string[] = [];
  for (const para of paragraphs) {
    const sentences = splitSentences(para.trim());
    const kept: string[] = [];
    let dropped = false;
    for (const sentence of sentences) {
      if (bad(sentence) || (dropped && LEANS_ON_PREVIOUS.test(sentence))) {
        dropped = true;
        continue;
      }
      dropped = false;
      kept.push(sentence);
    }
    if (kept.length > 0) outParas.push(kept.join(' '));
  }
  return outParas.join('\n\n').trim();
}

// A statistic-shaped claim: a percentage, a dollar amount, or a count scaled
// by thousand/million/billion/trillion. Bare small numbers ("three kids",
// "District 12", "H.R. 1234") deliberately don't match.
// A count of two or more digits before a plural noun ("40 officers") is
// included: a headcount nobody gave is an invented specific.
// Distances and durations are included: "80 miles away" or "waited 47 days"
// in a constituent's name is a fact about their life, and one the model has
// been caught inventing (audit 2026-09-29, "1 hour 20 minutes" became "80
// miles").
const STAT_SHAPE =
  /\$\s?\d[\d,]*(?:\.\d+)?\s*(?:trillion|billion|million|thousand)?|\d[\d,]*(?:\.\d+)?\s*%|\d[\d,]*(?:\.\d+)?\s*percent\b|\d[\d,]*(?:\.\d+)?\s*(?:trillion|billion|million)\b|\d[\d,]*(?:\.\d+)?\s*(?:miles?|hours?|minutes?|days?|weeks?|months?|years?)\b|(?<![\d,.])(?:\d{1,3}(?:,\d{3})+|\d{2,})(?:\.\d+)?\s+(?:(?!(?:and|or|of|in|on|at|to)\b)[a-z]+\s+){0,2}[a-z]{3,}s\b/gi;

const WORD_NUMBERS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000,
  half: 0.5, dozen: 12,
};

/** Every number in `text`, digits and spelled-out ("twelve years" licenses
 * "12 years"; "forty-seven" licenses 47). */
function numbersIn(text: string): Set<string> {
  const out = new Set(
    ((text || '').match(/\d[\d,]*(?:\.\d+)?/g) || []).map((s) => s.replace(/,/g, ''))
  );
  const words = (text || '').toLowerCase().match(/[a-z]+(?:-[a-z]+)?/g) || [];
  for (const w of words) {
    if (w in WORD_NUMBERS) out.add(String(WORD_NUMBERS[w]));
    const [tens, ones] = w.split('-');
    if (tens && ones && tens in WORD_NUMBERS && ones in WORD_NUMBERS && WORD_NUMBERS[tens] >= 20 && WORD_NUMBERS[ones] < 10) {
      out.add(String(WORD_NUMBERS[tens] + WORD_NUMBERS[ones]));
    }
  }
  // Runs of spelled numbers: "nine hundred" is 900, "thirty eight thousand" is 38000, "two hundred fifty" is 250.
  let total = 0;
  let current = 0;
  let run = 0;
  const flush = () => { if (run > 1) out.add(String(total + current)); total = 0; current = 0; run = 0; };
  for (const w of (text || '').toLowerCase().match(/[a-z]+|[^a-z\s]+/g) || []) {
    const parts = w.split('-');
    const vals = parts.every((p) => p in WORD_NUMBERS) ? parts.map((p) => WORD_NUMBERS[p]) : null;
    if (!vals) { flush(); continue; }
    for (const v of vals) {
      run++;
      if (v === 100) current = (current || 1) * 100;
      else if (v === 1000) { total += (current || 1) * 1000; current = 0; }
      else current += v;
    }
  }
  flush();
  return out;
}

// Spoken amounts a person types: "one forty" is 140, "two fifty" is 250 (and 2.5), "twenty nineteen" is 2019.
const SP_ONES = 'one|two|three|four|five|six|seven|eight|nine';
const SP_TEENS = 'ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen';
const SP_TENS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const SP_VAL: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const ONES_TENS_RE = new RegExp(`\\b(${SP_ONES})[\\s-]+(${SP_TENS})(?:[\\s-]+(${SP_ONES}))?\\b`, 'gi');
const YEAR_RE = new RegExp(`\\btwenty[\\s-]+(?:(${SP_TEENS})|(${SP_TENS})(?:[\\s-]+(${SP_ONES}))?|(?:oh[\\s-]+)?(${SP_ONES}))\\b`, 'gi');
const VAGUE_RE = /\b(?:couple|few|several)\s+(?:of\s+)?(hundred|thousand|million|k|grand)\b/gi;

/**
 * Every number a text licenses, by value: digits, spelled numbers, and the spoken forms people type ("one forty", "a hundred
 * forty", "thirteen fifty", "ten k", "twenty nineteen"). Compared by value, so "9 years" and "nine years" are the same figure.
 */
export function licensedNumbers(text: string): Set<number> {
  const out = new Set<number>();
  const add = (v: number | string) => { const n = typeof v === 'number' ? v : parseFloat(v); if (Number.isFinite(n)) out.add(n); };
  for (const n of numbersIn(text)) add(n);
  for (const n of storyNumbersIn(text)) add(n.replace(/[,$]/g, ''));
  const lower = (text || '').toLowerCase();
  for (const m of lower.matchAll(ONES_TENS_RE)) {
    const h = SP_VAL[m[1]] * 100 + SP_VAL[m[2]] + (m[3] ? SP_VAL[m[3]] : 0);
    add(h);
    if (!m[3]) add(SP_VAL[m[1]] + SP_VAL[m[2]] / 100);
  }
  for (const m of lower.matchAll(YEAR_RE)) add(2000 + SP_VAL[(m[1] || m[2] || m[4]) as string] + (m[3] ? SP_VAL[m[3]] : 0));
  return out;
}

/** Magnitudes a person left vague ("a couple thousand"): any round number at that scale is theirs, not an invention. */
function vagueScales(text: string): number[] {
  return [...(text || '').matchAll(VAGUE_RE)].map((m) => ({ hundred: 100, thousand: 1000, million: 1e6, k: 1000, grand: 1000 } as Record<string, number>)[m[1].toLowerCase()]);
}

/** Returns the statistic-shaped claims in `draft` whose numbers do not appear
 * anywhere in `allowedSource` (the data we supplied plus the constituent's own
 * words). Compared by value, with spoken forms; a figure that might be a spoken
 * form is left alone. Any result means the model recalled or invented a figure. */
export function detectUnsourcedStats(draft: string, allowedSource: string): string[] {
  const allowed = licensedNumbers(allowedSource);
  const scales = vagueScales(allowedSource);
  const out: string[] = [];
  for (const m of (draft || '').match(STAT_SHAPE) || []) {
    const digits = m.replace(/[^\d.]/g, '').replace(/\.$/, '');
    const v = parseFloat(digits);
    if (!Number.isFinite(v)) { out.push(m.trim()); continue; }
    const scaleWord = /\b(million|billion|trillion)\b/i.exec(m);
    const scaled = scaleWord ? v * ({ million: 1e6, billion: 1e9, trillion: 1e12 } as Record<string, number>)[scaleWord[1].toLowerCase()] : v;
    const vague = scales.some((s) => scaled >= s && scaled % s === 0 && scaled / s <= 20);
    if (!allowed.has(v) && !allowed.has(scaled) && !vague) out.push(m.trim());
  }
  return out;
}

/** Backstop against hallucinated figures: drop any sentence containing a
 * statistic whose number does not appear in `allowedSource`. The prompt is the
 * primary guard; this guarantees an unsourced number never reaches an office.
 * Falls back to the original text rather than returning nothing. */
export function stripUnsourcedStats(text: string, allowedSource: string, personText = ''): string {
  if (detectUnsourcedStats(text, allowedSource).length === 0) return text;
  // With the person's words given, a sentence that is clearly theirs (a number of theirs, a figure of theirs) is never removed;
  // a sentence that only touches their words and brings a figure nobody gave still goes.
  return dropSentences(text, (s) => detectUnsourcedStats(s, allowedSource).length > 0 && !(personText && carriesPersonFact(s, personText, '', Infinity, false))) || text;
}

/** The sentences in `text` that carry an unsourced statistic, for naming in
 * a corrective retry ("remove this sentence"), which the model follows far
 * better than "rewrite without those figures". */
export function sentencesWithUnsourcedStats(text: string, allowedSource: string): string[] {
  return splitSentencesRaw(text || '', { loose: true })
    .filter((s) => detectUnsourcedStats(s, allowedSource).length > 0)
    .map((s) => s.trim());
}

/** True when the draft copies a long verbatim run from the campaign's
 * talking points. Weaving is fine; a shared run of `minWords` consecutive
 * words means the model pasted, and identical paragraphs across a
 * campaign's participants are the exact form-letter fingerprint
 * congressional offices dedupe on. Word-level compare, punctuation and
 * case ignored. */
export function sharesVerbatimRun(template: string, draft: string, minWords = 18): boolean {
  const norm = (s: string) =>
    (s || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
  const t = norm(template);
  const d = norm(draft);
  if (t.length < minWords || d.length < minWords) return false;
  const positions = new Map<string, number[]>();
  d.forEach((w, i) => {
    const arr = positions.get(w);
    if (arr) arr.push(i);
    else positions.set(w, [i]);
  });
  for (let i = 0; i + minWords <= t.length; i++) {
    for (const j of positions.get(t[i]) ?? []) {
      let k = 0;
      while (i + k < t.length && j + k < d.length && t[i + k] === d[j + k]) k++;
      if (k >= minWords) return true;
    }
  }
  return false;
}


/**
 * The closing ask must ask the OFFICIAL to act. A constituent goal like
 * "Urge HHS to rescind the rule" must become "Please urge HHS to rescind the
 * rule" in the email, never "I urge HHS to..." addressed to a third party
 * the official is not (Jared's Head Start letter, 2026-09-28).
 */
export function askAddressesOfficial(ask: string): boolean {
  const a = (ask || '').trim();
  if (!a) return false;
  const secondPerson = /\b(you|your|your office|your vote|your support|please)\b/i.test(a);
  // "I urge HHS to…", "We ask the Department to…", "Congress must…" with no
  // second person = addressed past the reader.
  const thirdPartyImperative = /^(i|we)\s+(urge|ask|call on|implore|encourage)\s+(?!you\b)/i.test(a) && !/\b(you|your)\b/i.test(a);
  return secondPerson && !thirdPartyImperative;
}

/** The opening line and the body must not restate each other (the same
 *  credentials sentence twice is the loudest template tell). */
/**
 * Frequency and duration words the draft added that the person never said
 * ("every morning", "always", "for years", "todos los días"). The 10-13
 * quality run found these in most drafts; they inflate a story and offices
 * notice. Returns the offending phrases.
 */
const FREQUENCY_WORDS = /\b(every (?:single )?(?:day|morning|night|week|month|time)|all the time|always|constantly|for years|year after year|night after night|day after day|morning after morning|daily|nightly|todos los d[ií]as|todas las (?:mañanas|noches|semanas)|cada d[ií]a|cada mañana|cada noche|siempre|constantemente|durante años)\b/gi;
export function addedFrequencyWords(draft: string, source: string): string[] {
  const said = new Set(((source || '').match(FREQUENCY_WORDS) ?? []).map((w) => w.toLowerCase()));
  const found = (draft || '').match(FREQUENCY_WORDS) ?? [];
  return [...new Set(found.map((w) => w.toLowerCase()))].filter((w) => !said.has(w));
}

export function openingRepeatsBody(opening: string, body: string, topicText = ''): boolean {
  if (sharesVerbatimRun(opening, body, 8)) return true;
  // Same credentials restated in new words ("I am a renter in Reno" then
  // "I have rented the same apartment in Reno for six years"): the opening
  // and the body's first sentence share most of their content words.
  const firstSentence = splitSentencesRaw((body || '').trim(), { loose: true })[0] || '';
  // The campaign's own topic words ("paid family leave", "Nevada") are not a repeated introduction.
  const topic = new Set([...contentWords(topicText), 'constituent', 'writing', 'write']);
  const shared = contentWords(opening).filter((w) => !topic.has(w) && contentWords(firstSentence).includes(w));
  // Three shared content words is already "I drive a school bus" twice.
  return shared.length >= 3;
}

const STOPWORDS = new Set(
  'a an the and or but so because that this these those with without from for of to in on at by as is are was were be been being have has had do does did not no yes it its i my me we our you your they their them he she his her who what when where which while about into over under again more most very just than then there here also only same such can could will would should may might must'.split(' ')
);

function contentWords(text: string): string[] {
  return Array.from(
    new Set(
      (text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
        // Light stemming so "renter"/"rented" and "work"/"working" match.
        .map((w) => (w.length > 5 ? w.replace(/(?:ing|ed|er|s)$/, '') : w.replace(/s$/, '')))
    )
  );
}

/** True when a closing ask argues the wrong side for an org campaign whose
 * direction is fixed. Only explicit direction verbs count; "protect" or
 * "preserve" can sit on either side of a question and are left alone. */
export function askContradictsStance(ask: string, verb: 'support' | 'oppose' | null): boolean {
  if (!verb) return false;
  const a = ask || '';
  const opposes = /\b(?:oppose|vote no|vote against|reject|block|defeat)\b/i.test(a);
  const supports = /\b(?:support|vote yes|vote for|pass|cosponsor|co-sponsor|approve)\b/i.test(a);
  if (verb === 'oppose') return supports && !opposes;
  return opposes && !supports;
}
