/**
 * The /contact hand-off, assembled in code from the person's own answers by
 * piece (H8). The model never writes it: `issue` and `personalWhy` are their
 * sentences, in their words and first person; `ask` restates only what they
 * said they want done, and is empty unless their words hold a request (the
 * letter then asks the official to look into the concern and proposes nothing).
 *
 * Pure and client-safe. Used by the route (as the reply text) and by the
 * quality harness.
 */
import { contentStems, hasFirstPersonSituation, hasSpecifics, discloses, messageLanguage, sentences, type State } from './guide-engine';
import { detectIssueCategory } from './interview-detect';
import { isHedge, askFrom, givesAsk, issueNamed, issuePhrase, requestSentences, splitRequest, stanceObject, strip } from './contact-guide-state';
import type { InterviewResult } from './interview-handoff';

const clip = (t: string, max: number): string => {
  const s = t.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).replace(/[,;:]+$/, '');
};

/** A sentence about the language of the chat itself ("Sorry, I can write in English too."): not an issue and not a fact about their life. */
const LANGUAGE_CHAT = /\b(?:i can|puedo|i speak|hablo)\b[^.?!]{0,30}\b(?:english|spanish|espa[nñ]ol|ingl[eé]s)\b|^\W*sorry\b/i;

/** One of their sentences as a finished sentence: capital letter, closing mark. Their words are not changed. */
const finish = (s: string): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t) return t;
  const cap = (t.charAt(0).toUpperCase() + t.slice(1)).replace(/([.!?])\s+([a-záéíóúñ])/g, (_m, p: string, c: string) => `${p} ${c.toUpperCase()}`);
  return /[.!?¿¡"')]$/.test(cap) ? cap : `${cap}.`;
};

const words = (t: string): Set<string> => new Set(contentStems(t));
const overlaps = (t: string, other: Set<string>): boolean => [...words(t)].some((w) => other.has(w));

export interface HandoffOptions {
  /** Two issues for different officials: the one this letter is about, and the other (its sentences are left out). */
  focus?: string | null;
  other?: string | null;
  /** A person's own case with an agency: the issue is their own first sentence. */
  casework?: boolean;
}

/** The short issue for a sentence: verbatim when it is a short plain statement, else a noun phrase of theirs. */
function issueOf(sentence: string, requestSentence: string | null, casework: boolean): string {
  if (casework) return strip(sentence);
  const wordsIn = sentence.split(/\s+/).length;
  if (!requestSentence && wordsIn <= 12 && !hasFirstPersonSituation(sentence)) return strip(sentence);
  const asked = requestSentence ? stanceObject(requestSentence) ?? askFrom(splitRequest(requestSentence).request) : null;
  return (asked ? issuePhrase(asked) ?? asked : null) ?? issuePhrase(sentence) ?? strip(sentence);
}

/** The issue one answer names, in their words, or '' when it names none. */
function issueFromAnswer(text: string, piece: string | null, parts: string[], reqs: Set<string>, casework: boolean): string {
  if (piece === 'issue' && parts[0]) return strip(parts[0]);
  if ((piece === null || piece === 'ask') && issueNamed(text)) {
    const req = parts.find((s) => reqs.has(s)) ?? null;
    const plain = parts.find((s) => issueNamed(s) && !reqs.has(s));
    const before = req ? splitRequest(req).before : '';
    // A short plain statement is the issue; a personal sentence beside a request is not ("I have rented since 2019" next to "I want them to cap rent").
    if (plain && (!req || !hasFirstPersonSituation(plain))) return issueOf(plain, null, casework);
    if (before && issueNamed(before) && !hasFirstPersonSituation(before)) return strip(before);
    const base = req ?? plain ?? parts[0];
    return base ? issueOf(base, req, casework) : '';
  }
  return '';
}

/** The hand-off payload for the conversation so far. */
export function buildContactHandoff(state: State, opts: HandoffOptions = {}): InterviewResult {
  const answers = state.users.filter((u) => u.kind === 'answer');
  const pieceOf = (index: number): string | null => state.asked.find((a) => !a.synthetic && a.reply?.index === index)?.piece ?? null;
  const focusWords = opts.focus ? words(opts.focus) : null;
  const otherWords = opts.other ? words(opts.other) : null;
  const onTopic = (sentence: string): boolean => !(otherWords && overlaps(sentence, otherWords) && !(focusWords && overlaps(sentence, focusWords)));
  // "I am worried about school funding and also the price of gas": this letter keeps the first, so the clause about the other is cut.
  const trimOther = (sentence: string): string => {
    if (!opts.other) return sentence;
    const esc = opts.other.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return sentence.replace(new RegExp(`[,\\s]*(?:and also|as well as|and|plus|also)\\s+${esc}`, 'i'), '');
  };

  const asks: string[] = [];
  const personal: string[] = [];
  let issue = '';
  // After a language switch the issue is restated in the language of their latest message: an answer in the other language only names it when none in this one does.
  let otherLanguageIssue = '';
  const inOtherLanguage = (text: string): boolean => {
    const l = messageLanguage(text);
    return !!l && l !== state.language;
  };
  for (const u of answers) {
    const piece = pieceOf(u.index);
    const trimmed = sentences(u.text).map(trimOther);
    const parts = trimmed.filter(onTopic);
    const reqs = new Set(requestSentences(trimmed.join(' ')));
    for (const s of parts) {
      // A hedge with a request in it ("i dont know, fix it") keeps the request; a bare hedge is chat.
      if (isHedge(s) && !reqs.has(s)) continue;
      if (LANGUAGE_CHAT.test(s)) continue;
      // What follows a request inside the answer to the ask question and says nothing about their own life refines the request ("Maybe like five or ten percent maximum."): it is the ask.
      if (piece === 'ask' && reqs.size > 0 && !reqs.has(s) && !hasFirstPersonSituation(s) && !discloses(s)) {
        asks.push(strip(s));
        continue;
      }
      const isReq = reqs.has(s) || (piece === 'ask' && givesAsk(u.text) && !reqs.size);
      const split = isReq ? splitRequest(s) : null;
      if (isReq) asks.push(askFrom(split!.request));
      const own = hasFirstPersonSituation(s) || hasSpecifics(s) || discloses(s);
      // Their own words about themselves: the answer to any question that is not the ask or the issue, and any first-person sentence they volunteered.
      const keep = piece !== null && piece !== 'ask' && piece !== 'issue' ? !isReq || (own && !isHedge(s)) : own && (!isReq || hasSpecifics(s) || (split?.before ? hasFirstPersonSituation(split.before) : false));
      if (keep) personal.push(finish(isReq && split?.before && !hasSpecifics(s) ? split.before : s));
    }
    if (issue) continue;
    const found = issueFromAnswer(u.text, piece, parts.filter((x) => !LANGUAGE_CHAT.test(x)), reqs, !!opts.casework);
    if (inOtherLanguage(u.text)) {
      if (!otherLanguageIssue) otherLanguageIssue = found;
    } else issue = found;
  }
  if (!issue) issue = otherLanguageIssue;
  if (opts.focus) issue = opts.focus;
  if (!issue && answers.length) issue = strip(sentences(answers[0].text)[0] ?? answers[0].text);
  const askText = clip([...new Set(asks)].slice(0, 3).join('. '), 300);
  const personalWhy = clip([...new Set(personal)].join(' '), 900);
  // The category comes from the issue itself, then their first message: a bakery owner's rent is not a housing issue.
  const category = detectIssueCategory([{ role: 'user', content: issue }]) ?? (answers[0] ? detectIssueCategory([{ role: 'user', content: opts.focus ?? answers[0].text }]) : null);
  return {
    ready: true,
    issue: clip(issue, 160),
    issueCategory: category ?? '',
    ask: askText,
    personalWhy,
    suggestedTone: personalWhy ? 'personal' : 'professional',
  };
}

/** The reply text for a hand-off: a fenced JSON block, which the panel parses and hides. */
export function handoffBlock(r: InterviewResult): string {
  return '```json\n' + JSON.stringify({ ready: true, issue: r.issue, issueCategory: r.issueCategory, ask: r.ask, personalWhy: r.personalWhy, suggestedTone: r.suggestedTone }, null, 2) + '\n```';
}
