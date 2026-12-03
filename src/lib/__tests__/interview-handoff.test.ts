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

import { storyGuideServerReply, storyGuideCheckedReply, STORY_GUIDE_MAX_QUESTIONS } from '../story-interview-prompt';

describe('the story guide budget', () => {
  const turns = (n: number, answer = 'child care in Reno costs more than my rent and I had to cut my hours') => {
    const out: { role: string; content: string }[] = [{ role: 'assistant', content: 'Greeting. What has your experience been?' }];
    for (let i = 0; i < n; i++) {
      out.push({ role: 'user', content: answer });
      if (i < n - 1) out.push({ role: 'assistant', content: 'A question?' });
    }
    return out;
  };

  it('leaves the first three replies to the model', () => {
    for (let n = 1; n <= STORY_GUIDE_MAX_QUESTIONS; n++) expect(storyGuideServerReply({ language: 'en' }, turns(n))).toBeNull();
  });

  it('closes by itself after three questions when there is enough to draft from', () => {
    expect(storyGuideServerReply({ language: 'en' }, turns(4))).toMatch(/Turn this into my story/);
  });

  it('asks for a little more instead when the button would still be disabled', () => {
    const reply = storyGuideServerReply({ language: 'en' }, turns(4, 'too expensive'));
    expect(reply).not.toMatch(/Turn this into my story/);
    expect(reply).toMatch(/sentence or two/);
  });

  it('does not close on someone the guide already stopped asking', () => {
    const msgs = [...turns(3), { role: 'assistant', content: 'This campaign is asking about something else.' }, { role: 'user', content: 'ok thanks' }];
    expect(storyGuideServerReply({ language: 'en' }, msgs)).toBeNull();
  });

  it('never lets a closing sentence through while there is too little to draft from', () => {
    const closing = "I think we've got a strong story here. Press 'Turn this into my story' whenever you're ready.";
    expect(storyGuideCheckedReply(closing, turns(2, 'too expensive'))).toMatch(/sentence or two/);
    expect(storyGuideCheckedReply(closing, turns(2))).toBe(closing);
    expect(storyGuideCheckedReply('What happened?', turns(1, 'too expensive'))).toBe('What happened?');
  });
});
