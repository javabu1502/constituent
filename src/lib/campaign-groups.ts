import { isCampaignClosed } from '@/lib/campaign-close';

type Row = Record<string, string | number | null>;

/**
 * A campaign is finished once it is closed or its bill has an outcome
 * (passed, failed, died in committee, vetoed or withdrawn). Everything else
 * is live and still needs the organization.
 */
export function isFinishedCampaign(c: Row): boolean {
  return isCampaignClosed(c.status as string | null) || !!c.outcome;
}

/** Live campaigns first, finished ones after, each keeping its original order. */
export function splitFinished<T extends Row>(campaigns: T[]): { live: T[]; finished: T[] } {
  const live: T[] = [];
  const finished: T[] = [];
  for (const c of campaigns) (isFinishedCampaign(c) ? finished : live).push(c);
  return { live, finished };
}

/**
 * Shortens text to at most `max` characters, ending on a whole word with an
 * ellipsis. Text that already fits is returned unchanged.
 */
export function clipAtWord(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  const base = space > 0 ? cut.slice(0, space) : t.slice(0, max);
  return `${base.replace(/[\s,;:.\-]+$/, '')}…`;
}
