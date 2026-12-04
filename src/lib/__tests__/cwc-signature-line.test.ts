import { describe, it, expect } from 'vitest';
import { stripSignatureBlock } from '../cwc/content';
import { stripSignatureBlock as stripBefore } from './fixtures/cwc-content-before';

const BODY = 'Please vote yes on H.R. 3514, the bill, and ask Dr. Oz.';

/** [name, signature block after the body, true when the block must be stripped]. */
const CASES: [string, string, boolean][] = [
  ['closing, name, S. street', 'Sincerely,\nJane Doe\n123 S. Main St.\nReno, NV 89506', true],
  ['closing, name, N. street', 'Sincerely,\nJane Doe\n45 N. Virginia St.\nReno, NV 89501', true],
  ['closing, name, E. street', 'Thank you,\nJohn Q. Public\n9 E. 2nd St.\nSparks, NV 89431', true],
  ['closing, name, W. street', 'Respectfully,\nAna Ruiz\n77 W. Plumb Ln.\nReno, NV 89509', true],
  ['closing, name, Ave.', 'Sincerely,\nJane Doe\n12 Oak Ave.\nReno, NV 89506', true],
  ['closing, name, Blvd.', 'Best,\nJane Doe\n500 Kietzke Blvd.\nReno, NV 89502', true],
  ['closing, name, Dr. street', 'Sincerely,\nJane Doe\n8 Lakeside Dr.\nReno, NV 89509', true],
  ['closing, name, Apt.', 'Sincerely,\nJane Doe\n123 S. Main St. Apt. 4\nReno, NV 89506', true],
  ['closing, name, P.O. Box', 'Sincerely,\nJane Doe\nP.O. Box 55\nReno, NV 89506', true],
  ['closing, name, no dots', 'Sincerely,\nJane Doe\n123 Main Street\nReno, NV 89506', true],
  ['closing, name, S. street, unit', 'Sincerely,\nJane Doe\n123 S. Main St. Unit B\nReno, NV 89506', true],
  ['closing, name only', 'Sincerely,\nJane Doe', true],
  ['closing with name on line', 'Sincerely, Jane Doe\n123 S. Main St.\nReno, NV 89506', true],
  ['dash sign-off', '- Jane Doe\n123 S. Main St.\nReno, NV 89506', true],
  ['middle initial name', 'Sincerely,\nJane Q. Doe\n123 S. Main St.\nReno, NV 89506', true],
  ['name with Jr.', 'Sincerely,\nJohn Doe Jr.\n123 S. Main St.\nReno, NV 89506', true],
  ['Warm regards', 'Warm regards,\nJane Doe\n1 S. Arlington Ave.\nReno, NV', true],
  // a line that must NOT count as a signature line: the block is not stripped
  ['bill line after closing', 'Sincerely,\nJane Doe\nI back H.R. 3514 and S. 1972. Thank you.', false],
  ['prose sentence after closing', 'Sincerely,\nJane Doe\nPlease call me. I am home.', false],
  ['H.R. line as the only tail line', 'Thank you,\nPlease vote yes on H.R. 3514. It matters a lot to us.', false],
  ['two sentences after name', 'Sincerely,\nJane Doe\nI live here. I vote here.', false],
  ['question after closing', 'Sincerely,\nJane Doe\nWill you vote yes? Please reply.', false],
  ['long prose after closing', 'Sincerely,\nJane Doe\nThis tail line is far too long to be a street or a city and a zip code line at all, honestly.', false],
  ['Dr. Oz sentence after closing', 'Thank you,\nAsk Dr. Oz now. He knows. Really.', false],
  ['no closing at all', 'Reno, NV 89506\n123 S. Main St.', false],
  ['closing too early (more than five lines)', 'Sincerely,\nJane Doe\n1 A St.\n2 B St.\n3 C St.\n4 D St.\n5 E St.\nReno', false],
  ['bill ref line after name', 'Sincerely,\nJane Doe\nVote on H.R. 3514 today', false],
  ['Re: bill line after name', 'Sincerely,\nJane Doe\nRe: H.R. 3514', false],
  ['single bill sentence after name', 'Sincerely,\nJane Doe\nPlease back S. 1972.', false],
  ['Dr. Oz line after name', 'Sincerely,\nJane Doe\nAsk Dr. Oz about it', false],
  ['closing then bill sentence S.', 'Best,\nJane\nCosponsor S. 1150 and vote for it. Thanks.', false],
  ['closing then U.S. sentence', 'Best,\nJane\nThe U.S. Senate must act. Soon.', false],
  ['closing then $ sentence', 'Best,\nJane\nRent rose $4.50 a day. It hurts.', false],
  ['closing then name only plus bill sentence', 'Sincerely,\nJane\nSee H.R. 3514. Thanks.', false],
];

const oldStrips = (block: string): boolean => stripBefore(`${BODY}\n\n${block}`) !== `${BODY}\n\n${block}`;

describe('stripSignatureBlock: which blocks are stripped', () => {
  for (const [name, block, strips] of CASES) {
    it(`${strips ? 'strips' : 'keeps'}: ${name}`, () => {
      const out = stripSignatureBlock(`${BODY}\n\n${block}`);
      if (strips) expect(out).toBe(BODY);
      else expect(out).toBe(`${BODY}\n\n${block}`);
    });
  }
  it('there are at least 30 varied cases', () => { expect(CASES.length).toBeGreaterThanOrEqual(30); });
  it('before this change, address blocks with a dotted street or unit were NOT stripped (the old check read them as prose); prose is kept in both', () => {
    const notBefore = CASES.filter(([, b, st]) => st && !oldStrips(b)).map(([n]) => n);
    expect(notBefore).toEqual(expect.arrayContaining(['closing, name, S. street', 'closing, name, Apt.']));
    for (const [, b, st] of CASES) if (!st) expect(oldStrips(b)).toBe(false);
    for (const [, b, st] of CASES) if (st) expect(stripSignatureBlock(`${BODY}\n\n${b}`)).toBe(BODY);
    console.log('STRIPPED BEFORE:', CASES.filter(([, b]) => oldStrips(b)).length, 'AFTER:', CASES.filter(([, b]) => stripSignatureBlock(`${BODY}\n\n${b}`) !== `${BODY}\n\n${b}`).length, 'OF', CASES.length);
  });
});
