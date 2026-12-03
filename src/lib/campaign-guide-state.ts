/**
 * What the letter guide has covered, decided in code from the transcript.
 *
 * Pieces, in order:
 *   connection  who they are in this, or who they know.
 *   detail      one concrete thing they have seen, been told or lived, about
 *               what they just named. Up to two, and the second is about a
 *               different thing (its target) than the first.
 *   change      what the policy would change for them or the people they named.
 *   ask         only where the campaign leaves the position open.
 * A piece is CLOSED once a question for it was asked and they replied, even
 * with a decline. A model check, or a literal look at a reply to a detail
 * question, can mark connection or change volunteered; nothing reopens a
 * closed piece. The first message (the greeting) is not counted, so a bare
 * position still gets the connection question.
 *
 * Client-safe: no server imports. The Draft button uses canDraftFromGuide.
 */
import { classifyAnswer, wordCount } from './answer-kind';
import { questionIntent } from './guide-questions';
import type { PieceStatus } from './interview-system-prompt';

export type GuidePiece = 'connection' | 'detail' | 'change' | 'ask';

/** Questions the guide may ask after the greeting. */
export const GUIDE_MAX_QUESTIONS = 5;
/** Words they must have written before a hand-off, when the pieces are in. */
export const GUIDE_HANDOFF_WORDS = 40;
/** Under this many words, with nothing answered, never enough. */
export const GUIDE_FLOOR_WORDS = 12;

const RELATIONS = 'father|mother|dad|mom|brother|sister|son|daughter|wife|husband|partner|friend|neighbor|neighbour|grandmother|grandfather|grandson|granddaughter|aunt|uncle|cousin|kid|kids|child|children|family|coworker|co-worker|boss|teacher|students?|patients?|parents?|spouse';
const RELATION_RE = new RegExp(`\\b(?:my|our)\\s+(${RELATIONS})\\b`, 'gi');
const QUESTION_RELATION_RE = new RegExp(`\\byour\\s+(${RELATIONS})\\b`, 'i');
const NOW = /\b(right now|now|today|currently|at the moment|these days|as things are)\b/i;

const ASK_OFFICIALS = /\b(officials?|funcionarios)\b.{0,60}\b(know|understand|do|sepan|entiendan|hagan)\b/i;
const CHANGE = /\b(what|how) (would|will|could|might)\b.{0,200}\b(change|mean|meant|differ)\b|\bqu[eé] (cambiar[ií]a|cambiar[ií]an|significar[ií]a|significar[ií]an)\b/i;
const CONNECTION = /\bconnect(ed|ion)\b|\bmatters? to you\b|\baffect(s|ed)? (you|someone)\b|\bhow (does|would|do)\b.{0,160}\baffect\b|\bwho do you know\b|\brelaci[oó]n\b|\bc[oó]mo le (afecta|afectar[ií]a)\b|\ble importa\b/i;
const DETAIL = /\b(told you|have you (seen|noticed|heard)|did you (see|notice|hear)|what (has|have|do|does|did) (you|your)\b|what happens|what is it like|what was it like|how (often|long|much|many)|day to day|what do you see|what did you see|qu[eé] le (ha )?(dicho|contado)|qu[eé] ha visto|qu[eé] pasa|c[oó]mo es|cu[aá]nto tiempo)\b/i;

export interface QuestionKind {
  piece: GuidePiece;
  /** Detail only: the person or time the question is about ("father", "current", "self"). */
  target: string;
}

/** Which piece a guide question is for (and its target), or null when it is none of them. */
export function campaignQuestionKind(text: string): QuestionKind | null {
  if (!/[?¿]/.test(text)) return null;
  if (questionIntent(text) === 'ask' || ASK_OFFICIALS.test(text)) return { piece: 'ask', target: '' };
  if (CHANGE.test(text)) return { piece: 'change', target: '' };
  if (CONNECTION.test(text)) return { piece: 'connection', target: '' };
  if (DETAIL.test(text)) {
    const rel = text.match(QUESTION_RELATION_RE);
    return { piece: 'detail', target: NOW.test(text) ? 'current' : rel ? rel[1].toLowerCase() : 'self' };
  }
  return null;
}

/** The piece a question is for. */
export const campaignQuestionPiece = (text: string): GuidePiece | null => campaignQuestionKind(text)?.piece ?? null;

type Turn = { role: string; content: string };

/** The latest "my father" style relation in the person's own words, or null. */
export function relationFrom(turns: ReadonlyArray<string>): string | null {
  let found: string | null = null;
  for (const t of turns) for (const m of t.matchAll(RELATION_RE)) found = m[1].toLowerCase();
  return found;
}

const VOLUNTEERS_CHANGE = /\b(need|needs|needed|so (that )?they|would (be|help|make|mean)|to be (safe|safer|better)|without (it|them|that))\b/i;

export interface PieceNeeds {
  experience?: boolean;
  change?: boolean;
  understand?: boolean;
}

export interface CampaignPieces {
  connection: PieceStatus;
  change: PieceStatus;
  ask: PieceStatus;
  /** One entry per detail question that was asked and replied to. */
  details: { target: string; status: PieceStatus }[];
  /** Every (piece, target) already asked, replied to or not. */
  asked: QuestionKind[];
}

/** Piece states from the transcript. `needs` can only upgrade a not-asked piece to volunteered. */
export function campaignPieces(messages: ReadonlyArray<Turn>, needs: PieceNeeds | null = null): CampaignPieces {
  const out: CampaignPieces = { connection: 'not_asked', change: 'not_asked', ask: 'not_asked', details: [], asked: [] };
  let volunteeredChange = false;
  for (let i = 1; i < messages.length; i++) {
    const m = messages[i];
    if (m.role !== 'assistant') continue;
    const kind = campaignQuestionKind(m.content);
    if (!kind) continue;
    out.asked.push(kind);
    const reply = messages.slice(i + 1).find((x) => x.role === 'user');
    if (!reply) continue;
    const answered = classifyAnswer(reply.content) === 'answer';
    const status: PieceStatus = answered ? 'asked_answered' : 'declined';
    if (kind.piece === 'detail') {
      out.details.push({ target: kind.target, status });
      if (answered && VOLUNTEERS_CHANGE.test(reply.content)) volunteeredChange = true;
    } else if (out[kind.piece] === 'not_asked') {
      out[kind.piece] = status;
    }
  }
  if (out.change === 'not_asked' && (volunteeredChange || needs?.change === true)) out.change = 'volunteered';
  if (out.connection === 'not_asked' && needs?.experience === true) out.connection = 'volunteered';
  if (out.ask === 'not_asked' && needs?.understand === true) out.ask = 'volunteered';
  return out;
}

const closed = (s: PieceStatus) => s !== 'not_asked';

export interface NextQuestion {
  piece: GuidePiece;
  /** For a second detail question: what the first one was about, so this is about something else. */
  avoidTarget?: string;
  /** The change was volunteered, so this detail asks what is wrong or risky today. */
  currentSituation?: boolean;
}

/**
 * The next question to ask, or null when none is due. Required: connection,
 * one detail, change (a volunteered change turns into a question about
 * today's situation), and ask where the position is open. With those closed
 * and under 40 words, a second detail and then what officials should know
 * are asked while the budget lasts.
 */
export function nextQuestion(
  pieces: CampaignPieces,
  askRequired: boolean,
  words: number,
): NextQuestion | null {
  if (!closed(pieces.connection)) return { piece: 'connection' };
  if (pieces.details.length < 1) return { piece: 'detail' };
  const second = (): NextQuestion => ({
    piece: 'detail',
    avoidTarget: pieces.details[0]?.target,
    currentSituation: pieces.change === 'volunteered',
  });
  if (!closed(pieces.change)) return { piece: 'change' };
  if (pieces.change === 'volunteered' && pieces.details.length < 2) return second();
  if (askRequired && !closed(pieces.ask)) return { piece: 'ask' };
  if (words >= GUIDE_HANDOFF_WORDS) return null;
  if (pieces.details.length < 2) return second();
  if (!closed(pieces.ask) && !pieces.asked.some((k) => k.piece === 'ask')) return { piece: 'ask' };
  return null;
}

/** The pieces already covered, so the model is told never to ask them again. */
export function coveredPieces(pieces: CampaignPieces): GuidePiece[] {
  const out: GuidePiece[] = [];
  if (closed(pieces.connection)) out.push('connection');
  if (pieces.details.length) out.push('detail');
  if (closed(pieces.change)) out.push('change');
  if (closed(pieces.ask)) out.push('ask');
  return out;
}

/**
 * The hand-off rule over piece states, deterministic. Hand off when the
 * budget is spent, after two declines, or when nothing is left to ask and
 * (connection, a detail and change are closed and they have written 40
 * words, or the questions ran out). Otherwise the reply is a new question.
 */
export function handoffDue(
  pieces: CampaignPieces,
  askRequired: boolean,
  progress: { userTurns: number; words: number; declined: boolean; declines: number },
): boolean {
  if (progress.userTurns > GUIDE_MAX_QUESTIONS) return true;
  if (progress.declines >= 2) return true;
  if (nextQuestion(pieces, askRequired, progress.words) !== null) return false;
  const anyAnswered =
    pieces.connection === 'asked_answered' || pieces.connection === 'volunteered' ||
    pieces.change === 'asked_answered' || pieces.change === 'volunteered' ||
    pieces.ask === 'asked_answered' || pieces.ask === 'volunteered' ||
    pieces.details.some((d) => d.status === 'asked_answered');
  if (progress.words < GUIDE_FLOOR_WORDS && !anyAnswered && !progress.declined) return false;
  return true;
}

const HANDOFF = /Draft my letter|Redactar mi carta|Draft my message|Redactar mi mensaje/i;

/**
 * Whether the Draft button is enabled: after the guide has handed off,
 * once the question budget is spent, after any decline, or once they have
 * written 40 words. Every route to a server hand-off is covered, so the
 * button is never disabled after one.
 */
export function canDraftFromGuide(messages: ReadonlyArray<Turn>): boolean {
  const last = [...messages].reverse().find((m) => m.role === 'assistant')?.content ?? '';
  if (HANDOFF.test(last)) return true;
  const theirs = messages.filter((m) => m.role === 'user').map((m) => m.content.trim()).filter(Boolean);
  if (theirs.length > GUIDE_MAX_QUESTIONS) return true;
  if (theirs.some((t) => classifyAnswer(t) !== 'answer')) return true;
  return theirs.reduce((n, t) => n + wordCount(t), 0) >= GUIDE_HANDOFF_WORDS;
}

/**
 * A question built in code from what they said, used only when the model
 * fails twice. Concrete, one sentence, and it never carries the bill title.
 */
export function templatedGuideQuestion(
  next: NextQuestion,
  subject: string,
  relation: string | null,
  language: 'en' | 'es',
): string {
  const es = language === 'es';
  switch (next.piece) {
    case 'connection':
      return es ? `¿Qué relación tiene usted, o alguien que conoce, con ${subject}?` : `How are you, or someone you know, connected to ${subject}?`;
    case 'detail': {
      const second = next.avoidTarget !== undefined;
      if (!second) {
        return es
          ? relation ? `¿Qué le ha contado su ${relation} sobre cómo son las cosas día a día?` : '¿Qué ha visto usted mismo, o qué le han contado, sobre cómo son las cosas día a día?'
          : relation ? `What has your ${relation} told you about how things are for them day to day?` : 'What have you seen yourself, or been told, about how things work day to day?';
      }
      return es
        ? relation ? `¿Cómo están las cosas hoy para su ${relation}, tal como están ahora?` : '¿Qué pasa hoy, con las cosas tal como están ahora?'
        : relation ? `What is it like for your ${relation} right now, with things as they are today?` : 'What happens right now, with things as they are today?';
    }
    case 'change':
      return es
        ? `¿Qué cambiaría ${subject} para ${relation ? `su ${relation} o las personas que lo rodean` : 'usted o para alguien que conoce'}?`
        : `What would ${subject} change for ${relation ? `your ${relation} or the people around them` : 'you or someone you know'}?`;
    case 'ask':
      return es ? `¿Qué le gustaría que sus funcionarios supieran sobre ${subject}?` : `What would you want your officials to know about ${subject}?`;
  }
}
