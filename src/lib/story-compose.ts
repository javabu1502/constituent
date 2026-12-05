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
import { extractJSON, deDash } from './claude';
import { STORY_COMPOSE_PROMPT, STORY_REVISE_PROMPT, composeSystemBlocks } from './story-interview-prompt';
import type { SystemBlock } from './system-blocks';
import { draftProblemDetails, draftWordBudget, hasRhetoricalCadence, repairDraft, tellerNotes, type DraftProblem } from './story-draft-check';
import { cleanNotes, tellerDraftMessages } from './story-faithful';
import { draftHasAsk, restoredAskText, tellerAskOnly, tellerAskText, tellerGaveAsk } from './story-ask';
import { isRatherNotSay, declinedQuestions, classifyAnswer } from './copy/storyteller';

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
}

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

export function lengthNoteFor(tellerWords: number, gaveAsk: boolean, askText: string): string {
  const ask = gaveAsk
    ? `\n\nTheir ask, in their own words: "${askText.replace(/"/g, "'").slice(0, 300)}". The last sentence restates it in their terms only, adding nothing to it.`
    : '\n\nThey gave no ask. The story has no sentence that begins "I want decision-makers" or says anything about what they want done or understood. It ends on their last fact.';
  return `\n\nThe storyteller wrote ${tellerWords} words in total. Write the story as long as their facts allow, 300 words at most, with no minimum. Do not compress: each fact they gave gets its own clause or sentence, in plain complete sentences. A teller who gave 40 words may get a 45-word draft. Never add a sentence, a clause or a word of feeling to make it longer or fuller.${ask}`;
}

export async function composeStory(input: ComposeInput): Promise<ComposeResult> {
  const { messages, language, complete } = input;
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
  const gaveAsk = tellerGaveAsk(messages);
  const askText = gaveAsk ? tellerAskOnly(messages) : '';
  const log: string[] = [];

  const userContent = isRevision
    ? `INTERVIEW TRANSCRIPT (source of truth for facts):\n${transcript}\n\nCURRENT TITLE: ${input.currentTitle?.trim() || '(none)'}\n\nCURRENT DRAFT:\n${input.currentBody!.trim()}\n\nSTORYTELLER'S EDIT REQUEST: ${input.revisionNote!.trim()}`
    : transcript;
  const systemBase = isRevision ? STORY_REVISE_PROMPT : STORY_COMPOSE_PROMPT;
  const lengthNote = isRevision ? '' : lengthNoteFor(tellerWords, gaveAsk, tellerAskText(messages)) + declinedNoteFor(declinedExchanges(messages));

  type Composed = { title?: string; body?: string; notes?: unknown };
  let json = null as Composed | null;
  let correction = '';
  let remaining: DraftProblem[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await complete(composeSystemBlocks(systemBase, lengthNote, correction), userContent, 1600, isRevision ? 'story-revise' : 'story-compose');
    json = extractJSON(text) as Composed | null;
    // An empty body is the composer saying the storyteller wrote nothing about
    // the campaign's topic. That is an answer, not a failure.
    if (!isRevision && json && typeof json.body === 'string' && json.body.trim().length === 0) return { ok: false, reason: 'off_topic' };
    if (!json || typeof json.body !== 'string' || json.body.trim().length < 20) break;
    const problems = draftProblemDetails(json.body, tellerText, isRevision ? null : maxWords, {
      allow,
      topic,
      requireNumbers: !isRevision,
      title: isRevision ? undefined : json.title,
      addedStatus: !isRevision,
      gaveAsk: isRevision ? undefined : gaveAsk,
      tellerMsgs,
      askText,
    });
    if (!isRevision && typeof json.title === 'string' && hasRhetoricalCadence(json.title)) {
      problems.push({ code: 'cadence', detail: '', message: 'the title has a rhetorical shape; make it a plain statement of what happened in their terms' });
    }
    // A pasted-looking draft is never worth an invented sentence: it ships, it does not retry.
    const retryable = problems.filter((p) => p.code !== 'copied');
    remaining = problems;
    if (problems.length) log.push(`attempt ${attempt + 1} problems: ${problems.map((p) => p.message).join('; ')} | title: ${json.title} | body: ${json.body}`);
    if (retryable.length === 0 || attempt === 1) break;
    correction = `YOUR PREVIOUS DRAFT HAD THESE PROBLEMS: ${retryable.map((p) => p.message).join('; ')}. Rewrite it using only what the storyteller said, with nothing added. Delete what is named. Do not make up for it with other sentences.`;
  }

  if (!json || typeof json.body !== 'string' || json.body.trim().length < 20) return { ok: false, reason: isRevision ? 'edit_failed' : 'need_more' };

  // What survived the retry: drop each sentence that adds something (never one
  // that carries a number the teller gave), fix a changed count or hedge, and
  // replace a flagged title with a plain one in their own words.
  if (!isRevision) {
    const fixed = repairDraft(typeof json.title === 'string' ? json.title : '', json.body, tellerMsgs, { topic, gaveAsk, askText });
    if (fixed.removed.length || fixed.titleReplaced || fixed.body !== json.body) {
      log.push(`repair: removed ${JSON.stringify(fixed.removed)}; title replaced ${fixed.titleReplaced}`);
      if (fixed.body.trim().length >= 20) {
        json.title = fixed.title;
        json.body = fixed.body;
      }
    }
    remaining = draftProblemDetails(json.body, tellerText, maxWords, { allow, topic, requireNumbers: true, title: json.title, gaveAsk, tellerMsgs, askText });
    // After every check: the teller gave an ask and the draft has none, so it goes back in their words.
    if (gaveAsk && askText && !draftHasAsk(json.body, askText)) {
      const back = restoredAskText(askText);
      if (back) {
        json.body = `${json.body.trim()}\n\n${back}`;
        log.push(`restored the ask in the teller's words: ${back}`);
      }
    }
  }
  if (remaining.length) console.warn('[stories/compose] draft kept problems after retry:', remaining.map((p) => p.message).join('; '));

  const modelNotes = Array.isArray(json.notes) ? (json.notes as unknown[]).filter((n): n is string => typeof n === 'string' && n.trim().length > 0).map((n) => deDash(n.trim()).slice(0, 240)) : [];
  const guideQuestions = messages.filter((m) => m.role === 'assistant' && /[?？]/.test(m.content)).map((m) => m.content);
  const asked = isRevision ? modelNotes.filter((n) => !/\b(guidelines?|instructions?|system prompt|the prompt|not allowed|rules? (?:say|flag|require)|pautas|instrucciones)\b/i.test(n)).slice(0, 2) : cleanNotes(modelNotes, { tellerText, guideQuestions, declined: skippedQuestions(messages) });
  // At most two notes that are questions. A fact problem that survived the
  // retry and the repair (rare) is also told to the teller, first, so nothing
  // invented ships unflagged.
  const notes = [...tellerNotes(remaining, language), ...asked];
  return { ok: true, title: deDash((json.title || '').slice(0, 120)), body: deDash(json.body.trim().slice(0, 8000)), notes, log };
}
