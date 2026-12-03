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
    ['no ask', '{"ready": true, "issue": "rent", "ask": ""}'],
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
  storyGuideCheckedReply,
  storyGuideClosedTooEarly,
  stripEchoedCount,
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

  it('blocks the closing under 70 words with questions left', () => {
    const msgs = convo([30, 25]);
    expect(storyGuideClosedTooEarly(CLOSING, msgs)).toBe(true);
    expect(storyGuideCheckedReply(CLOSING, msgs)).toMatch(/When did this happen/);
    expect(storyGuideCheckedReply('What happened that day?', msgs)).toBe('What happened that day?');
  });

  it('allows the closing at 70 words', () => {
    const msgs = convo([40, 35]);
    expect(storyGuideClosedTooEarly(CLOSING, msgs)).toBe(false);
    expect(storyGuideCheckedReply(CLOSING, msgs)).toBe(CLOSING);
  });

  it('allows the closing under 70 words once they have asked to just write it', () => {
    const msgs = convo([25, 5], ['', 'Can you just write it for me?']);
    expect(storyTellerDeclined(msgs)).toBe(true);
    expect(storyGuideCheckedReply(CLOSING, msgs)).toBe(CLOSING);
  });

  it('still needs the lower floor even when they declined', () => {
    const msgs = convo([4, 4], ['', 'I would rather not say.']);
    expect(storyGuideClosedTooEarly(CLOSING, msgs)).toBe(true);
  });

  it('treats one tap of "Rather not say" as a skipped question, two as a decline', () => {
    const skip = { role: 'user', content: 'I’d rather not say.' };
    const base = convo([30]);
    expect(storyTellerDeclined([...base, skip])).toBe(false);
    expect(storyTellerDeclined([...base, skip, { role: 'assistant', content: 'Q?' }, skip])).toBe(true);
  });
});

describe('the per-turn directive', () => {
  it('forbids closing under 70 words and names the four pieces in order', () => {
    const d = storyTurnDirective({ userTurns: 2, tellerWords: 40 });
    expect(d).toMatch(/do not give the closing sentence/);
    expect(d).toMatch(/Questions left: 4/);
  });

  it('allows the closing at 70 words only when every piece is present', () => {
    const d = storyTurnDirective({ userTurns: 3, tellerWords: STORY_CLOSE_TELLER_WORDS });
    expect(d).toMatch(/all four pieces are present/);
    expect(d).toMatch(/exactly the closing sentence/);
  });

  it('gives a willing terse teller easier, narrower questions', () => {
    expect(storyTurnDirective({ userTurns: 2, tellerWords: 20, lastKind: 'short' })).toMatch(/short but willing/);
    expect(storyTurnDirective({ userTurns: 2, tellerWords: 20, lastKind: 'full' })).not.toMatch(/short but willing/);
  });

  it('accepts a decline at once and moves to a different piece', () => {
    const d = storyTurnDirective({ userTurns: 2, tellerWords: 20, lastKind: 'decline' });
    expect(d).toMatch(/Never ask for that thing again/);
    expect(d).toMatch(/different piece/);
    expect(d).not.toMatch(/short but willing/);
  });

  it('asks only for the missing ask, then closes, when they just asked to write it', () => {
    const d = storyTurnDirective({ userTurns: 2, tellerWords: 20, declined: true, justDeclined: true });
    expect(d).toMatch(/what they want a decision-maker/);
    expect(d).toMatch(/exactly the closing sentence/);
    expect(storyTurnDirective({ userTurns: 3, tellerWords: 20, declined: true })).toMatch(/Ask nothing/);
  });

  it('counts the budget it is given, 8 for thin answers', () => {
    expect(storyTurnDirective({ userTurns: 6, tellerWords: 30, budget: 8 })).toMatch(/Questions left: 3/);
    expect(storyTurnDirective({ userTurns: 9, tellerWords: 30, budget: 8 })).toMatch(/no questions left/);
    expect(storyTurnDirective({ userTurns: STORY_GUIDE_MAX_QUESTIONS + 1, tellerWords: 10, budget: 5 })).toMatch(/no questions left/);
  });
});

describe('short answers and declines are different things', () => {
  it('a short willing answer is never a decline', () => {
    for (const t of ["couldn't find care", 'it was hard', 'yes', 'last March', 'no hubo cupos', 'a lot of waitlists']) expect(classifyAnswer(t)).toBe('short');
  });
  it('a decline is never a short answer (English)', () => {
    for (const t of ['skip', 'No.', "I'd rather not say", "that's private", "I don't want to say", 'pass', 'Not comfortable sharing that', "I'd prefer to focus on the bigger picture", "I've said what I need to say"]) expect(classifyAnswer(t)).toBe('decline');
  });
  it('a decline is never a short answer (Spanish)', () => {
    for (const t of ['prefiero no decirlo', 'no quiero compartir eso', 'es privado', 'paso', 'No gracias']) expect(classifyAnswer(t)).toBe('decline');
  });
  it('asking the guide to write it is its own kind', () => {
    for (const t of ['just write it for me', 'Can you just write it?', 'escríbala usted']) expect(classifyAnswer(t)).toBe('write_it');
  });
  it('the Rather not say button is a decline', () => {
    expect(classifyAnswer('I’d rather not say.')).toBe('decline');
  });
  it('a long answer that contains a refusal is still an answer', () => {
    expect(classifyAnswer(words(30) + " I'd rather not say the rest")).toBe('full');
  });
});

describe('the question budget', () => {
  const msgs = (...users: string[]) => users.flatMap((u, i) => [...(i ? [{ role: 'assistant', content: 'Q?' }] : []), { role: 'user', content: u }]);
  it('is 8 for thin answers and 5 once they have written 70 words', () => {
    expect(storyQuestionBudget(msgs('couldn\'t find care', 'last March'))).toBe(8);
    expect(storyQuestionBudget(msgs(words(80)))).toBe(5);
  });
  it('is 5 once they have declined', () => {
    expect(storyQuestionBudget(msgs('Just write it'))).toBe(5);
    expect(storyQuestionBudget(msgs('skip', 'no'))).toBe(5);
  });
  it('one decline is a skipped question, two in a row end the questions', () => {
    expect(storyTellerDeclined(msgs('last March', 'skip'))).toBe(false);
    expect(storyTellerDeclined(msgs('skip', 'last March', 'skip'))).toBe(false);
    expect(storyTellerDeclined(msgs('skip', 'no'))).toBe(true);
  });
  it('lets the model answer through the eighth question for a terse teller and closes on the ninth', () => {
    const turns = (n: number) => {
      const out: { role: string; content: string }[] = [{ role: 'assistant', content: 'Greeting?' }];
      for (let i = 0; i < n; i++) {
        out.push({ role: 'user', content: 'couldn\'t find care' });
        if (i < n - 1) out.push({ role: 'assistant', content: 'Q?' });
      }
      return out;
    };
    expect(storyGuideServerReply({ language: 'en' }, turns(8))).toBeNull();
    expect(storyGuideServerReply({ language: 'en' }, turns(9))).toMatch(/not enough here yet/);
  });
});

describe('the compose button and the compose route agree', () => {
  it('uses 40 words, or 15 for someone who declined', () => {
    expect(STORY_MIN_TELLER_WORDS).toBe(40);
    const plain = [{ role: 'user', content: words(30) }];
    const declined = [{ role: 'user', content: 'Just write it for me. ' + words(15) }];
    expect(storyMinWords(plain)).toBe(STORY_MIN_TELLER_WORDS);
    expect(storyMinWords(declined)).toBe(STORY_MIN_TELLER_WORDS_DECLINED);
  });

  it('is the one rule both the client and the route import', async () => {
    const fs = await import('node:fs');
    const route = fs.readFileSync('src/app/api/stories/compose/route.ts', 'utf8');
    const client = fs.readFileSync('src/components/campaign/StorytellerFlow.tsx', 'utf8');
    expect(route).toMatch(/storyMinWords\(messages\)/);
    expect(client).toMatch(/storyMinWords\(messages\)/);
  });
});

describe('an echoed instruction never reaches the storyteller', () => {
  it('strips a leading count', () => {
    expect(stripEchoedCount('You have 3 questions left. What happened next?')).toBe('What happened next?');
    expect(stripEchoedCount('Questions left: 2. What happened next?')).toBe('What happened next?');
    expect(stripEchoedCount('What happened next?')).toBe('What happened next?');
  });
});
