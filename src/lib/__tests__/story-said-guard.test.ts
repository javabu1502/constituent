import { describe, expect, it } from 'vitest';
import { checkReply, SAID_WHY, correctionFor } from '@/lib/story-guide-guards';
import { storyGuideTurn } from '@/lib/story-guide-turn';

const g = (content: string) => ({ role: 'assistant', content });
const t = (content: string) => ({ role: 'user', content });
const fires = (q: string, teller: string, lang: 'en' | 'es' = 'en') =>
  checkReply(q, { messages: [g('Hi.'), t(teller)], lang, topicText: '' }).find((v) => v.guard === 'l' && v.why === SAID_WHY);

const NO_SPEECH = 'The limit on my card is $40 a day and my rent is due. The elevator in our building has been broken since June.';
const SPEECH = 'The landlord said the part is on order. The elevator has been broken since June.';
const ES_NO = 'Me dolía una muela y Medicaid no la arreglaba. Estoy esperando desde febrero.';

const SHOULD_FIRE: [string, string, 'en' | 'es'][] = [
  ['What reason did they give for the $40 limit?', NO_SPEECH, 'en'],
  ['What did the doctors who saw him before June tell you about the cough?', 'My son coughed all spring and the clinic was far away.', 'en'],
  ['What was the reason you were given for why the elevator broke?', NO_SPEECH, 'en'],
  ['What did the landlord say about the elevator?', NO_SPEECH, 'en'],
  ['What were you told about what happened during the drive to Bishop?', 'My husband drove two hours to Bishop for the scan.', 'en'],
  ['¿Qué le han dicho sobre la fecha de la cita?', ES_NO, 'es'],
  ['What explanation were you given for the denial?', 'My SNAP stopped in April.', 'en'],
  ['What did the school tell you about the bus?', 'My daughter walks two miles since September.', 'en'],
  ['What has the county said about the road?', 'Our road has not been graded since 2021.', 'en'],
  ['What have they told you about the hearing date?', 'I filed for a protection order nine days ago and there is no date.', 'en'],
  ['What reason did the office give?', 'My SNAP stopped in April.', 'en'],
  ['What is the reason they gave for closing the office?', 'The WIC office closed in March.', 'en'],
  ['What does the district say about the speech therapist?', 'There has been no speech therapist since September.', 'en'],
  ['¿Qué le dijeron cuando llamó a Medicaid?', ES_NO, 'es'],
  ['¿Qué razón le dieron para negarle el arreglo?', ES_NO, 'es'],
];
const SHOULD_NOT: [string, string, 'en' | 'es'][] = [
  ['What did the landlord say about the part?', SPEECH, 'en'],
  ['What reason did they give for the delay?', 'The clinic told me the doctor left. I waited four months.', 'en'],
  ['What have they told you about the hearing date?', 'The clerk said hearings run three weeks out.', 'en'],
  ['What did the doctors tell you?', 'The doctors explained that it was serious.', 'en'],
  ['¿Qué le dijeron cuando llamó?', 'Llamé y me contestaron que no había citas.', 'es'],
  ['¿Qué razón le dieron?', 'Me dijeron que no calificaba.', 'es'],
  ['What were you told about the hearing date?', 'The clerk said hearings run three weeks out.', 'en'],
  ['¿Qué le han dicho sobre la fecha?', 'Me dijeron que no calificaba.', 'es'],
  ['What explanation were you given for the denial?', 'The caseworker said I earn too much.', 'en'],
  ['What happened after the elevator broke?', NO_SPEECH, 'en'],
  ['Where does the elevator repair stand now?', NO_SPEECH, 'en'],
  ['How much did the two tires cost?', NO_SPEECH, 'en'],
  ['What did you do for care in the weeks after it closed?', NO_SPEECH, 'en'],
  ['What did you pay for the repair?', NO_SPEECH, 'en'],
  ['¿Cuánto tiempo lleva esperando?', ES_NO, 'es'],
];

describe('the said/told guard (id l): a said/told/reason question the teller gave no ground for', () => {
  it('fires on 15 questions and not on 15 others', () => {
    const wrong: string[] = [];
    for (const [q, tl, l] of SHOULD_FIRE) if (!fires(q, tl, l)) wrong.push(`should fire: ${q}`);
    for (const [q, tl, l] of SHOULD_NOT) if (fires(q, tl, l)) wrong.push(`should not fire: ${q}`);
    expect(SHOULD_FIRE.length + SHOULD_NOT.length).toBe(30);
    expect(wrong).toEqual([]);
  });
  it('is a style fault with the given retry text', () => {
    const v = fires('What reason did they give for the $40 limit?', NO_SPEECH)!;
    expect(v.tier).toBe('style');
    expect(v.why).toBe(SAID_WHY);
    expect(correctionFor([v], 'What reason did they give?', true)).toMatch(/They did not say anyone told them this\. Ask what happened or where it stands now instead\./);
    expect(correctionFor([v], 'What reason did they give?', true)).not.toMatch(/Ask it again as one open question/);
  });
  it('uses the one existing retry: two wording calls at most, same as another style fault', async () => {
    const msgs = [g('Hi.'), t('The limit on my card is $40 a day. I pay $190 a month in fees for it.'), g('How long has that been so?'), t('Since March, and it was $90 before.')];
    let n = 0;
    const replies = [
      JSON.stringify({ question: 'What reason did they give for the $40 limit?', assumes: null }),
      JSON.stringify({ question: 'How has the $40 limit changed your month?', assumes: null }),
    ];
    const r = await storyGuideTurn({ campaign: { headline: 'Bank fees', description: 'd', story_prompt: null, usage_statement: null, language: 'en' }, topic: 'bank fees', messages: msgs, complete: async () => replies[Math.min(n++, 1)] });
    expect(r.calls.wording).toBe(2);
    expect(r.reply).toMatch(/changed your month/);
    expect(r.hits[0]).toMatchObject({ guard: 'l', tier: 'style', attempt: 1 });
  });
});
