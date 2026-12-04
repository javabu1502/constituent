import { describe, it, expect } from 'vitest';
import { tellerGaveAsk, volunteeredAsk, askReplyWasNotAsk, isAskDecline, tellerAskText } from '../story-ask';
import { askInfo } from '../story-guide-turn';
import { plainTitleFromTeller } from '../story-draft-check';
import { titleProblems } from '../story-faithful';

const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const ASK = 'What do you want decision-makers to understand or do about this?';
const ASK_ES = '¿Qué le gustaría que hiciera un legislador sobre salarios no pagados?';
const conv = (reply: string, q = ASK) => [g('Tell us.'), t('My story is long enough to count here.'), g(q), t(reply)];

describe('round five: the four faulty ask exchanges', () => {
  it('an instruction without a marker word is the ask (English and Spanish)', () => {
    expect(tellerGaveAsk(conv('finish the permanent drainage project the county keeps putting off.'))).toBe(true);
    expect(tellerGaveAsk(conv('que resuelvan las quejas mas rapido', ASK_ES))).toBe(true);
    expect(askInfo(conv('finish the permanent drainage project the county keeps putting off.')).second).toBe(false);
  });
  it('"I don\'t know" is a decline of the ask: accepted, never asked again, no ask in the draft', () => {
    const msgs = conv("Honestly I don't know. I'm just telling you what happened.");
    expect(isAskDecline(msgs[3].content)).toBe(true);
    expect(tellerGaveAsk(msgs)).toBe(false);
    expect(askReplyWasNotAsk(msgs)).toBe(false);
    const info = askInfo(msgs);
    expect(info.declined).toBe(true);
    expect(info.second).toBe(false);
    for (const r of ['no sé', 'No estoy segura', 'not sure', 'no idea']) expect(isAskDecline(r), r).toBe(true);
  });
  it('"I want the state to ..." said earlier is volunteered', () => {
    expect(volunteeredAsk('I want the state to make it easier for a small town pharmacy to stay open, and to let the clinic here hand out prescriptions.')).toBe(true);
    expect(tellerAskText([t('I want the state to make it easier for a small town pharmacy to stay open.')])).toContain('state');
  });
  it('a description is still not an ask', () => {
    expect(tellerGaveAsk(conv('The room is still empty with its cribs.'))).toBe(false);
  });
});

describe('round five: the fallback title', () => {
  const therapy = [
    'My son has Down syndrome and he waited nine months for speech therapy through the state program.',
    "He's three now and doing pretty well with his communication. He uses about 20 signs and five words.",
    'My son waited nine months when he was supposed to get services within 45 days.',
  ];
  it('keeps the model title that moves 45 days next to a new verb', () => {
    expect(titleProblems('Nine Months Waiting for Services Meant to Start in 45 Days', therapy)).toEqual([]);
  });
  it('when a fallback is needed it comes from the first message, never a later sentence about how things are now', () => {
    const title = plainTitleFromTeller(therapy, ['early intervention services for babies and toddlers']);
    expect(title).toBe('He waited nine months for speech therapy through the state program');
    expect(title).not.toMatch(/pretty well/);
  });
});
