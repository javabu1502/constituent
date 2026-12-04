/**
 * Which chamber a bill started in, and whether an official sits in the other
 * one. A cosponsor ask only makes sense to a member of the chamber the bill is
 * in: a senator cannot cosponsor "H.R. 2718", and an Assembly bill is not
 * cosponsored by a state senator. Pure and client-safe.
 */
import type { Official } from './types';

export type Origin = 'house' | 'senate' | 'lower' | 'upper';

/** The chamber a bill reference belongs to, read with the level of the official it is going to. */
export function billOrigin(ref: string | null | undefined, level: 'federal' | 'state'): Origin | null {
  const r = (ref ?? '').trim();
  if (!r) return null;
  if (level === 'federal') {
    if (/^H\.?\s?(R|J\.?\s?Res|Res|Con\.?\s?Res)\b/i.test(r)) return 'house';
    if (/^S\.?\s?(J\.?\s?Res|Res|Con\.?\s?Res)?\.?\s?\d/i.test(r)) return 'senate';
    return null;
  }
  // State bills: A and H (Assembly, House) are the lower chamber, S the upper (AB, HB, AJR, SB, SJR ...).
  if (/^[AH][A-Z]{0,2}\.?\s?\d/i.test(r) || /^[AH]\.?\s?[BRC]/i.test(r)) return 'lower';
  if (/^S\.?\s?[BRCJ]?/i.test(r) && /\d/.test(r)) return 'upper';
  return null;
}

/** The chamber an official sits in, or null when it is not a chamber of a legislature. */
export function officialOrigin(o: Pick<Official, 'level' | 'chamber'>): Origin | null {
  if (o.level === 'federal') return o.chamber === 'senate' ? 'senate' : o.chamber === 'house' ? 'house' : null;
  if (o.level === 'state') return o.chamber === 'upper' ? 'upper' : o.chamber === 'lower' ? 'lower' : null;
  return null;
}

/** True when the bill is in the other chamber from the official's. */
export function inOtherChamber(billRef: string | null | undefined, o: Pick<Official, 'level' | 'chamber'>): boolean {
  if (o.level !== 'federal' && o.level !== 'state') return false;
  const bill = billOrigin(billRef, o.level);
  const seat = officialOrigin(o);
  return !!bill && !!seat && bill !== seat;
}

/** A companion bill named in the campaign's own text that started in the official's chamber, or null. */
export function companionFor(text: string, billRef: string | null | undefined, o: Pick<Official, 'level' | 'chamber'>): string | null {
  if (!billRef || (o.level !== 'federal' && o.level !== 'state')) return null;
  const seat = officialOrigin(o);
  const refs = text.match(o.level === 'federal' ? /\b(?:H\.?\s?R\.?|S\.)\s?\d{1,5}\b/g : /\b[AHS]B\s?\d{1,5}\b/gi) ?? [];
  const norm = (s: string) => s.toLowerCase().replace(/[.\s]/g, '');
  return refs.find((r) => norm(r) !== norm(billRef) && billOrigin(r, o.level as 'federal' | 'state') === seat) ?? null;
}
