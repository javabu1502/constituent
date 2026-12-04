import { describe, it, expect } from 'vitest';
import { dropSentences, stripUnsourcedStats, sentencesWithUnsourcedStats } from '../message-quality';
import { stripCadence, stripLetterProblems, cosponsorToSupport, type LetterContext } from '../letter-fidelity';
import { trimToSentences } from '../weigh-in-seo';
import { truncateAtSentence } from '../crs-summary';
import { clipAtSentence } from '../clip-sentence';
import { plainTitleFromTeller } from '../story-draft-check';
import { committeeFromReferral } from '../openstates-person';
import { stripSignatureBlock } from '../cwc/content';
import { cleanQuestion, stripFiller } from '../guide-engine/validate';
import { splitClause } from '../guide-engine/ack';
import { detectStance } from '../guide-engine';
import { shapeReply, stripConsent } from '../story-guide-guards';
import { parseTalkingPoints } from '../talking-points';
import { splitSentences } from '../story-faithful';

const TOKENS = ['H.R. 3514', 'S. 1972', 'S.B. 217', 'Dr. Oz', '$4.50', 'U.S.'];

describe('dropSentences / stripUnsourcedStats (REMOVING text a person sees)', () => {
  it('drops only the bad sentence and leaves every bill token whole', () => {
    const text = `I back H.R. 3514 and S. 1972. Dr. Oz should restore the rule on S.B. 217. Rent rose $4.50 a day in the U.S. Thank you.`;
    const out = dropSentences(text, (s) => s.includes('Dr. Oz'));
    expect(out).toBe(`I back H.R. 3514 and S. 1972. Rent rose $4.50 a day in the U.S. Thank you.`);
  });
  it('an unsourced stat in a sentence with a bill number removes that whole sentence, nothing else', () => {
    const text = 'I back H.R. 3514. Costs fell 40% under S. 1972, they say. Thank you.';
    expect(stripUnsourcedStats(text, '')).toBe('I back H.R. 3514. Thank you.');
    expect(sentencesWithUnsourcedStats(text, '')).toEqual(['Costs fell 40% under S. 1972, they say.']);
  });
});

describe('stripCadence (REMOVING machine-writing sentences)', () => {
  it('keeps a bill number whole when a neighbor sentence is removed', () => {
    const text = 'This is not about money, it is about people. I back H.R. 3514 and S. 1972. Dr. Oz agrees on S.B. 217.';
    const out = stripCadence(text);
    expect(out).toBe('I back H.R. 3514 and S. 1972. Dr. Oz agrees on S.B. 217.');
    expect(out).toContain('Dr. Oz agrees on S.B. 217.');
    expect(out).not.toContain('not about money');
  });
});

describe('stripLetterProblems and cosponsorToSupport (REWRITING the letter)', () => {
  const body = 'I rent in Reno and my rent rose $4.50 a day. I support H.R. 3514 and S. 1972. Please ask Dr. Oz about S.B. 217 in the U.S.';
  const ctx: LetterContext = { supporter: body, material: 'Rent in the U.S. is rising.', points: [] };
  it('leaves a letter with bill tokens untouched', () => {
    expect(stripLetterProblems(body, ctx)).toBe(body);
  });
  it('turns "ask you to cosponsor" into "support" without cutting the bill number', () => {
    expect(cosponsorToSupport('I ask you to cosponsor H.R. 3514, the bill. Thank you.')).toBe('I support H.R. 3514, the bill. Thank you.');
    expect(cosponsorToSupport('I want Congress to cosponsor S. 1150 and vote for it. Thank you.')).toBe('I support S. 1150 and vote for it. Thank you.');
    expect(cosponsorToSupport('We urge you to cosponsor S.B. 217.\n\nDr. Oz agrees.')).toBe('I support S.B. 217.\n\nDr. Oz agrees.');
  });
});

describe('weigh-in and bill summaries (CUTTING text on a public page)', () => {
  it('trimToSentences never ends a description at "H.R." or "S."', () => {
    const text = 'The House will vote on H.R. 3514 this week. The Senate companion is S. 1972, which Dr. Oz opposes. It costs $4.50 a day in the U.S. today.';
    const out = trimToSentences(text, 60);
    expect(out).toBe('The House will vote on H.R. 3514 this week.');
    const out2 = trimToSentences(text, 100);
    expect(out2).not.toMatch(/\b(H\.R\.|S\.|Dr\.)$/);
  });
  it('truncateAtSentence cuts at a real sentence end', () => {
    const text = 'This bill amends S.B. 217 and H.R. 3514 for the U.S. Dr. Oz would review it. A third sentence follows here and runs long enough to pass.';
    const out = truncateAtSentence(text, 85);
    expect(out).toBe('This bill amends S.B. 217 and H.R. 3514 for the U.S. Dr. Oz would review it.');
  });
  it('clipAtSentence never returns a fragment ending at an abbreviation', () => {
    const text = 'Vote yes on H.R. 3514 today and call Dr. Oz about S. 1972 too. More text follows that is long.';
    expect(clipAtSentence(text, 40)).toBe(null);
    expect(clipAtSentence(text, 65)).toBe('Vote yes on H.R. 3514 today and call Dr. Oz about S. 1972 too.');
  });
});

describe('story and guide text a person sees', () => {
  it('plainTitleFromTeller keeps the bill number inside the title', () => {
    expect(plainTitleFromTeller(['Rent rose again under H.R. 3514 for families. I am tired.'])).toBe('Rent rose again under H.R. 3514 for families');
    expect(plainTitleFromTeller(['Dr. Oz changed the rule on S. 1972 last year! I lost.'])).toBe('Dr. Oz changed the rule on S. 1972 last year');
  });
  it('committeeFromReferral keeps a dotted name', () => {
    expect(committeeFromReferral('Read first time. Referred to Committee on Gov. Affairs. To printer.')).toBe('Committee on Gov. Affairs');
    expect(committeeFromReferral('Referred to the Committee on Education; hearing set')).toBe('Committee on Education');
  });
  it('cleanQuestion keeps the question whole after a filler that names a bill', () => {
    expect(cleanQuestion('I hear you on H.R. 3514. What would it change for you?')).toBe('What would it change for you?');
    expect(stripFiller('I hear you on S. 1972. What would it change for you?')).toBe('What would it change for you?');
    expect(cleanQuestion('Dr. Oz changed S.B. 217. What happened next?')).toContain('What happened next?');
  });
  it('a question that names a bill is not split by the one-question cut', () => {
    const q = 'What would H.R. 3514 change for you and Dr. Oz?';
    expect(cleanQuestion(q)).toBe(q);
    expect(splitClause(q)).toBe(null);
    expect(shapeReply(q, []).text).toBe(q);
    expect(stripConsent(q)).toBe(q);
  });
  it('shapeReply drops the clause but keeps the whole question', () => {
    expect(shapeReply('That is hard on H.R. 3514. What did you do next about S. 1972?', [{ role: 'assistant', content: 'Hello?' }, { role: 'user', content: 'x' }]).text).toBe('What did you do next about S. 1972?');
  });
});

describe('delivery text: signature stripping', () => {
  it('removes an address block with a dotted street but not a sentence about a bill', () => {
    const body = 'Please vote yes on H.R. 3514, the bill, and ask Dr. Oz.\n\nSincerely,\nJane Doe\n123 S. Main St.\nReno, NV 89506';
    expect(stripSignatureBlock(body)).toBe('Please vote yes on H.R. 3514, the bill, and ask Dr. Oz.');
  });
});

describe('reading helpers do not lose a bill number', () => {
  it('detectStance reads a sentence that names a bill', () => {
    expect(detectStance([{ role: 'user', content: 'I do not support H.R. 3514. It is a bad idea.' }])).toBe('oppose');
    expect(detectStance([{ role: 'user', content: 'Cuts happened. I support S. 1972 and vote yes.' }])).toBe('support');
  });
  it('parseTalkingPoints and the story splitter keep bill numbers whole', () => {
    expect(parseTalkingPoints('S. 1972 adds funding for Dr. Oz clinics. H.R. 3514 pays $4.50 a day in the U.S.')).toEqual(['S. 1972 adds funding for Dr. Oz clinics.', 'H.R. 3514 pays $4.50 a day in the U.S.']);
    for (const tk of TOKENS) expect(splitSentences(`I back ${tk} and then act. Ok then.`)[0]).toContain(tk);
  });
});
