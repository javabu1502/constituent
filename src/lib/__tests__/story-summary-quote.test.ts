import { describe, it, expect } from 'vitest';
import { isUndefinedColumn, withOptionalColumns } from '../optional-columns';
import { pullQuoteOk } from '../copy/storyteller';
import { askedMoreThanOne, firstQuestionOnly } from '../story-interview-prompt';
import { storyGuideReply, type Complete } from '../story-guide-turn';

describe('optional columns', () => {
  it('recognises both ways the database says a column is missing', () => {
    expect(isUndefinedColumn({ code: '42703', message: 'column stories.summary does not exist' })).toBe(true);
    expect(isUndefinedColumn({ code: 'PGRST204', message: "Could not find the 'summary' column of 'stories' in the schema cache" })).toBe(true);
    expect(isUndefinedColumn({ code: '23505', message: 'duplicate key' })).toBe(false);
    expect(isUndefinedColumn(null)).toBe(false);
  });
  it('runs again without the extra columns only when they are missing', async () => {
    const calls: boolean[] = [];
    const missing = await withOptionalColumns(async (extra) => {
      calls.push(extra);
      return extra ? { error: { code: '42703' } } : { error: null, data: 'ok' };
    });
    expect(calls).toEqual([true, false]);
    expect((missing as { data?: string }).data).toBe('ok');

    const present: boolean[] = [];
    await withOptionalColumns(async (extra) => { present.push(extra); return { error: null }; });
    expect(present).toEqual([true]);

    const other: boolean[] = [];
    const res = await withOptionalColumns(async (extra) => { other.push(extra); return { error: { code: '500' } }; });
    expect(other).toEqual([true]);
    expect(res.error).toEqual({ code: '500' });
  });
});

describe('the pull quote must be theirs', () => {
  const interview = ['Our day care closed on us. We got one week notice.'];
  const body = 'Last spring my day care closed. I got one week notice and called eleven places.';
  it('accepts a line from the final story or from the interview', () => {
    expect(pullQuoteOk('I got one week notice and called eleven places.', body, interview)).toBe(true);
    expect(pullQuoteOk('We got one week notice.', body, interview)).toBe(true);
    expect(pullQuoteOk('"we got one week notice."', body, interview)).toBe(true);
  });
  it('rejects an edited line that is in neither, and an empty one', () => {
    expect(pullQuoteOk('We got two weeks notice.', body, interview)).toBe(false);
    expect(pullQuoteOk('   ', body, interview)).toBe(false);
  });
});

describe('exactly one question', () => {
  it('spots two questions, and two joined in one sentence', () => {
    expect(askedMoreThanOne('What happened? And then what?')).toBe(true);
    expect(askedMoreThanOne('What was it like to miss those days, and what did the cut to your hours mean for you?')).toBe(true);
    expect(askedMoreThanOne('¿Qué hizo, y qué pasó con su trabajo?')).toBe(true);
    expect(askedMoreThanOne('What happened when your manager cut your hours, how did that change things for you?')).toBe(true);
    expect(askedMoreThanOne('What happened that week when you found out?')).toBe(false);
    expect(askedMoreThanOne('When your hours got cut, what did that mean for your family?')).toBe(false);
    expect(askedMoreThanOne("I think we've got a strong story here. Press 'Turn this into my story' whenever you're ready.")).toBe(false);
  });
  it('keeps only the first question', () => {
    expect(firstQuestionOnly('What was it like to miss those days, and what did the cut mean for you?')).toBe('What was it like to miss those days?');
    expect(firstQuestionOnly('What happened? And then what?')).toBe('What happened?');
    expect(firstQuestionOnly('What happened when your manager cut your hours, how did that change things?')).toBe('What happened when your manager cut your hours?');
  });
});

const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
const campaign = { headline: 'h', description: 'd', story_prompt: 'p', usage_statement: null, language: 'en' as const };

describe('the guide asks one question and never says "not enough yet" with questions left', () => {
  it('retries a reply that joined two questions, then uses the single one', async () => {
    const msgs = [{ role: 'assistant', content: 'Greeting?' }, { role: 'user', content: 'Day care closed on us in March.' }];
    let n = 0;
    const complete: Complete = async (system) => {
      if (/Answer with exactly one word/.test(system)) return 'NO';
      n++;
      return n === 1 ? 'What happened that week, and what did you do about work?' : 'What happened that week?';
    };
    const turn = await storyGuideReply(campaign, msgs, complete);
    expect(turn.reply).toBe('What happened that week?');
    expect(turn.retries).toBe(1);
  });
  it('trims to the first question when the retry still joins two', async () => {
    const msgs = [{ role: 'assistant', content: 'Greeting?' }, { role: 'user', content: 'Day care closed on us in March.' }];
    const complete: Complete = async (system) => (/Answer with exactly one word/.test(system) ? 'NO' : 'What happened that week, and what did you do about work?');
    const turn = await storyGuideReply(campaign, msgs, complete);
    expect(turn.reply).toBe('What happened that week?');
  });
  it('after a decline and under the minimum, a closing is replaced by a question, not the not-enough line', async () => {
    const msgs = [
      { role: 'assistant', content: 'Greeting?' },
      { role: 'user', content: 'Day care closed on us.' },
      { role: 'assistant', content: 'What did that mean for your family?' },
      { role: 'user', content: "That's private, I'd rather not say." },
    ];
    const closing = "I think we've got a strong story here. Press 'Turn this into my story' whenever you're ready, and you'll be able to edit and add to it.";
    const complete: Complete = async (system) => (/Answer with exactly one word/.test(system) ? 'NO' : closing);
    const turn = await storyGuideReply(campaign, msgs, complete);
    expect(turn.reply).not.toMatch(/not enough here yet/);
    expect(turn.reply).toMatch(/\?$/);
    expect(turn.reply).toMatch(/decision-makers/);
  });
  it('does not repeat a question already asked or declined', async () => {
    const asked = 'What do you want decision-makers to understand or do about this?';
    const msgs = [
      { role: 'assistant', content: 'Greeting?' },
      { role: 'user', content: 'Day care closed on us.' },
      { role: 'assistant', content: asked },
      { role: 'user', content: 'skip' },
    ];
    const closing = "I think we've got a strong story here. Press 'Turn this into my story' whenever you're ready.";
    const complete: Complete = async (system) => (/Answer with exactly one word/.test(system) ? 'NO' : closing);
    const turn = await storyGuideReply(campaign, msgs, complete);
    expect(turn.reply).not.toBe(asked);
    expect(turn.reply).toMatch(/\?$/);
  });
  it('unused: words helper', () => {
    expect(words(3)).toBe('w0 w1 w2');
  });
});
