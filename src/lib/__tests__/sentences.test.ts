import { describe, it, expect } from 'vitest';
import { splitSentences, splitSentencesRaw, sentenceSpans, mapSentences, endsInAbbreviation } from '../sentences';
import { splitSentences as contactSplit } from '../contact-sentences';

describe('the shared splitter never cuts a bill number or an abbreviation', () => {
  const keep: [string, string][] = [
    ['H.R.', 'Please vote yes on H.R. 3514, the bill. Thank you.'],
    ['S.', 'Please cosponsor S. 1150 and vote for it. Thank you.'],
    ['H.Res.', 'I support H.Res. 12 today. It matters.'],
    ['S.Res.', 'I support S.Res. 9 today. It matters.'],
    ['H.J.Res.', 'Please back H.J.Res. 7 now. It matters.'],
    ['S.J.Res.', 'Please back S.J.Res. 7 now. It matters.'],
    ['H.Con.Res.', 'Please back H.Con.Res. 7 now. It matters.'],
    ['S.Con.Res.', 'Please back S.Con.Res. 7 now. It matters.'],
    ['S.B.', 'I urge a yes on S.B. 217 this week. It matters.'],
    ['A.B.', 'I urge a yes on A.B. 156 this week. It matters.'],
    ['H.B.', 'I urge a yes on H.B. 88 this week. It matters.'],
    ['S.F.', 'I urge a yes on S.F. 12 this week. It matters.'],
    ['H.F.', 'I urge a yes on H.F. 12 this week. It matters.'],
    ['L.B.', 'I urge a yes on L.B. 12 this week. It matters.'],
    ['A.J.R.', 'I urge a yes on A.J.R. 5 this week. It matters.'],
    ['S.J.R.', 'I urge a yes on S.J.R. 5 this week. It matters.'],
    ['S.C.R.', 'I urge a yes on S.C.R. 5 this week. It matters.'],
    ['A.C.R.', 'I urge a yes on A.C.R. 5 this week. It matters.'],
    ['BDR', 'The bill title ends (BDR 43-156). It matters.'],
    ['Dr.', 'Please ask Dr. Oz to restore the rule. It matters.'],
    ['Mr./Mrs./Ms.', 'Mr. Smith and Mrs. Jones and Ms. Lee agree. It matters.'],
    ['Sen./Rep./Gov./Hon.', 'Sen. Rosen, Rep. Titus, Gov. Lombardo and Hon. Ford agree. It matters.'],
    ['Jr./Sr.', 'Martin Luther King Jr. spoke here. Sr. Garcia agreed.'],
    ['St./Ave./Blvd./Rd.', 'I live on Main St. near Oak Ave. and Pine Blvd. by Elm Rd. in town. It is loud.'],
    ['No.', 'See No. 5 in the file. It is long.'],
    ['U.S./D.C.', 'The U.S. Capitol in Washington, D.C. is open. We went.'],
    ['a.m./p.m.', 'We met at 9 a.m. Monday and left at 5 p.m. Friday. It was long.'],
    ['e.g./i.e.', 'Many things, e.g. rent, and that is, i.e. costs, rose. It hurt.'],
    ['vs./etc.', 'Tenants vs. landlords, rent, etc. are the issue. It matters.'],
    ['initials', 'J. K. Smith wrote to me. He was kind.'],
    ['Spanish', 'Dra. López y la Sra. Ruiz viven en EE.UU. desde 2010, p. ej. en Reno. Es largo.'],
  ];
  for (const [name, text] of keep) {
    it(name, () => {
      const parts = splitSentences(text);
      expect(parts.length).toBe(2);
      expect(parts.join(' ')).toBe(text);
    });
  }

  it('does not split decimals or money', () => {
    expect(splitSentences('Rent rose $4.50 a day, 3.5 percent a year. It hurts.')).toEqual(['Rent rose $4.50 a day, 3.5 percent a year.', 'It hurts.']);
  });
  it('ends a sentence on a plain period, question and exclamation', () => {
    expect(splitSentences('I pay rent. Why is it so high? Fix it!')).toEqual(['I pay rent.', 'Why is it so high?', 'Fix it!']);
  });
  it('keeps an ellipsis with its sentence when lowercase follows', () => {
    expect(splitSentences('Well... maybe it works. Then we go.')).toEqual(['Well... maybe it works.', 'Then we go.']);
  });
  it('splits after a period inside quotes or parentheses', () => {
    expect(splitSentences('She said "Fix H.R. 3514." Then she left.')).toEqual(['She said "Fix H.R. 3514."', 'Then she left.']);
    expect(splitSentences('It passed (by one vote.) Then it failed.')).toEqual(['It passed (by one vote.)', 'Then it failed.']);
  });
  it('splits on newlines in line mode and keeps pieces in order', () => {
    expect(splitSentences('Dear Rep. Titus\nI back S. 1972. Thank you.')).toEqual(['Dear Rep. Titus', 'I back S. 1972.', 'Thank you.']);
  });
  it('contact-sentences re-exports the shared splitter', () => {
    expect(contactSplit).toBe(splitSentences);
  });
  it('loose mode still never cuts a bill number', () => {
    expect(splitSentencesRaw('I back H.R. 3514 and S. 1972. then Dr. Oz spoke. ok', { loose: true })).toEqual(['I back H.R. 3514 and S. 1972.', 'then Dr. Oz spoke.', 'ok']);
  });
  it('spans point at the exact text and mapSentences keeps the whitespace between', () => {
    const t = 'A b. C d.\n\nE f.';
    for (const sp of sentenceSpans(t)) expect(t.slice(sp.start, sp.end)).toBe(sp.text);
    expect(mapSentences(t, (s) => s.toUpperCase())).toBe('A B. C D.\n\nE F.');
  });
  it('endsInAbbreviation', () => {
    for (const x of ['vote on H.R.', 'see S.', '(S.B.', 'ask Dr.', 'the U.S.', '"H.J.Res.']) expect(endsInAbbreviation(x)).toBe(true);
    for (const x of ['I pay rent.', 'It was no.', 'in 2020.', 'He said "go."']) expect(endsInAbbreviation(x)).toBe(false);
  });
});

describe('property: generated sentences with bill tokens', () => {
  // Deterministic generator (no Math.random) so a failure reproduces.
  let seed = 12345;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const pick = <T,>(a: T[]): T => a[rnd(a.length)];
  const tokens = ['H.R. 3514', 'S. 1972', 'S.B. 217', 'Dr. Oz', '$4.50', 'U.S.', 'H.J.Res. 12', 'A.B. 156', 'Sen. Rosen', 'Rep. Titus', 'No. 5', 'J. K. Smith', '3.5 percent', 'p.m.', 'St. Mary'];
  const lead = ['Please vote yes on', 'I ask you to cosponsor', 'Talk to', 'My rent is', 'We wrote about', 'Nevada needs', 'Call'];
  const tail = ['and act now', 'this week', 'before the session ends', 'for my family', 'today'];
  const ends = ['.', '!', '?'];
  const generated = (): string[] => {
    const n = 1 + rnd(4);
    return Array.from({ length: n }, () => `${pick(lead)} ${pick(tokens)}${rnd(2) ? ` ${pick(tail)}` : ''}${pick(ends)}`);
  };
  const BARE_START = /^\d/;
  const DANGLING = /(?:^|\s)(?:(?:[A-Za-z]{1,4}\.){2,}|[A-Z]\.|Dr\.|Mr\.|Mrs\.|Ms\.|Sen\.|Rep\.|No\.|St\.)$/;

  it('200 generated texts: nothing cut, nothing reordered, no bare-number start, no dangling abbreviation', () => {
    for (let i = 0; i < 200; i++) {
      const sents = generated();
      const text = sents.join(' ');
      for (const loose of [false, true]) {
        const parts = splitSentencesRaw(text, { loose });
        expect(parts.join(' ')).toBe(text);
        for (const p of parts) {
          expect(BARE_START.test(p)).toBe(false);
          // A piece may end in "U.S." or "p.m." only when that is the true end of the generated sentence.
          if (DANGLING.test(p)) expect(sents.includes(p) || sents.some((s) => s.endsWith(p))).toBe(true);
        }
        // Every generated sentence is whole inside exactly one piece (joins are allowed after a trailing abbreviation, cuts never).
        for (const s of sents) expect(parts.some((p) => p.includes(s))).toBe(true);
      }
      expect(splitSentences(text).join(' ')).toBe(text);
    }
  });
});
