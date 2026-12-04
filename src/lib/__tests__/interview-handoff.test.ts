import { describe, it, expect } from 'vitest';
import { tryParseInterviewResult, interviewDisplayText, hideHandoff, cleanChatText, looksSpanish } from '../interview-handoff';

const payload = { ready: true, issue: 'rent increases', issueCategory: 'Housing', ask: 'cap rent increases', personalWhy: 'My rent went up 300 dollars.', suggestedTone: 'personal' };
const json = JSON.stringify(payload, null, 2);

describe('tryParseInterviewResult', () => {
  it('reads the fenced hand-off', () => {
    expect(tryParseInterviewResult('```json\n' + json + '\n```')).toEqual(payload);
  });

  // The fallback: a model that drops the fence used to strand the person
  // looking at raw JSON with no way forward.
  it('falls back to an unfenced block that carries "ready": true', () => {
    expect(tryParseInterviewResult(json)).toEqual(payload);
    expect(tryParseInterviewResult(`Here it is.\n${json}\nThanks.`)).toEqual(payload);
  });

  it('takes the last ready block when there are two', () => {
    const first = JSON.stringify({ ...payload, ask: 'old ask' });
    expect(tryParseInterviewResult(`${first}\n\n${json}`)?.ask).toBe('cap rent increases');
  });

  it('is not fooled by a brace inside their story', () => {
    const tricky = JSON.stringify({ ...payload, personalWhy: 'The notice said {see attached} and nothing else.' });
    expect(tryParseInterviewResult(tricky)?.personalWhy).toBe('The notice said {see attached} and nothing else.');
  });

  it('falls back when the fenced block is not the hand-off', () => {
    expect(tryParseInterviewResult('```json\n{"note": 1}\n```\n' + json)).toEqual(payload);
  });

  it.each([
    ['prose only', 'What would you like your officials to do?'],
    ['a block without ready', '{"issue": "rent", "ask": "cap it"}'],
    ['ready false', '{"ready": false, "issue": "rent", "ask": "cap it"}'],
    ['no issue', '{"ready": true, "issue": "", "ask": "cap it"}'],
    ['half a block', '```json\n{"ready": true, "issue": "rent", "as'],
    ['broken JSON', '{"ready": true, "issue": "rent" "ask": "x"}'],
  ])('rejects %s', (_label, text) => {
    expect(tryParseInterviewResult(text)).toBeNull();
  });

  it('takes dashes and markdown out of the fields', () => {
    const r = tryParseInterviewResult(JSON.stringify({ ...payload, personalWhy: 'It went up — a lot — and *I* cannot pay.' }));
    expect(r?.personalWhy).toBe('It went up, a lot, and I cannot pay.');
  });

  it('settles the tone from the story when the model gives none it knows', () => {
    expect(tryParseInterviewResult(JSON.stringify({ ...payload, suggestedTone: '"personal" or "professional"' }))?.suggestedTone).toBe('personal');
    expect(tryParseInterviewResult(JSON.stringify({ ...payload, personalWhy: '', suggestedTone: undefined }))?.suggestedTone).toBe('professional');
  });
});

describe('what the chat bubble shows', () => {
  it('hides a finished hand-off, fenced or not', () => {
    expect(interviewDisplayText('```json\n' + json + '\n```')).toBe('');
    expect(interviewDisplayText(json)).toBe('');
    expect(interviewDisplayText(`One moment.\n${json}`)).toBe('One moment.');
  });

  it('never shows partial JSON while it streams in', () => {
    const fenced = '```json\n' + json + '\n```';
    for (const full of [fenced, json]) {
      for (let i = 1; i <= full.length; i++) {
        const shown = interviewDisplayText(full.slice(0, i));
        expect(shown).not.toMatch(/[{}"`]|ready|issue/);
      }
    }
  });

  it('leaves an ordinary reply alone, braces and all', () => {
    expect(hideHandoff('What do you want them to do?')).toBe('What do you want them to do?');
    expect(hideHandoff('Use the form {name} on the site.')).toBe('Use the form {name} on the site.');
  });

  it('strips markdown marks, dashes and link syntax', () => {
    expect(cleanChatText('What do *you* want **them** to do — exactly? See [this page](https://example.com/x).')).toBe(
      'What do you want them to do, exactly? See this page.',
    );
  });
});

describe('looksSpanish', () => {
  it.each([
    ['Mi renta subió 25% este año y el dueño no arregla el aire', true],
    ['Quiero que la legislatura apruebe protecciones para inquilinos', true],
    ['My rent went up and the landlord will not fix the air', false],
    ['no', false],
    ['', false],
  ])('%s -> %s', (text, expected) => {
    expect(looksSpanish(text)).toBe(expected);
  });
});

import {
  storyGuideServerReply,
  storyClosingAllowed,
  storyRetryDirective,
  cleanGuideReply,
  storyGuideClosedTooEarly,
  storyTurnDirective,
  STORY_GUIDE_MAX_QUESTIONS,
} from '../story-interview-prompt';
import {
  STORY_MIN_TELLER_WORDS,
  classifyAnswer,
  storyQuestionBudget,
  STORY_MIN_TELLER_WORDS_DECLINED,
  STORY_CLOSE_TELLER_WORDS,
  storyMinWords,
  storyTellerDeclined,
} from '../copy/storyteller';

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
const CLOSING = "I think we've got a strong story here. Press 'Turn this into my story' whenever you're ready, and you'll be able to edit and add to it.";

describe('the story guide budget', () => {
  const turns = (n: number, answer = words(80)) => {
    const out: { role: string; content: string }[] = [{ role: 'assistant', content: 'Greeting. What has your experience been?' }];
    for (let i = 0; i < n; i++) {
      out.push({ role: 'user', content: answer });
      if (i < n - 1) out.push({ role: 'assistant', content: 'A question?' });
    }
    return out;
  };

  it('gives the guide five questions', () => {
    expect(STORY_GUIDE_MAX_QUESTIONS).toBe(5);
  });

  it('leaves the first five replies to the model', () => {
    for (let n = 1; n <= STORY_GUIDE_MAX_QUESTIONS; n++) expect(storyGuideServerReply({ language: 'en' }, turns(n))).toBeNull();
  });

  it('closes by itself once the budget is spent and there is enough to draft from', () => {
    expect(storyGuideServerReply({ language: 'en' }, turns(6))).toMatch(/Turn this into my story/);
    expect(storyGuideServerReply({ language: 'es' }, turns(6, 'La guardería cerró y no pude ir a trabajar ' + words(20)))).toMatch(/Convertir esto/);
  });

  it('asks for more instead when the budget is spent but the button would be disabled', () => {
    const reply = storyGuideServerReply({ language: 'en' }, turns(9, 'too expensive'));
    expect(reply).not.toMatch(/Turn this into my story/);
    expect(reply).toMatch(/few more sentences/);
  });

  it('does not close on someone the guide already stopped asking', () => {
    const msgs = [...turns(5), { role: 'assistant', content: 'This campaign is asking about something else.' }, { role: 'user', content: 'ok thanks' }];
    expect(storyGuideServerReply({ language: 'en' }, msgs)).toBeNull();
  });
});

describe('closing too early', () => {
  const convo = (userWords: number[], extra: string[] = []) => {
    const out: { role: string; content: string }[] = [{ role: 'assistant', content: 'Greeting?' }];
    userWords.forEach((n, i) => {
      out.push({ role: 'user', content: (extra[i] ?? '') + ' ' + words(n) });
      out.push({ role: 'assistant', content: 'Q?' });
    });
    return out;
  };

  // Plain words with no number, date or amount in them: nothing concrete yet.
  const plainConvo = (userWords: number[]) => {
    const out: { role: string; content: string }[] = [{ role: 'assistant', content: 'Greeting?' }];
    userWords.forEach((n) => {
      out.push({ role: 'user', content: new Array(n).fill('word').join(' ') });
      out.push({ role: 'assistant', content: 'Q?' });
    });
    return out;
  };

  it('blocks the closing under 70 words with questions left when nothing concrete was given', () => {
    const msgs = plainConvo([30, 25]);
    expect(storyGuideClosedTooEarly(CLOSING, msgs)).toBe(true);
    expect(storyGuideClosedTooEarly('What happened that day?', msgs)).toBe(false);
  });

  it('allows the closing at 70 words when the ask is in hand', () => {
    expect(storyGuideClosedTooEarly(CLOSING, convo([40, 35]), true)).toBe(false);
  });

  it('never allows the closing while the ask is missing, however many words', () => {
    expect(storyClosingAllowed(convo([60, 60]), false)).toBe(false);
    expect(storyGuideClosedTooEarly(CLOSING, convo([60, 60]), false)).toBe(true);
  });

  it('allows the closing without the ask once they declined that question', () => {
    const msgs = [
      { role: 'assistant', content: 'What do you want decision-makers to understand or do?' },
      { role: 'user', content: "That's private, I'd rather not say." },
      ...convo([60, 30]),
    ];
    expect(storyClosingAllowed(msgs, false)).toBe(true);
  });

  it('the last resort (retries spent) accepts 40 words with the ask', () => {
    expect(storyClosingAllowed(plainConvo([25, 20]), true)).toBe(false);
    expect(storyClosingAllowed(plainConvo([25, 20]), true, true)).toBe(true);
    expect(storyClosingAllowed(plainConvo([25, 20]), false, true)).toBe(false);
  });

  it('closes under 70 words once the ask is in hand and one concrete detail exists', () => {
    // convo() puts a number in every message, so this has a concrete detail at 45 words.
    expect(storyClosingAllowed(convo([25, 20]), true)).toBe(true);
    expect(storyClosingAllowed(convo([25, 20]), false)).toBe(false);
    // Still not under the 40-word compose floor.
    expect(storyClosingAllowed(convo([15, 10]), true)).toBe(false);
  });

  it('allows the closing under 70 words once they have asked to just write it, after the ask was asked for', () => {
    const msgs = convo([25, 5], ['', 'Can you just write it for me?']);
    expect(storyTellerDeclined(msgs)).toBe(true);
    expect(storyClosingAllowed(msgs, true)).toBe(true);
    // The very turn they ask to write it, with the ask missing: ask it once.
    const justNow = [{ role: 'assistant', content: 'Q?' }, { role: 'user', content: words(30) + ' just write it for me' }];
    expect(storyClosingAllowed(justNow, false)).toBe(false);
  });

  it('still needs the lower floor even when they declined', () => {
    expect(storyGuideClosedTooEarly(CLOSING, convo([4, 4], ['', 'I would rather not say.']))).toBe(true);
  });

  it('treats one decline as a skipped question, two in a row as ending the questions', () => {
    const skip = { role: 'user', content: 'I’d rather not say.' };
    const base = convo([30]);
    expect(storyTellerDeclined([...base, skip])).toBe(false);
    expect(storyTellerDeclined([...base, skip, { role: 'assistant', content: 'Q?' }, skip])).toBe(true);
  });
});

describe('a reply is never empty', () => {
  it('cleans an echoed count and keeps the question (the exact failing input)', () => {
    // Was reduced to "?" because the old pattern ate everything up to the question mark.
    const input = 'You have 3 questions left, including this one: what do you want decision-makers to understand or do about child care?';
    expect(cleanGuideReply(input)).toBe('What do you want decision-makers to understand or do about child care?');
  });
  it('handles the other forms of the echo', () => {
    expect(cleanGuideReply('You have 3 questions left. What happened next?')).toBe('What happened next?');
    expect(cleanGuideReply('Questions left: 2 (this is a count for you). What happened next?')).toBe('What happened next?');
    expect(cleanGuideReply('What happened next?')).toBe('What happened next?');
  });
  it('drops a filler opener', () => {
    expect(cleanGuideReply('I understand. Is there a time that stands out?')).toBe('Is there a time that stands out?');
  });
  it('returns null when nothing readable is left', () => {
    expect(cleanGuideReply('?')).toBeNull();
    expect(cleanGuideReply('You have 3 questions left.')).toBeNull();
    expect(cleanGuideReply('  ')).toBeNull();
  });
});

describe('the retry after a too-early close', () => {
  const msgs = [
    { role: 'assistant', content: 'Greeting?' },
    { role: 'user', content: 'March. one week notice.' },
    { role: 'assistant', content: 'What happened that week?' },
    { role: 'user', content: "that's private" },
  ];
  it('lists every question already asked and what they said, verbatim', () => {
    const d = storyRetryDirective(msgs, true);
    expect(d).toContain('- What happened that week?');
    expect(d).toContain('- March. one week notice.');
    expect(d).toMatch(/never repeat or rephrase/);
  });
  it('asks for the ask when it is missing, and lists declined questions', () => {
    const d = storyRetryDirective(msgs, false);
    expect(d).toMatch(/what they want a decision-maker to understand or do/);
    expect(d).toMatch(/declined \(never ask for these/);
    expect(d).toContain('- What happened that week?');
  });
});

import { storyGuideReply, tellerHasAsk, type Complete } from '../story-guide-turn';
import { declinedQuestions, askDeclined } from '../copy/storyteller';

describe('declined pieces are never asked again', () => {
  const msgs = [
    { role: 'assistant', content: 'Greeting?' },
    { role: 'user', content: 'Day care closed on us.' },
    { role: 'assistant', content: 'What did cutting your hours mean for your family?' },
    { role: 'user', content: "That's private, I'd rather not say." },
  ];
  it('stores the question that drew the decline', () => {
    expect(declinedQuestions(msgs)).toEqual(['What did cutting your hours mean for your family?']);
  });
  it('puts it in the directive as never-ask-again', () => {
    const d = storyTurnDirective({ userTurns: 3, tellerWords: 20, lastKind: 'decline', declinedQs: declinedQuestions(msgs) });
    expect(d).toContain('never ask for any of them again');
    expect(d).toContain('What did cutting your hours mean for your family?');
  });
  it('knows when the declined question was the ask', () => {
    expect(askDeclined(msgs)).toBe(false);
    expect(askDeclined([{ role: 'assistant', content: 'What do you want decision-makers to do?' }, { role: 'user', content: 'skip' }])).toBe(true);
  });
});

describe('the ask is checked in code', () => {
  const guideOf = (answers: Record<string, string>): Complete => async (system, m) => {
    if (/Answer with exactly one word/.test(system)) return answers[m[0].content] ?? 'NO';
    return CLOSING;
  };
  it('reads YES and NO, in English and Spanish', async () => {
    const complete = guideOf({ 'I want legislators to fund more slots.': 'YES', 'Necesitan financiar más cupos.': 'SÍ' });
    expect(await tellerHasAsk([{ role: 'user', content: 'I want legislators to fund more slots.' }], complete)).toBe(true);
    expect(await tellerHasAsk([{ role: 'user', content: 'Necesitan financiar más cupos.' }], complete)).toBe(true);
    expect(await tellerHasAsk([{ role: 'user', content: 'I missed four days of work.' }], complete)).toBe(false);
  });
  it('replaces a closing with a question about the ask when it is missing', async () => {
    const msgs = [
      { role: 'assistant', content: 'Greeting?' },
      { role: 'user', content: words(45) + ' day care closed' },
      { role: 'assistant', content: 'Q?' },
      { role: 'user', content: words(40) + ' hours were cut' },
    ];
    const turn = await storyGuideReply({ headline: 'h', description: 'd', story_prompt: 'p', usage_statement: null, language: 'en' }, msgs, guideOf({}));
    expect(turn.reply).not.toMatch(/Turn this into my story/);
    expect(turn.reply).toMatch(/decision-makers/);
  });
  it('lets the closing stand when the ask is in hand and they have written enough', async () => {
    const msgs = [
      { role: 'assistant', content: 'Greeting?' },
      { role: 'user', content: words(45) + ' fund more slots' },
      { role: 'assistant', content: 'Q?' },
      { role: 'user', content: words(40) + ' hours were cut' },
    ];
    const complete: Complete = async (system) => (/Answer with exactly one word/.test(system) ? 'YES' : CLOSING);
    const turn = await storyGuideReply({ headline: 'h', description: 'd', story_prompt: 'p', usage_statement: null, language: 'en' }, msgs, complete);
    expect(turn.reply).toBe(CLOSING);
  });
  it('never returns an empty reply', async () => {
    const msgs = [{ role: 'assistant', content: 'Greeting?' }, { role: 'user', content: 'Day care closed.' }];
    let calls = 0;
    const complete: Complete = async (system) => {
      if (/Answer with exactly one word/.test(system)) return 'NO';
      calls++;
      return calls === 1 ? '?' : 'How many days did you miss?';
    };
    const turn = await storyGuideReply({ headline: 'h', description: 'd', story_prompt: 'p', usage_statement: null, language: 'en' }, msgs, complete);
    expect(turn.reply).toBe('How many days did you miss?');
    expect(turn.retries).toBe(1);
  });
});
