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
import { isHedge, askFrom, caseIssue, givesAsk, hasLetterTalk, isNounPhrase, issueLabel, issueNamed, namedMeasure, objectOf, requestSentences, splitRequest, stanceObject, strip, stripLetterTalk } from './contact-guide-state';
import type { InterviewResult } from './interview-handoff';

const clip = (t: string, max: number): string => {
  const s = t.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).replace(/[,;:]+$/, '');
};

/** A fragment that narrows a request ("Maybe like five or ten percent maximum.", "At least by June."), never a statement about the case ("It has been over a year with zero updates."). */
const REFINES = /^\W*(?:maybe|like|something like|at least|at most|at the very least|about|around|up to|no more than|no less than|within|by|before|ideally|preferably|or|and|even|especially|also|plus|only|every|each|per|not more than)\b/i;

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

/** The short issue for a sentence: verbatim when it is a short plain noun phrase, else what the sentence is about (the thing asked for or complained of, never only who decides). */
function issueOf(sentence: string, requestSentence: string | null, casework: boolean): string {
  if (casework) return caseIssue(sentence) ?? issueLabel(sentence) ?? strip(sentence);
  const wordsIn = sentence.split(/\s+/).length;
  if (!requestSentence && wordsIn <= 12 && !hasFirstPersonSituation(sentence) && isNounPhrase(strip(sentence))) return strip(sentence);
  const asked = requestSentence ? stanceObject(requestSentence) ?? askFrom(splitRequest(requestSentence).request) : null;
  if (asked) {
    // What is asked for starts with the verb ("clean up the river"): when no bill or object is named, the issue is what follows it.
    const object = asked.replace(/^\S+\s+(?:up |down |out |off |back |in |on |to )?/, '');
    return (namedMeasure(asked) || objectOf(asked) ? issueLabel(asked) : null) ?? issueLabel(object) ?? issueLabel(asked) ?? asked;
  }
  return issueLabel(sentence) ?? strip(sentence);
}

/** The issue one answer names, in their words, or '' when it names none. */
function issueFromAnswer(text: string, piece: string | null, parts: string[], reqs: Set<string>, casework: boolean): string {
  if (piece === 'issue' && parts[0]) {
    // A reply to the topic question that is itself a request ("I want Senator Rosen to support the X Act"): the issue is the object of the request.
    const req = parts.find((s) => reqs.has(s));
    // A plain statement of the issue beside the request ("The immigration courts are backed up. We need more judges.") is what it is about.
    const plain = parts.find((s) => !reqs.has(s) && issueNamed(s) && !hasFirstPersonSituation(s));
    if (plain) return issueOf(plain, null, casework);
    if (req) return issueOf(req, req, casework);
    return casework ? issueOf(parts[0], null, true) : issueOf(parts[0], null, false);
  }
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
      // "I want to write to my senator": chat about the letter. It is neither a fact about their life nor a request.
      if (hasLetterTalk(s) && !reqs.has(s)) continue;
      // What follows a request inside the answer to the ask question and says nothing about their own life refines the request ("Maybe like five or ten percent maximum."): it is the ask.
      if (piece === 'ask' && reqs.size > 0 && !reqs.has(s) && REFINES.test(s) && !hasFirstPersonSituation(s) && !discloses(s)) {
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
  if (!issue && answers.length) issue = strip(sentences(stripLetterTalk(answers[0].text))[0] ?? '');
  // The label is a noun phrase the letter can use ("I am writing about the bus route"), never a clause or a body that decides.
  if (opts.casework && answers.length && !opts.focus) issue = caseIssue(answers[0].text) ?? issue;
  if (issue && !isNounPhrase(issue) && !opts.focus && !opts.casework) {
    for (const c of [issue, ...answers.map((a) => a.text)]) {
      const l = issueLabel(c);
      if (l && isNounPhrase(l)) { issue = l; break; }
    }
  }
  // One language: their latest message's. A sentence in the other language is left out unless nothing else is left.
  const inLanguage = (list: string[]): string[] => {
    const kept = list.filter((x) => { const l = messageLanguage(x); return !l || l === state.language; });
    return kept.length ? kept : list;
  };
  const askText = clip([...new Set(inLanguage(asks))].slice(0, 3).join('. '), 300);
  const personalWhy = clip([...new Set(inLanguage(personal))].join(' '), 900);
  // The category comes from the issue itself, then what they ask for, then their first message: a bakery owner's rent is not a housing issue.
  const detect = (t: string): string | null => (t.trim() ? detectIssueCategory([{ role: 'user', content: t }]) : null);
  const category = detect(issue) ?? detect(askText) ?? (answers[0] ? detect(opts.focus ?? stripLetterTalk(answers[0].text)) : null) ?? detect(answers.map((a) => stripLetterTalk(a.text)).join(' '));
  return {
    ready: true,
    issue: clip(issue, 160),
    issueCategory: category ?? '',
    ask: askText,
    personalWhy,
    suggestedTone: personalWhy ? 'personal' : 'professional',
  };
}

/** The subject line of the starter letter built from the hand-off (MessageStep): the issue is what the letter is about, so it reads as a phrase. */
export const contactSubject = (issue: string): string => `From your constituent: ${issue.trim().slice(0, 100)}`;

/** The reply text for a hand-off: a fenced JSON block, which the panel parses and hides. */
export function handoffBlock(r: InterviewResult): string {
  return '```json\n' + JSON.stringify({ ready: true, issue: r.issue, issueCategory: r.issueCategory, ask: r.ask, personalWhy: r.personalWhy, suggestedTone: r.suggestedTone }, null, 2) + '\n```';
}
