/**
 * Recognises which piece (and target) a guide question is for, from its
 * wording. The asked log is recovered this way, which is safe because of the
 * round-trip rule: a question is sent only if this function gives the piece
 * that was planned, and the generator's templates are unit-tested against it.
 */
import type { GuideDef } from './types';

export interface QuestionKind {
  piece: string;
  target: string;
}

/** The piece and target of a guide question, or null when the text is not a question. */
export function classifyQuestion(def: GuideDef, text: string): QuestionKind | null {
  if (!/[?¿]/.test(text)) return null;
  for (const id of def.classifyOrder) {
    const p = def.pieces.find((x) => x.id === id);
    if (p && p.match.some((r) => r.test(text))) return { piece: id, target: p.targetOf?.(text) ?? '' };
  }
  const d = def.pieces.find((x) => x.id === def.defaultPiece);
  return d ? { piece: d.id, target: d.targetOf?.(text) ?? '' } : null;
}
