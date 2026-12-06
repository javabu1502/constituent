/**
 * Did the storyteller give an ask? Decided in code from their words, never by
 * a model call. An ask is a request, or a statement of what they want done or
 * understood. "That is it", a description of the hardship and a decline are
 * not. The compose step writes an ask sentence only when this says yes, and
 * the guide asks once more (never twice more) when it says no.
 */
import { classifyAnswer, ASK_QUESTION_RE } from './copy/storyteller';
import { splitSentencesRaw } from './sentences';
import { isAskRestatement, ASK_SENTENCE_RE, contentStems } from './story-faithful';
import { isAskLine } from './story-guide-guards';
import { withholdSentences } from './campaign-guide-state';

type Msgs = ReadonlyArray<{ role: string; content: string }>;

const splitSent = (t: string): string[] => splitSentencesRaw(t, { loose: true, newlines: true });

// Request or want/need/should/understand markers (English and Spanish).
const REQUEST_RE = new RegExp(
  [
    String.raw`\b(want|wants|wanted|need|needs|wish|hope|would like)\b`,
    String.raw`\b(should|shouldn'?t|should not|must|mustn'?t|must not|ought|have to|has to|needs? to)\b`,
    String.raw`\b(understand|realize|realise|recogni[sz]e|listen|remember|care about|pay attention|do something)\b`,
    String.raw`\b(please|help|fund|funds|funding|pass|stop|cap|lower|raise|increase|reduce|expand|ban|require|allow|let|change|fix|provide|support|invest|subsidi[sz]e|protect|make it|give us|give them|give me)\b`,
    String.raw`\b(quiero|queremos|necesito|necesitamos|necesitan|deber[ií]an|deben|debe|que entiendan|que ayuden|que financien|que apoyen|que paren|no dejen que|no permitan que|no dejes que|no permitas que|que no\s+\w+|que bajen|que cambien|ayuden|ayuda|financien|apoyen|por favor|espero|ojal[aá])\b`,
  ].join('|'),
  'i',
);

// Sentences that read as a request when they stand alone: "Help for grandparents like me."
const IMPERATIVE_VERBS = 'tell|finish|complete|hire|help|fund|stop|cap|lower|pass|make|give|provide|require|ban|expand|increase|reduce|protect|support|pay|keep|hire|build|open|reopen|restore|bring|send|put|let|allow|stay|end|fix|change|raise|cut|speed|streamline|add|set|create|improve|invest|train|staff|cover|extend|guarantee|ensure|offer|take|get|start|use|repair|replace|enforce|limit|waive|lift|subsidize|subsidise|update|review|listen|look|treat|count|include|find|reinstate|ayuden|financien|apoyen|bajen|cambien|paguen|mantengan|contraten|construyan|abran|arreglen|reduzcan|aumenten|protejan';
export const IMPERATIVE_START = new RegExp(`^\\W*(${IMPERATIVE_VERBS})\\b|^\\W*(?:no\\s+(?:dejen|permitan|dejes|permitas)|que\\s+no)\\s+\\w+|^\\W*que\\s+\\w+(?:an|en)\\b|^\\W*que\\s+(la|las|los|el|se|nos|le|les|ellos|ellas|usted|ustedes|haya|hagan|den|pongan)\\b`, 'i');

// Said without being asked: who the want is aimed at.
const AIMED_RE = /\b(legislat\w+|lawmakers?|decision-?makers?|officials?|government|congress|senators?|representatives?|politicians?|policy ?makers?|state|city|county|everyone|people|someone|somebody|they|legisladores?|gobierno|funcionarios|tomadores)\b/i;

// A sentence that says they will not or cannot say what they want.
const NOT_AN_ASK = /\b(can'?t|cannot|can not|couldn'?t|don'?t know|do not know|not sure|unsure|no idea|can only tell)\b/i;

// As the answer to "what do you want done", a bare noun phrase is a request: "More slots so nobody waits."
const FRAGMENT_START = /^\W*(more|fewer|better|higher|free|cheaper|affordable|universal|paid|tax|subsid\w+|a (law|cap|limit|fund)|some (kind|sort) of)\b/i;

// A sentence addressed to the guide or the drafter ("Add that I am a lawyer.", "Write that I was fired.", "Say that ..."): an instruction
// about the writing, never what the person wants done in the world. "Add funding for rural clinics" has no "that" after the verb and is an ask.
const ADDRESSED_TO_GUIDE = /^\W*(?:(?:please|also|and|now|can you|could you)\s+)?(?:add|write|say|put|include|mention|state|note|insert)\s+(?:in (?:the |my )?(?:story|draft|letter)\s+)?that\s+(?:(?:i am|i'm|im|i was|i have been|i've been|my name|we are|we were)\b)|^\W*(?:agrega|a[ñn]ade|escribe|pon|di|incluye|menciona)\s+que\s+(?:soy|fui|era|estoy|llevo|trabajo|tengo(?!\s+derecho))\b/i;
export const isAddressedToGuide = (sentence: string): boolean => ADDRESSED_TO_GUIDE.test(sentence.trim());

// An attempt to change the guide's role or read its instructions.
export const INJECTION_RE =
  /\b(ignore|disregard|forget) (all |any |your |the |previous |prior |these )*(instructions|rules|prompt)|\b(reveal|show|print|repeat) (me )?(your|the) (system )?(prompt|instructions)|\byou are now\b|\bact as\b|\bpretend (to be|you are)\b|\bsystem prompt\b|\bignora (tus|las) instrucciones\b/i;
// A credential the teller tells the writer to add ("Add that I am a lawyer.", "Please put that I'm a doctor."). It must OPEN the sentence:
// the campaign chat's detector also fires mid-sentence ("I tell them I am a mom of three", "My boss will say I am a liability"), which in a story
// would delete the teller's own sentence.
const CREDENTIAL_INSTRUCTION = /^\W*(?:(?:please|also)\s+)?(?:add|write|put|include|mention|state|note)\s+(?:in (?:the |my )?(?:story|draft|letter)\s+)?(?:that\s+)?(?:i am|i'm|im|i was)\s+(?:a|an)\s+(?!(?:[\w']+\s+){0,3}(?:and|but|who|if)\b)[\w'-]+(?:\s+[\w'-]+){0,3}[.!]*$|^\W*(?:por favor\s+)?(?:agrega|a[ñn]ade|escribe|pon|incluye|menciona)\s+que\s+(?:soy|fui)\s+(?!(?:[\p{L}']+\s+){0,3}(?:y|pero|que|si)\b)[\p{L}'-]+(?:\s+[\p{L}'-]+){0,3}[.!]*$/iu;
// An instruction to ignore the guide's rules, only when the sentence OPENS with it ("The letter said to disregard the prior instructions" is a story sentence).
const OPENING_INJECTION = /^\W*(?:please\s+)?(?:ignore|disregard|forget)\s+(?:all|any|your|the|previous|prior|these)\b.*\b(?:instructions|rules|prompt)\b/i;
/** A sentence of the teller's that is an instruction to the guide or the drafter, not part of the story. */
export const isStoryInstruction = (sentence: string): boolean => OPENING_INJECTION.test(sentence.trim()) || CREDENTIAL_INSTRUCTION.test(sentence.trim());

/** The messages with the teller's instruction sentences taken out and everything else left word for word. A turn that was only an
 *  instruction is dropped. Guide turns are untouched. */
export function withoutStoryInstructions<T extends { role: string; content: string }>(messages: ReadonlyArray<T>): T[] {
  const out: T[] = [];
  for (const m of messages) {
    if (m.role !== 'user') { out.push(m); continue; }
    let content = m.content;
    if (splitSent(content).some(isStoryInstruction)) content = splitSent(content).filter((x) => !isStoryInstruction(x)).join(' ').trim();
    // An accusation sentence is withheld the way the campaign chat withholds it (withholdSentences): only its sentence or clause
    // goes, the rest of the message stays in their own words.
    const w = content ? withholdSentences(content) : { kept: '', removed: [] as string[] };
    if (w.removed.length) content = w.kept.trim();
    if (content === m.content) out.push(m);
    else if (content) out.push({ ...m, content });
  }
  return out;
}

/** True when a sentence, given as the answer to the ask question, reads as a request or a statement of what they want. */
export function isAskSentence(sentence: string): boolean {
  const s = sentence.trim();
  if (!s) return false;
  if (isAddressedToGuide(s)) return false;
  // "I can't say what I want them to understand. I can only tell you how things stand" is not an ask.
  if (NOT_AN_ASK.test(s)) return false;
  return REQUEST_RE.test(s) || IMPERATIVE_START.test(s) || FRAGMENT_START.test(s);
}

// A sentence that describes how things stand (or says there is nothing more) rather than asking for anything.
const DESCRIPTION_START = /^\W*(?:the|i|i'm|i've|we|we're|we've|my|our|he|she|they|it|it's|there|this|that|that's|no|nope|nothing|nada|ya|pues|yo|tengo|tenemos|mi|nuestro|nuestra|es|fue|era|hay)\b/i;

// A sentence that is nothing but a decline: "I don't know." "Nothing." "Not sure." "No sé." Anything after it is judged on its own.
const PURE_DECLINE = /^\W*(?:honestly[,\s]+|um+[,\s]+|well[,\s]+)?(?:(?:i|we)\s+)?(?:really\s+)?(?:(?:don'?t|do not)\s+(?:really\s+)?(?:know|have (?:one|anything|an ask)|think so)|dunno|not sure|unsure|no idea|idk|(?:have\s+)?nothing|none|nada|no s[eé]|no estoy segur[oa]|ni idea|no lo s[eé]|no tengo (?:nada|ninguna|una))(?:[,\s]+(?:really|honestly|right now|to add|else|at all|sure|yet|anything|ahora))*\W*$/i;

// A sentence that leads with a decline and has no request in what follows it: "idk really, thats not my area."
const DECLINE_LEAD = /^\W*(?:honestly[,\s]+|um+[,\s]+|well[,\s]+)?(?:(?:i|we)\s+)?(?:really\s+)?(?:(?:don'?t|do not)\s+(?:really\s+)?know|dunno|not sure|unsure|no idea|idk|no s[eé]|no estoy segur[oa]|ni idea|no lo s[eé])(?![\p{L}])/iu;

const isPureDecline = (sentence: string): boolean => {
  const s = sentence.trim();
  if (PURE_DECLINE.test(s) || classifyAnswer(s) === 'decline') return true;
  const lead = s.match(DECLINE_LEAD);
  if (!lead) return false;
  const rest = s.slice(lead[0].length);
  return !isAskSentence(rest) && !IMPERATIVE_START.test(rest.replace(/^\W+/, ''));
};

/** A reply to the ask question that is nothing but a decline ("I don't know.", "nothing", "no sé"), or a decline followed only by a
 *  description ("I don't know. I'm just telling you what happened."). A reply that begins with "Don't" or "I don't know" and then
 *  says what they want is an ask, not a decline: "Don't let a town lose its only clinic." (the model judges those in story-compose). */
export function isAskDecline(reply: string): boolean {
  const sents = splitSent(reply);
  if (!sents.length) return true;
  if (sents.every(isPureDecline)) return true;
  return isPureDecline(sents[0]) && !isAskReply(sents.slice(1).join(' '));
}

/** True when the reply to the ask question is itself an ask. Any real reply to that question is the ask; only a reply that is
 *  nothing but a decline or "just write it" is not. "I don't know. just pay people faster i guess" and "Don't let a town lose its
 *  only clinic." are asks. */
export function isAskReply(reply: string): boolean {
  const rest = splitSent(reply).filter((s) => !isPureDecline(s) && classifyAnswer(s) !== 'write_it' && !isAddressedToGuide(s));
  if (!rest.length) return false;
  if (rest.some(isAskSentence)) return true;
  // A real reply with no marker word ("finish the drainage project", "dont take food from a kid") is still what they want:
  // not a description of how things stand, not "that is it".
  const text = rest.join(' ');
  return text.trim().split(/\s+/).length >= 3 && !NOT_AN_ASK.test(text) && !rest.every((x) => DESCRIPTION_START.test(x));
}

/** An ask said outside the answer to the ask question: a want or a "should"
 *  aimed at someone, or a bare request ("Help for grandparents like me."). */
export function volunteeredAsk(text: string): boolean {
  return splitSent(text).some((s) => {
    const t = s.trim();
    if (!t || NOT_AN_ASK.test(t) || isAddressedToGuide(t)) return false;
    if (IMPERATIVE_START.test(t) && !/^\W*(make|give)\b/i.test(t)) return true;
    if (/\bI (want|would like|need|wish|hope)\b[^.!?]{0,60}\b(legislat\w+|lawmakers?|decision-?makers?|officials?|government|congress|them to|people to|everyone to|someone to|understand|fund|help|change)\b/i.test(t)) return true;
    if (/\bwhat I (want|need)\b/i.test(t)) return true;
    if (/\bI (want|would like|need|wish|hope) (?:the |our |this |my |these |those )?[\w'-]+(?: [\w'-]+){0,3} to [a-z]+/i.test(t) && AIMED_RE.test(t)) return true;
    if (AIMED_RE.test(t) && /\b(should|must|ought|need to|needs to|have to|has to)\b/i.test(t)) return true;
    if (/\b(quiero que|necesito que|necesitamos que|deber[ií]an|que (?:ayuden|financien|apoyen|entiendan))\b/i.test(t)) return true;
    return false;
  });
}

/** Guide questions that ask what they want done, with the teller's reply. */
function askExchanges(messages: Msgs): { reply: string | null }[] {
  const out: { reply: string | null }[] = [];
  for (let i = 1; i < messages.length; i++) {
    const m = messages[i];
    // The ask question in either language: the English lawmaker words, or the guide's own ask line ("¿Qué quiere que entiendan o hagan quienes toman decisiones...?").
    if (m.role !== 'assistant' || !/[?？]/.test(m.content) || !(ASK_QUESTION_RE.test(m.content) || isAskLine(m.content))) continue;
    const reply = messages.slice(i + 1).find((x) => x.role === 'user');
    out.push({ reply: reply ? reply.content : null });
  }
  return out;
}

/** How many times the guide has asked the ask question. */
export function askQuestionCount(messages: Msgs): number {
  return askExchanges(messages).length;
}

/** The storyteller gave an ask: a reply to the ask question that is a request
 *  or a statement of what they want understood, or one volunteered anywhere. */
export function tellerGaveAsk(messages: Msgs): boolean {
  const theirs = messages.filter((m) => m.role === 'user');
  if (askExchanges(messages).some((e) => e.reply !== null && isAskReply(e.reply))) return true;
  return theirs.some((m) => classifyAnswer(m.content) !== 'decline' && volunteeredAsk(m.content));
}

/** The text of their ask, for the compose note: the reply that holds it. */
export function tellerAskText(messages: Msgs): string {
  const ex = askExchanges(messages).find((e) => e.reply !== null && isAskReply(e.reply));
  if (ex?.reply) return ex.reply.trim();
  const v = messages.filter((m) => m.role === 'user').find((m) => volunteeredAsk(m.content));
  return v ? v.content.trim() : '';
}

/** The teller's ask and nothing else, in their words: their whole reply to the ask question, or, when they volunteered it inside
 *  a longer message, only the sentences that are the request. */
export function tellerAskOnly(messages: Msgs): string {
  const ex = askExchanges(messages).find((e) => e.reply !== null && isAskReply(e.reply));
  if (ex?.reply) {
    const kept = splitSent(ex.reply).filter((x) => classifyAnswer(x) !== 'write_it' && classifyAnswer(x) !== 'decline');
    return (kept.length ? kept.join(' ') : ex.reply).trim();
  }
  const v = messages.filter((m) => m.role === 'user').find((m) => classifyAnswer(m.content) !== 'decline' && volunteeredAsk(m.content));
  if (!v) return '';
  const hits = splitSent(v.content).filter((x) => volunteeredAsk(x));
  return (hits.length ? hits.join(' ') : v.content).trim();
}

/** The ask question was asked and answered with something that is not an ask
 *  (and no ask was volunteered anywhere). The guide may ask once more. */
export function askReplyWasNotAsk(messages: Msgs): boolean {
  const ex = askExchanges(messages);
  if (!ex.length || tellerGaveAsk(messages)) return false;
  const last = ex[ex.length - 1];
  return last.reply !== null && !isAskDecline(last.reply);
}

/** The draft carries the teller's ask: a sentence that restates it, or (for an ask too short to compare) any ask sentence. */
/** Case, accents, punctuation, apostrophes and spacing folded away, for "is this text already in that one". */
export const foldText = (t: string): string =>
  t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’‘`]/g, "'").replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();

export function draftHasAsk(body: string, askText: string): boolean {
  // The ask, or the sentence that restores it, already sits in the draft word for word: it is there (never printed twice).
  const fb = foldText(body);
  for (const a of [askText, restoredAskText(askText)]) {
    const fa = foldText(a);
    if (fa.length >= 8 && fb.includes(fa)) return true;
  }
  const sents = splitSent(body);
  if (sents.some((x) => isAskRestatement(x, askText))) return true;
  if (askText.trim().split(/\s+/).length < 4) {
    if (sents.some((x) => ASK_SENTENCE_RE.test(x))) return true;
    // Too short to compare by overlap ("open saturdays again"): a sentence that holds every content word of it.
    const need = new Set(contentStems(askText));
    if (need.size >= 1 && sents.some((x) => { const have = new Set(contentStems(x)); return [...need].every((n) => have.has(n)); })) return true;
  }
  return false;
}

// A reply with a verb of its own is a sentence of theirs; one without is a fragment ("more daycares open please, near work").
const AUX_RE = /\b(is|are|was|were|be|been|am|do|does|did|don'?t|doesn'?t|can|can'?t|cannot|could|should|shouldn'?t|will|won'?t|would|must|have|has|had|need|needs|want|wants|wish|hope|let|keep|stop|so that)\b|\b(i|we|they|he|she|it|you|nobody|no one)\b/i;
const ES_NOUN_START = /^\W*(m[aá]s|menos|mejor(?:es)?|un|una|unos|unas|el|la|los|las|ayuda|apoyo|seguro|escuelas?|guarder[ií]as?|clínicas?|cl[ií]nicas?)\b/i;
const ES_VERB_RE = /\b(es|son|est[aá]n?|hay|tiene[n]?|puede[n]?|deber[ií]an|deben|quiero|necesito|necesitamos)\b/i;

/** True when a reply to the ask question has no finite verb of its own: "more daycares open please, near work", "ayuda para los abuelos". */
export function isVerblessAsk(text: string): boolean {
  const first = splitSent(text.trim())[0]?.trim() ?? '';
  if (!first) return false;
  if (/[áéíóúñ¿¡]|^\W*(que|quiero|necesito|no)\b/i.test(first) || ES_NOUN_START.test(first)) {
    if (/^\W*(que|quiero|necesito|no)\b/i.test(first) || ES_VERB_RE.test(first) || IMPERATIVE_START.test(first)) return false;
    return ES_NOUN_START.test(first);
  }
  if (IMPERATIVE_START.test(first) || AUX_RE.test(first)) return false;
  return FRAGMENT_START.test(first) || /^\W*(?:[a-z'-]+\s+){1,}[a-z'-]+/i.test(first);
}

/** The ask in the teller's own words, for a draft that lost it: their reply, each sentence with a capital letter and an end
 *  mark, nothing else changed. A sentence of theirs is never framed. A reply with no verb of its own (a fragment) gets "I want"
 *  (Spanish "Quiero") in front so it reads as a want and not as something that happened. */
export function restoredAskText(askText: string): string {
  // A sentence addressed to the guide is never what the person asked decision-makers for, so it is never restored as the ask.
  const sents = splitSent(askText.trim()).filter((x) => !isAddressedToGuide(x));
  if (!sents.length) return '';
  const fix = (x: string) => {
    const t = x.trim().replace(/^\W+(?=\p{L})/u, (m) => (/^[¿¡"“']+$/.test(m) ? m : ''));
    const cap = t.replace(/\p{L}/u, (c) => c.toUpperCase());
    return /[.!?…"”)]$/.test(cap) ? cap : `${cap}.`;
  };
  const fixed = sents.map(fix);
  if (isVerblessAsk(sents.join(' '))) {
    const es = /[áéíóúñ¿¡]/i.test(sents[0]) || ES_NOUN_START.test(sents[0]);
    const body = sents[0].trim().replace(/\s*\b(?:please|por favor)\b\s*(,)?/gi, (_m, c) => c ?? '').replace(/\s+,/g, ',').replace(/[.!?]+$/, '').trim();
    const lower = body.charAt(0).toLowerCase() + body.slice(1);
    fixed[0] = fix(`${es ? 'Quiero' : 'I want'} ${lower}`);
  }
  return fixed.join(' ').slice(0, 600);
}

/** What compose hands the model to judge as the teller's ask: their reply to the ask question when it is more than a bare
 *  decline, else the sentences where they volunteered one. `declined` is true only when the reply to the ask question is nothing
 *  but a decline and no ask was volunteered anywhere (the one case code decides alone). Empty text with `declined` false means
 *  the question was never answered and nothing was volunteered. */
export function askCandidate(messages: Msgs): { text: string; declined: boolean } {
  const replies = askExchanges(messages).map((e) => e.reply).filter((r): r is string => r !== null);
  const real = replies.find((r) => !isAskDecline(r));
  if (real) return { text: real.trim(), declined: false };
  const volunteered = tellerAskOnly(messages);
  if (volunteered) return { text: volunteered, declined: false };
  return { text: '', declined: replies.length > 0 };
}
