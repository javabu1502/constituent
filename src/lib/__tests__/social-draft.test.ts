import { describe, it, expect } from 'vitest';
import {
  normalizeSocialTag, buildSocialPrompt, copiesTalkingPoint, tidySocialDraft, socialDraftProblems, fitPost, draftSocial,
  socialDraftSchema, POST_MAX_CHARS,
} from '../social-draft';

const campaign = {
  headline: 'Fund child care in the state budget',
  ask: 'Vote yes on the child care amendment.',
  direction: 'support',
  message_template: 'Half of Wisconsin counties are child care deserts with too few slots for the children who need them.\nChild care teachers earn about 13 dollars an hour and many are leaving the field.',
  social_tag: 'ChildCareNow',
};

describe('the organization tag', () => {
  it('adds the # a bare word is missing and keeps a handle', () => {
    expect(normalizeSocialTag('ChildCareNow')).toBe('#ChildCareNow');
    expect(normalizeSocialTag(' @weca ')).toBe('@weca');
  });
  it('is nothing when empty or not one tag', () => {
    expect(normalizeSocialTag('')).toBeNull();
    expect(normalizeSocialTag(null)).toBeNull();
    expect(normalizeSocialTag('#a <script>')).toBeNull();
  });
});

describe('the prompt', () => {
  it('carries the reason as marked data, the points, the ask and the tag', () => {
    const p = buildSocialPrompt({ kind: 'post', reason: 'My daughter lost her spot.', lang: 'en', campaign });
    expect(p).toContain('<reason>\nMy daughter lost her spot.\n</reason>');
    expect(p).toContain('- Half of Wisconsin counties');
    expect(p).toContain('The ask: Vote yes on the child care amendment.');
    expect(p).toContain('TAG: #ChildCareNow');
    expect(p).toContain(`${POST_MAX_CHARS} characters`);
  });
  it('says so when there is no reason, and asks for Spanish on a Spanish page', () => {
    const p = buildSocialPrompt({ kind: 'script', reason: '  ', lang: 'es', campaign: { ...campaign, social_tag: null } });
    expect(p).toContain('(empty)');
    expect(p).toContain('TAG: (none)');
    expect(p).toContain('Spanish');
  });
});

describe('checks on a draft', () => {
  const points = campaign.message_template.split('\n');
  it('catches a talking point repeated word for word', () => {
    expect(copiesTalkingPoint('I learned that child care teachers earn about 13 dollars an hour and many leave.', points)).toBe(true);
    expect(copiesTalkingPoint('The people who teach our kids make around $13 an hour. No wonder they quit.', points)).toBe(false);
  });
  it('removes em dashes, links, wrapping quotes and tags nobody supplied', () => {
    const t = tidySocialDraft('"My daughter lost her spot — twice. #SaveOurKids See https://x.co/a #ChildCareNow"', '#ChildCareNow');
    expect(t).toBe('My daughter lost her spot, twice. See #ChildCareNow');
  });
  it('flags a long post and a script of the wrong length', () => {
    expect(socialDraftProblems('a'.repeat(POST_MAX_CHARS + 1), 'post', []).map((p) => p.code)).toEqual(['too_long']);
    expect(socialDraftProblems('word '.repeat(20), 'script', []).map((p) => p.code)).toEqual(['too_short']);
    expect(socialDraftProblems('word '.repeat(200), 'script', []).map((p) => p.code)).toEqual(['too_long']);
    expect(socialDraftProblems('A fine short post.', 'post', points)).toEqual([]);
  });
  it('cuts a post that is still too long at a sentence and keeps the tag', () => {
    const long = `${'My daughter lost her child care spot in March. '.repeat(8)}#ChildCareNow`;
    const out = fitPost(long, '#ChildCareNow');
    expect(out.length).toBeLessThanOrEqual(POST_MAX_CHARS);
    expect(out.endsWith('. #ChildCareNow')).toBe(true);
  });
});

describe('writing a draft', () => {
  it('returns a clean first draft without a second call', async () => {
    let calls = 0;
    const r = await draftSocial({ kind: 'post', reason: 'My daughter lost her spot.', lang: 'en', campaign }, async () => {
      calls++;
      return 'My daughter lost her child care spot this spring. Lawmakers, vote yes on the amendment. #ChildCareNow';
    });
    expect(calls).toBe(1);
    expect(r.retried).toBe(false);
    expect(r.text).toContain('#ChildCareNow');
  });
  it('asks once more when the first draft copies a talking point, and takes the better one', async () => {
    const replies = [
      'Child care teachers earn about 13 dollars an hour and many are leaving the field. Vote yes.',
      'The people teaching our kids make around $13 an hour. Vote yes on the amendment.',
    ];
    let calls = 0;
    const r = await draftSocial({ kind: 'post', reason: '', lang: 'en', campaign }, async (_s, user) => {
      if (calls === 1) expect(user).toContain('FIX THIS');
      return replies[calls++];
    });
    expect(calls).toBe(2);
    expect(r.text).toBe(replies[1]);
  });
  it('never returns a post over the limit', async () => {
    const r = await draftSocial({ kind: 'post', reason: '', lang: 'en', campaign }, async () => 'This matters to my family a great deal. '.repeat(12));
    expect(r.text.length).toBeLessThanOrEqual(POST_MAX_CHARS);
  });
});

describe('the request', () => {
  it('accepts a post with no reason and rejects an unknown kind', () => {
    expect(socialDraftSchema.safeParse({ kind: 'post' }).success).toBe(true);
    expect(socialDraftSchema.safeParse({ kind: 'thread', reason: 'x' }).success).toBe(false);
  });
});
