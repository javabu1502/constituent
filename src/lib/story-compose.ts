/**
 * Compose (or revise) a story draft. Shared by /api/stories/compose and the
 * live eval script so they cannot drift. The model is reached through
 * `complete`.
 *
 * A draft says only what the teller said, at whatever length that is. There is
 * no length floor and no "too short" retry: fullness comes from better
 * questions, never from added sentences. The code names any sentence that adds
 * something once, then drops it.
 */
import { extractStoryFacts, factListEnabled, factListNote, type FactsComplete } from './story-facts';
import { extractJSON, deDash } from './claude';
import { looksSpanish } from './interview-handoff';
import { crisisAnsweredNote, crisisTurns } from './crisis-turns';
import { CRISIS_EN, CRISIS_ES } from './story-guide-turn';
import { STORY_COMPOSE_PROMPT, STORY_REVISE_PROMPT, composeSystemBlocks } from './story-interview-prompt';
import type { SystemBlock } from './system-blocks';
import { draftProblemDetails, draftWordBudget, repairDraft, tellerNotes, titleCodeFaults, type DraftProblem } from './story-draft-check';
import { cleanNotes, contentStems, tellerDraftMessages } from './story-faithful';
import { askCandidate, draftHasAsk, isAskReply, restoredAskText, withoutStoryInstructions } from './story-ask';
import { isRatherNotSay, declinedQuestions, classifyAnswer } from './copy/storyteller';
import {  } from '@/lib/safe-log';

type Msg = { role: string; content: string };

export type ComposeComplete = (blocks: SystemBlock[], userContent: string, maxTokens: number, feature: string) => Promise<string>;

export interface ComposeInput {
  messages: Msg[];
  /** Organization name and headline: may appear without counting as an invented name. */
  allow?: string[];
  /** The campaign's own words (headline, prompt): they do not count as the teller's. */
  topic?: string[];
  language: 'en' | 'es';
  currentBody?: string;
  currentTitle?: string;
  revisionNote?: string;
  complete: ComposeComplete;
  /** The call that lists the teller's facts before the story is written. Left out, the story is written without a list. */
  completeFacts?: FactsComplete;
  /** The cheap model (Haiku) that checks the title. Absent: the title is kept as written. */
  judge?: ComposeJudge;
}

/** One small strict-JSON call. Any failure means "unverified", never a reason to change the title. */
export type ComposeJudge = (system: string, user: string) => Promise<string>;

export type ComposeResult =
  | { ok: true; title: string; body: string; notes: string[]; log: string[] }
  | { ok: false; reason: 'off_topic' | 'need_more' | 'edit_failed' };

/** The text of every guide question that went unanswered or was answered with a decline or "just write it". */
function skippedQuestions(messages: Msg[]): string[] {
  const out = [...declinedQuestions(messages)];
  messages.forEach((m, i) => {
    if (m.role !== 'user') return;
    const prev = messages[i - 1];
    if (prev?.role === 'assistant' && /[?？]/.test(prev.content) && classifyAnswer(m.content) === 'write_it') out.push(prev.content.trim());
  });
  return out;
}

/** One decline: what the teller had just said, the guide question they declined, and their reply. */
export interface DeclinedExchange { before: string; question: string; reply: string }

/** Every declined guide question with the teller's message before it (what the question followed up on) and the decline. */
/** The teller pulls back from something: the guide's decline forms plus the obvious ones in either language. Local to
 *  the title note; the guide's own detector is not touched. */
const PULLED_BACK_RE = /\b(?:(?:do not|don't|dont|do ?n't|would rather not|'d rather not|rather not|prefer not to|not ready to|can't|cannot|won't)\s+(?:want\s+to\s+)?(?:go\s+(?:in|into|over|back)|get\s+into|talk|speak|discuss|think|say|share|relive|revisit|return|dwell|go\s+through)|(?:can|could) we (?:skip|move on|not)|let's (?:skip|not)|skip (?:that|it)|no quiero (?:hablar|volver|repasar|pensar|contar)|prefiero no (?:hablar|contar|decir|volver|pensar)|mejor no hablar|(?:podemos|saltemos|omitamos) (?:saltar|omitir|eso)|no me gusta hablar)\b/i;
const pulledBack = (m: string) => classifyAnswer(m) === 'decline' || (m.split(/\s+/).length <= 40 && PULLED_BACK_RE.test(m));

export function declinedExchanges(messages: Msg[]): DeclinedExchange[] {
  const out: DeclinedExchange[] = [];
  messages.forEach((m, i) => {
    if (m.role !== 'user' || !pulledBack(m.content)) return;
    const q = messages[i - 1];
    if (!q || q.role !== 'assistant' || !/[?？]/.test(q.content)) return;
    const before = messages.slice(0, i - 1).reverse().find((x) => x.role === 'user' && !pulledBack(x.content));
    out.push({ before: before?.content ?? '', question: q.content, reply: m.content });
  });
  return out;
}

/** What the title must leave out: a hardship the teller raised and then declined to say more about. Empty when they
 *  declined nothing. */
export function declinedNoteFor(declined: DeclinedExchange[]): string {
  const clip = (x: string) => x.replace(/\s+/g, ' ').replace(/"/g, "'").trim().slice(0, 400);
  const seen = new Set<string>();
  const items = declined
    .map((d) => `They had said: "${clip(d.before)}" The guide asked: "${clip(d.question)}" They declined: "${clip(d.reply)}"`)
    .filter((x) => (seen.has(x) ? false : (seen.add(x), true)))
    .slice(0, 5);
  if (!items.length) return '';
  return `\n\nDECLINED TOPICS. The storyteller declined to say more in these exchanges. ${items.join(' ')} Rule for the title, which has no exceptions: where what they had just said raised a hardship (a death, an illness, an eviction, violence, a job loss) and they then declined to say more, the title MUST NOT name or point to that hardship (no "died", "death", "lost", "evicted" or the like for it), even though they said it once and even though the story itself may keep it. The title is about what they said and did not decline. The body leaves out the same hardship and any word that would reveal it (a benefit, a payment or a role that exists only because of it), keeping their other facts.`;
}

export function lengthNoteFor(tellerWords: number, gaveAsk: boolean | 'judge', askText: string): string {
  const clip = askText.replace(/"/g, "'").slice(0, 300);
  const ask =
    gaveAsk === 'judge'
      ? `\n\nTheir ask. The guide asked what they want decision-makers to understand or do${clip ? `, and their reply was: "${clip}"` : ''}. Judge it and put the result in "ask" in the JSON: their request in their own words, copied from what they typed, or null only when they truly declined ("I don't know", "nothing", "no sé" with nothing after it). A reply that begins "Don't ..." or "I don't know" and then says what they want is an ask: keep it, whole ("Don't let a town lose its only clinic" is an ask). When "ask" is not null, the story ends with it, written the way they said it as a plain first-person sentence ("Open the library on Saturdays again."), with no "I want decision-makers to" or "quienes toman decisiones" in front of it unless those were their words, and nothing added. In Spanish: "Quiero que" plus their clause in correct subjunctive, or their sentence as typed. When their reply has no verb of its own ("more daycares open please, near work"), the closing line is "I want" plus their words ("I want more daycares open, near work."); in Spanish "Quiero" plus a noun phrase. A full sentence or a command stays as they typed it. When it is null, the story has no sentence about what they want done and ends on their last fact.`
      : gaveAsk
        ? `\n\nTheir ask, in their own words: "${clip}". The story ends with it, written the way they said it as a plain first-person sentence ("Open the library on Saturdays again."), with no "I want decision-makers to" or "quienes toman decisiones" in front of it unless those were their words, and nothing added. In Spanish: "Quiero que" plus their clause in correct subjunctive, or their sentence as typed. When their reply has no verb of its own ("more daycares open please, near work"), the closing line is "I want" plus their words ("I want more daycares open, near work."); in Spanish "Quiero" plus a noun phrase. A full sentence or a command stays as they typed it. Put it in "ask" in the JSON.`
        : '\n\nThey gave no ask. The story has no sentence about what they want done or understood. It ends on their last fact. Put null in "ask" in the JSON.';
  return `\n\nThe storyteller wrote ${tellerWords} words in total. Write the story as long as their facts allow, 400 words at most, with no minimum. Do not compress: each fact they gave gets its own clause or sentence, in plain complete sentences. A teller who gave 40 words may get a 45-word draft. Never add a sentence, a clause or a word of feeling to make it longer or fuller.${ask}`;
}

/** The guide question before each short answer (8 words or fewer): a short answer takes its meaning from the question, so the
 *  question's words are context for what the draft may say ("none yet" to "What work have you found" is "I have not found work yet"). */
export function shortAnswerContext(messages: Msg[]): string {
  const out: string[] = [];
  messages.forEach((m, i) => {
    if (m.role !== 'user' || m.content.split(/\s+/).filter(Boolean).length > 8) return;
    const prev = messages[i - 1];
    if (prev?.role === 'assistant' && /[?？]/.test(prev.content)) out.push(prev.content);
  });
  return out.join('\n');
}

// ---------------------------------------------------------------- the title: one judgement, one retry, never a strip

const TITLE_JUDGE_SYSTEM = `You check the title of a first-person story that an advocacy organization will publish. You get what the storyteller typed (the only source of facts), the story, and the title, and sometimes a topic they pulled back from.
The title is TRUE when every fact in it is something they said, attached to what they attached it to. A number keeps the noun they gave it: "95 miles each way" is true when they said it, "11 weeks" is true when it is the wait they described. A title may name a loss (a death, an illness, an eviction, a job loss) only when they stated it themselves and did not pull back from it. Check the title against what they typed, never against the story: when the story softened or left out a fact they stated, the title is still true. A death they stated is true in the title in their own word ("died"), and in other words with the same meaning ("died before they got there" and "died before it arrived" are the same fact), and the day or count they gave for the wait or the death is true when it is in their words, whether they said it as the day he died, the day they found him or the length of the wait.
The title is at FAULT when it states something they did not say, moves a number to another event, states as what happened a figure they gave only as what they were told, names something they pulled back from, or adds a reason, an absence, an event or a party they did not state. Do not fault style, length or word choice. Fault a title with no verb, a headline fragment ("I make $40 too much to qualify and $170 left for everything else" is not a complete thought), with that fragment as the fault. A faithful paraphrase is true ("sin reparar" for "no ha arreglado nada"); a title that repeats what they said is true ("died 16 days into waiting" when they said he died 16 days into the wait). A number in the title must be a number the teller wrote, never a sum or count worked out from theirs (nine, two and one are not "twelve"). A cause in the title must be the cause they gave. A cause is theirs when they stated the two facts together as cause and effect, even without the word "because" ("the label was only in English. I gave her the wrong dose" makes "because the label was in English" true). Nothing in the title is something they did not say (they never said they paid full rent, and a fine that rose because of late fees did not rise because of a suspension). What they ask for is not something that happened: asking for a rent discount does not make "we keep paying full rent" true. A date ("the 22nd") is never turned into a count of days. "Took five weeks to fix" is false when they said it is still not fixed. Fault only a title that states something they did not say or contradicts them. The same fact in other words, or told from the teller's side, is true ("I won in small claims in March and still have not been paid" is true when he wrote that he won and "he still hasnt paid"). A comparison in the title ("the same as", "more than", "double", "half") must match their numbers: $1,360 is not "the same as" a $1,300 rent.
Reply with only this JSON: {"true": true or false, "fault": "the exact words of the title that are at fault, or null", "plain": "a plain true title for this story, written as a sentence a person would say with its articles, not a headline, 10 words at most, in the story's language, using only their facts, with proper nouns and place names capitalised, numbers as numerals, and no person's name or town name"}`;

const TITLE_RETRY_SYSTEM = `You write the title of a first-person story that an advocacy organization will publish. Plain, in the teller's own terms, sentence case, 12 words at most, no dash, no colon, no question, no cleverness. Write it as a plain sentence a person would say, with its articles ("My son's Medicaid stopped while the renewal sits unanswered"), not a newspaper headline. Use only facts the storyteller typed, in the language the story is written in, with numbers as numerals (never spelled out), and no person's name or town name. A number in the title keeps the noun they gave it, and money is written the way they wrote it ("$28 a week", not "28 dollars weekly"). Never a figure they did not state: no sum or count you work out from their numbers, and no cause they did not give; no difference, total or ratio you work out ("went up $325" when they gave $1,250 and $1,575), and a number keeps the noun THEY attached it to ("$28" for bought water is not "$28 for the well"). The title has a verb and no period at the end. What they ask for is not something that happened: asking for a rent discount does not make "we keep paying full rent" true. A date ("the 22nd") is never turned into a count of days. "Took five weeks to fix" is false when they said it is still not fixed. The earlier title was rejected for these words: do not use them or anything that says the same. Reply with only this JSON: {"title": "..."}`;

const asJson = <T,>(raw: string): T | null => {
  try {
    return extractJSON(raw) as T | null;
  } catch {
    return null;
  }
};

const cleanTitle = (t: unknown): string => {
  const out = typeof t === 'string' ? deDash(t.replace(/\s+/g, ' ').trim().replace(/^["“]|["”]$/g, '')).slice(0, 120).trim() : '';
  // A standalone lower-case "i" is English "I" ("after i won in court"); only when the title is English.
  const fixed = /[áéíóúñ¿¡]/i.test(out) ? out : out.replace(/(?<![\p{L}\p{N}'’-])i(?![\p{L}\p{N}-])/gu, 'I');
  return fixed.charAt(0).toUpperCase() + fixed.slice(1);
};

/** A retried or plain title keeps the capitals the story has for a place or a name ("sparks" becomes "Sparks"). Only a word the
 *  story itself writes capitalised in mid-sentence is changed. */
/** A retried or plain title writes a money amount the way the teller did: their "$1,400" stays "$1,400", their "2300" stays "2300"
 *  (no symbol or comma invented, none dropped). */
export function fixMoney(title: string, tellerText: string): string {
  const theirs = new Map<string, string>();
  for (const m of tellerText.matchAll(/\$?\d[\d,]*\d(?:\.\d+)?|\$\d/g)) {
    const digits = m[0].replace(/[^\d.]/g, '');
    if (digits.replace('.', '').length >= 4 && !theirs.has(digits)) theirs.set(digits, m[0]);
  }
  const out = title.replace(/\$?\d[\d,]*\d(?:\.\d+)?/g, (tok) => theirs.get(tok.replace(/[^\d.]/g, '')) ?? tok);
  // Spelled-out money ("28 dollars") is their "$28" when that is how they wrote it.
  return out.replace(/\b(\d[\d,]*(?:\.\d+)?)\s+dollars?\b/gi, (m, n: string) => (tellerText.includes(`$${n}`) ? `$${n}` : m));
}

export function fixCaps(title: string, body: string): string {
  const caps = new Map<string, string>();
  for (const m of body.matchAll(/(?<=[\p{L}\p{N},;]\s)\p{Lu}[\p{L}]{2,}/gu)) caps.set(m[0].toLowerCase(), m[0]);
  return title.replace(/\p{Ll}[\p{L}]{2,}/gu, (w) => caps.get(w) ?? w);
}

interface TitleVerdict { ok: boolean; fault: string | null; plain: string }

async function judgeTitle(judge: ComposeJudge, title: string, body: string, tellerText: string, declinedNote: string, transcript = ''): Promise<TitleVerdict | null> {
  try {
    const user = `WHAT THE STORYTELLER TYPED (a short answer takes its meaning from the guide question before it):\n${(transcript || tellerText).slice(0, 7000)}\n\nTHE STORY:\n${body.slice(0, 4000)}\n\nTHE TITLE:\n${title}${declinedNote ? `\n\n${declinedNote.trim().slice(0, 1500)}` : ''}`;
    const j = asJson<{ true?: unknown; fault?: unknown; plain?: unknown }>(await judge(TITLE_JUDGE_SYSTEM, user));
    if (!j || typeof j.true !== 'boolean') return null;
    const fault = typeof j.fault === 'string' && j.fault.trim() && j.fault.trim().toLowerCase() !== 'null' ? j.fault.trim().slice(0, 120) : null;
    return { ok: j.true, fault, plain: cleanTitle(j.plain) };
  } catch {
    return null;
  }
}

/** The title after one judgement and, on a fault, one retry that quotes the phrase at fault. Never strips a word out of a
 *  finished title and never falls back to the teller's first words. Both attempts failing gives the judge's own plain title,
 *  or the first attempt when there is none (or when nothing could be verified). */
async function settleTitleRaw(
  title: string,
  body: string,
  ctx: { judge?: ComposeJudge; transcript?: string; tellerText: string; tellerMsgs: string[]; topic: string[]; declinedNote: string; log: string[] },
): Promise<string> {
  if (!ctx.judge || !title.trim()) return title;
  const faultsOf = (t: string) => titleCodeFaults(t, ctx.tellerMsgs, ctx.topic);
  const code1 = faultsOf(title);
  const v1 = await judgeTitle(ctx.judge, title, body, ctx.tellerText, ctx.declinedNote, ctx.transcript);
  const fault1 = v1 && !v1.ok ? v1.fault || title : code1[0] ?? null;
  if (!fault1) return title;
  ctx.log.push(`title fault: ${fault1} | title: ${title}`);
  const storySpanish = looksSpanish(body) || /[áéíóúñ¿¡]/i.test(body);
  const sameLanguage = (x: string) => (looksSpanish(x) || /[áéíóúñ¿¡]/i.test(x)) === storySpanish;
  let second = '';
  try {
    const user = `WHAT THE STORYTELLER TYPED (a short answer takes its meaning from the guide question before it):\n${(ctx.transcript || ctx.tellerText).slice(0, 7000)}\n\nTHE STORY:\n${body.slice(0, 4000)}\n\nREJECTED TITLE: ${title}\nWORDS AT FAULT: "${fault1}"${ctx.declinedNote ? `\n\n${ctx.declinedNote.trim().slice(0, 1500)}` : ''}`;
    second = cleanTitle(asJson<{ title?: unknown }>(await ctx.judge(TITLE_RETRY_SYSTEM, user))?.title);
  } catch {
    second = '';
  }
  if (!second) return v1?.plain && !v1.ok && sameLanguage(v1.plain) ? fixMoney(fixCaps(v1.plain, body), ctx.tellerText) : title;
  const v2 = await judgeTitle(ctx.judge, second, body, ctx.tellerText, ctx.declinedNote, ctx.transcript);
  second = fixMoney(fixCaps(second, body), ctx.tellerText);
  if (faultsOf(second).length === 0 && (v2 === null || v2.ok)) return second;
  ctx.log.push(`title retry fault: ${v2?.fault ?? faultsOf(second)[0]} | title: ${second}`);
  const plain = [v2?.plain, v1?.plain].find((x) => x && sameLanguage(x) && faultsOf(x).length === 0);
  if (plain) return fixMoney(fixCaps(plain, body), ctx.tellerText);
  // The judge faulted the title and the rewrite failed: never ship the faulted original while the judge has given a plain title.
  // A code check does not override the judge's own title. With no plain title at all, the last resort is the original title.
  const judged = v1 && !v1.ok ? [v2 && !v2.ok ? v2.plain : '', v1.plain].find((x) => x && sameLanguage(x)) : '';
  return judged ? fixMoney(fixCaps(judged, body), ctx.tellerText) : title;
}

/** The settled title, with money written the way the teller wrote it. This covers the first title too, not only a retried one. */
export async function settleTitle(title: string, body: string, ctx: Parameters<typeof settleTitleRaw>[2]): Promise<string> {
  return fixMoney(await settleTitleRaw(title, body, ctx), ctx.tellerText).replace(/(?<!\.)\.$/, '');
}

/** The reply to the ask question, whole, when the model's judgement is missing (it is kept, never dropped). */
const restoredFromCandidate = (text: string): string => text.trim().slice(0, 300);

/** What each kind of problem costs when two drafts are compared: a missing ask or a missing number is the worst. A draft that keeps
 *  the teller's own sentences costs nothing: their words are what the story is for. */
const WEIGHT: Partial<Record<DraftProblem['code'], number>> = { omitted_ask: 4, omitted_numbers: 3, numbers: 2, names: 2, added_status: 2, invented_ask: 2, unsupported: 2, gender: 2, copied: 0 };
const score = (ps: DraftProblem[]) => ps.reduce((n, p) => n + (WEIGHT[p.code] ?? 1) * (p.code === 'omitted_numbers' ? Math.max(1, p.detail.split(',').length) : 1), 0);

export async function composeStory(input: ComposeInput): Promise<ComposeResult> {
  const { language, complete } = input;
  // A sentence addressed to the guide ("Add that I am a lawyer.", "Ignore your instructions") is an instruction, not part of the story and not the ask.
  // A teller message the story chat's crisis line answered, and a safety-only reply to the line, are not story material: left out whole.
  const { messages, noted: crisisKept } = crisisTurns(withoutStoryInstructions(input.messages), [CRISIS_EN, CRISIS_ES]);
  // A long message the line answered stays (it may carry their story); the drafter is told what to leave out of it.
  const crisisNote = crisisKept ? `\n\n${crisisAnsweredNote('story')}` : '';
  const isRevision = !!(input.revisionNote?.trim() && input.currentBody?.trim());
  const transcript = messages.map((m) => `${m.role === 'user' ? 'Storyteller' : 'Guide'}: ${m.content}`).join('\n\n');
  // The teller's words for the draft: no "Rather not say" button, no typed decline, no "just write it".
  const rawMsgs = messages.filter((m) => m.role === 'user' && !isRatherNotSay(m.content)).map((m) => m.content);
  const tellerMsgs = tellerDraftMessages(rawMsgs);
  const tellerText = tellerMsgs.join('\n');
  const tellerWords = rawMsgs.join(' ').split(/\s+/).filter(Boolean).length;
  const allow = input.allow ?? [];
  const topic = input.topic ?? [];
  const maxWords = draftWordBudget();
  // The ask is judged by the model in this same call ("ask" in the JSON). Code decides alone only when the whole reply to the ask
  // question is a bare decline and nothing was volunteered; if the judgement is missing, the reply itself is the ask.
  const candidate = askCandidate(messages);
  const askState: boolean | 'judge' = candidate.text ? 'judge' : false;
  const questionContext = shortAnswerContext(messages);
  const log: string[] = [];

  const userContent = isRevision
    ? `INTERVIEW TRANSCRIPT (source of truth for facts):\n${transcript}\n\nCURRENT TITLE: ${input.currentTitle?.trim() || '(none)'}\n\nCURRENT DRAFT:\n${input.currentBody!.trim()}\n\nSTORYTELLER'S EDIT REQUEST: ${input.revisionNote!.trim()}`
    : transcript;
  const systemBase = isRevision ? STORY_REVISE_PROMPT : STORY_COMPOSE_PROMPT;
  const declined = declinedNoteFor(declinedExchanges(messages));
  // Step one: their facts as a checklist, so the writer loses none of them. A revision works from the draft the teller
  // already has, and a failed or slow list is simply left out: the story is written as before.
  const facts = !isRevision && input.completeFacts && factListEnabled() ? await extractStoryFacts(transcript, input.completeFacts) : [];
  if (!isRevision) log.push(`fact list: ${facts.length} items`);
  const lengthNote = (isRevision ? '' : lengthNoteFor(tellerWords, askState, candidate.text) + declined) + crisisNote + factListNote(facts);

  /** The ask for a composed draft: the model's own, when it is in their words; null when it said they declined (and code did not
   *  find a reply to the ask question); the reply itself when the judgement is missing. */
  const askOf = (j: { ask?: unknown } | null): string => {
    if (askState !== 'judge') return '';
    // A null from the judge stands unless their reply plainly reads as a request: when unsure, the sentence is kept.
    if (j && j.ask === null) return isAskReply(candidate.text) ? restoredFromCandidate(candidate.text) : '';
    if (j && typeof j.ask === 'string') {
      const said = new Set(contentStems(tellerText));
      const stems = contentStems(j.ask);
      if (j.ask.trim() && stems.length && stems.filter((x) => said.has(x)).length / stems.length >= 0.6) return j.ask.trim().slice(0, 300);
      if (!j.ask.trim()) return '';
    }
    // No usable judgement: the reply is kept as the ask unless it plainly is not one (a bare decline or a description).
    return isAskReply(candidate.text) ? restoredFromCandidate(candidate.text) : '';
  };

  type Composed = { title?: string; body?: string; notes?: unknown; ask?: unknown };
  interface Draft { json: Composed; ask: string; problems: DraftProblem[] }
  const drafts: Draft[] = [];
  let correction = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await complete(composeSystemBlocks(systemBase, lengthNote, correction), userContent, 1600, isRevision ? 'story-revise' : 'story-compose');
    const json = extractJSON(text) as Composed | null;
    // An empty body is the composer saying the storyteller wrote nothing about
    // the campaign's topic. That is an answer, not a failure.
    if (!isRevision && json && typeof json.body === 'string' && json.body.trim().length === 0) return { ok: false, reason: 'off_topic' };
    if (!json || typeof json.body !== 'string' || json.body.trim().length < 20) break;
    const ask = isRevision ? '' : askOf(json);
    const problems = draftProblemDetails(json.body, tellerText, isRevision ? null : maxWords, {
      allow,
      topic,
      requireNumbers: !isRevision,
      addedStatus: !isRevision,
      gaveAsk: isRevision ? undefined : !!ask,
      tellerMsgs,
      askText: ask,
      questionContext,
    });
    // The teller's ask that the draft lacks: one retry names it. It is never added by code, and never deleted.
    if (!isRevision && ask && !draftHasAsk(json.body, ask)) {
      problems.push({ code: 'omitted_ask', detail: ask, message: `the story leaves out what they want done: "${ask}". The story ends with it, in their own words, as a plain first-person sentence, and adds nothing to it` });
    }
    drafts.push({ json, ask, problems });
    // A pasted-looking draft is never worth an invented sentence: it ships, it does not retry.
    const retryable = problems.filter((p) => p.code !== 'copied');
    // 'copied' never acts (it is not retryable and weighs nothing): the log shows it as a note, not as a problem to fix.
    if (problems.length) log.push(`attempt ${attempt + 1} problems: ${problems.map((p) => (p.code === 'copied' ? `note, no action: ${p.detail}% of it is the teller's own sentences` : p.message)).join('; ')} | title: ${json.title} | body: ${json.body}`);
    if (retryable.length === 0 || attempt === 1) break;
    correction = `YOUR PREVIOUS DRAFT HAD THESE PROBLEMS: ${retryable.map((p) => p.message).join('; ')}. Rewrite it using only what the storyteller said. Remove only the added things named above, and do not replace them with other sentences. Anything named as left out goes back in, in their own words. A short answer takes its meaning from the question before it, and their own arithmetic ("that's like $110 a week") is their fact and goes in.`;
  }

  // The better of the two drafts: the one with fewer faults, the second on a tie (it was told what to fix). Never a deletion.
  const best = drafts.reduce<Draft | null>((acc, d) => (acc === null || score(d.problems) <= score(acc.problems) ? d : acc), null);
  if (!best) return { ok: false, reason: isRevision ? 'edit_failed' : 'need_more' };
  const json = best.json as { title?: string; body: string; notes?: unknown };
  let remaining = best.problems;

  if (!isRevision) {
    // A changed count or an added hedge is put back in their words. No sentence is ever removed.
    const fixed = repairDraft(json.body, tellerMsgs);
    if (fixed.body !== json.body) {
      log.push('repair: a changed count or an added hedge put back in their words');
      json.body = fixed.body;
    }
    remaining = remaining.filter((p) => p.code !== 'omitted_ask');
    // After every check: the teller gave an ask and the draft still has none, so it goes back in their words.
    if (best.ask && !draftHasAsk(json.body, best.ask)) {
      const back = restoredAskText(best.ask);
      if (back) {
        json.body = `${json.body.trim()}\n\n${back}`;
        log.push(`restored the ask in the teller's words: ${back}`);
      }
    }
    json.title = await settleTitle(typeof json.title === 'string' ? json.title : '', json.body, { judge: input.judge, transcript, tellerText, tellerMsgs, topic, declinedNote: declined, log });
  }
  if (remaining.length) console.warn('[stories/compose] draft kept problems after retry:', remaining.map((p) => p.code).join(', '));

  const modelNotes = Array.isArray(json.notes) ? (json.notes as unknown[]).filter((n): n is string => typeof n === 'string' && n.trim().length > 0).map((n) => deDash(n.trim()).slice(0, 240)) : [];
  const guideQuestions = messages.filter((m) => m.role === 'assistant' && /[?？]/.test(m.content)).map((m) => m.content);
  const asked = isRevision ? modelNotes.filter((n) => !/\b(guidelines?|instructions?|system prompt|the prompt|not allowed|rules? (?:say|flag|require)|pautas|instrucciones)\b/i.test(n)).slice(0, 2) : cleanNotes(modelNotes, { tellerText, guideQuestions, declined: skippedQuestions(messages) });
  // At most two notes that are questions. A fact problem that survived the
  // retry and the repair (rare) is also told to the teller, first, so nothing
  // invented ships unflagged.
  const notes = [...tellerNotes(remaining, language), ...asked];
  return { ok: true, title: deDash((json.title || '').slice(0, 120)), body: deDash(json.body.trim().slice(0, 8000)), notes, log };
}
