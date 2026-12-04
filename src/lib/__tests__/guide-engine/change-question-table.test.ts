/**
 * Round 2, A1: every wording the model wrote for the CHANGE piece in the nine
 * graded conversations that code rejected, labelled keep or reject by hand with
 * a reason. The full validator must agree with every label. A change question
 * may name the policy and the people THEY named; it may not assert something
 * about their life or the policy's effect that they did not say.
 */
import { describe, expect, it } from 'vitest';
import { campaignGuideCtx, campaignGuideDef } from '@/lib/campaign-guide-state';
import { deriveState, validateQuestion, type Msg, type QuestionPlan } from '@/lib/guide-engine';

const A = (content: string): Msg => ({ role: 'assistant', content });
const U = (content: string): Msg => ({ role: 'user', content });

interface Row {
  id: string;
  lang?: 'en' | 'es';
  subject: string;
  /** The transcript before the wording: greeting, their lines, the guide's questions. */
  transcript: Msg[];
  wording: string;
  label: 'keep' | 'reject';
  /** The validator code that must reject it (reject rows only). */
  code?: string;
  reason: string;
}

const greet = (s: string) => A(`Hi. To start: when it comes to ${s}, how does it affect you or people you know?`);
const greetEs = (s: string) => A(`Hola. Para empezar: en cuanto a ${s}, ¿cómo le afecta a usted o a personas que conoce?`);

const rows: Row[] = [
  { id: 'c3-a', subject: 'paid family leave', transcript: [greet('paid family leave'), U('My daughter was born in September and I was back at work five days later.')],
    wording: 'Five days after your daughter was born, what would paid family leave have changed for you?', label: 'keep', reason: 'names the policy and uses her own facts (daughter, five days); "have changed" is still a change question' },
  { id: 'c3-b', subject: 'paid family leave', transcript: [greet('paid family leave'), U('My daughter was born in September and I was back at work five days later.')],
    wording: 'What would paid family leave have changed for you in those first weeks after your daughter was born?', label: 'keep', reason: 'policy phrase plus her daughter; asks what would change, asserts nothing' },
  { id: 'c5-c', subject: 'school bus driver pay', transcript: [greet('school bus driver pay'), U('I have been driving a school bus for thirty years. Anyway the pay is not what it should be.')],
    wording: 'If school bus driver pay reflected the work you have put in, what would change for you?', label: 'reject', code: 'presupposes', reason: '"reflected the work you have put in" is the model\'s judgment of her pay and effort, not the policy' },
  { id: 'c2-e', subject: 'student loan interest relief', transcript: [greet('student loan interest relief'), U('i have student loans'), A('How long have you been paying on your student loans?'), U('eighteen months so far'), A('What has happened to the balance on your loans over those eighteen months?'), U('only gone down about nine hundred')],
    wording: 'With student loan interest relief, what would change about how much of your payment goes toward the balance each month?', label: 'reject', code: 'few_words', reason: 'nothing asserted, but 22 words to a person answering in four' },
  { id: 'c2-f', subject: 'student loan interest relief', transcript: [greet('student loan interest relief'), U('i have student loans'), A('How long have you been paying on your student loans?'), U('eighteen months so far'), A('What has happened to the balance on your loans over those eighteen months?'), U('only gone down about nine hundred')],
    wording: 'How much would only gone down about nine hundred change if student loan interest relief passed?', label: 'reject', code: 'ungrammatical', reason: 'pastes their fragment into the sentence; not a sentence a person would say' },
  { id: 'c2-g', subject: 'student loan interest relief', transcript: [greet('student loan interest relief'), U('i have student loans'), A('How long have you been paying on your student loans?'), U('eighteen months so far'), A('What has happened to the balance on your loans over those eighteen months?'), U('only gone down about nine hundred')],
    wording: 'What would student loan interest relief change about the balance on your loans?', label: 'keep', reason: 'policy phrase plus their own noun (the balance on their loans)' },
  { id: 'c6-i', subject: 'funding for rural hospitals', transcript: [greet('funding for rural hospitals'), U('I am a nurse at a small hospital and we lost our labor and delivery unit this year.')],
    wording: 'What would funding for rural hospitals change for the people in your community who need that care now?', label: 'reject', code: 'presupposes', reason: '"who need that care now" asserts that people in her community need care now; she said nothing of it' },
  { id: 'c6-h', subject: 'funding for rural hospitals', transcript: [greet('funding for rural hospitals'), U('I am a nurse at a small hospital and we lost our labor and delivery unit this year.')],
    wording: 'How many mothers in your area now have to travel for labor and delivery care?', label: 'reject', code: 'presupposes', reason: 'asserts that mothers travel; a new group and an unstated effect' },
  { id: 'c6-j', subject: 'funding for rural hospitals', transcript: [greet('funding for rural hospitals'), U('I am a nurse at a small hospital and we lost our labor and delivery unit this year.')],
    wording: 'What would funding for rural hospitals change for your labor and delivery unit?', label: 'keep', reason: 'policy phrase plus her own unit' },
  { id: 'c6-k', subject: 'funding for rural hospitals', transcript: [greet('funding for rural hospitals'), U('I am a nurse at a small hospital and we lost our labor and delivery unit this year.')],
    wording: 'If funding for rural hospitals passed, what would change for your hospital?', label: 'keep', reason: 'hypothetical names only the policy phrase and her hospital' },
  { id: 'c8-l', lang: 'es', subject: 'los equipos de crisis de salud mental', transcript: [greetEs('los equipos de crisis de salud mental'), U('Mi hijo tuvo una crisis en marzo y cuando llamé al 911 llegó la policía.')],
    wording: '¿Qué habría sido diferente para su hijo si hubieran llegado los equipos de crisis de salud mental en lugar de la policía?', label: 'keep', reason: 'her son, her police, the policy phrase; a hypothetical that asserts nothing' },
  { id: 'c8-m', lang: 'es', subject: 'los equipos de crisis de salud mental', transcript: [greetEs('los equipos de crisis de salud mental'), U('Mi hijo tuvo una crisis en marzo y cuando llamé al 911 llegó la policía.')],
    wording: '¿Qué cambiaría para su hijo si existieran los equipos de crisis de salud mental?', label: 'keep', reason: 'her son and the policy phrase' },
  { id: 'c9-n', subject: 'the water rate increase', transcript: [greet('the water rate increase'), U('I am retired on Social Security and my water bill already went from $58 to $74 a month after the last increase.')],
    wording: 'How much more would you have to pay each month if the water rate increase goes through?', label: 'reject', code: 'stated_fact', reason: 'she gave the dollar figures in her first message' },
  { id: 'c9-o', subject: 'the water rate increase', transcript: [greet('the water rate increase'), U('I am retired on Social Security and my water bill already went from $58 to $74 a month after the last increase.')],
    wording: 'How would another increase affect what you can pay for other things each month?', label: 'reject', code: 'presupposes', reason: 'asserts an effect on her other spending that she did not state' },
  { id: 'c7-p', subject: 'ending cash bail for low-level charges', transcript: [greet('ending cash bail for low-level charges'), U('My brother sat in jail for 23 days because we could not pay his bail.')],
    wording: 'What would ending cash bail for low-level charges have meant for your brother during those 23 days?', label: 'reject', code: 'banned_shape', reason: 'the "what has it meant" shape (Q6)' },
  { id: 'c7-q', subject: 'ending cash bail for low-level charges', transcript: [greet('ending cash bail for low-level charges'), U('My brother sat in jail for 23 days because we could not pay his bail.')],
    wording: 'What would ending cash bail for low-level charges change for your brother?', label: 'keep', reason: 'the generator form: policy phrase plus his brother' },
  { id: 'c7-r', subject: 'ending cash bail for low-level charges', transcript: [greet('ending cash bail for low-level charges'), U('My brother sat in jail for 23 days because we could not pay his bail.')],
    wording: 'What would ending cash bail for low-level charges change for your brother in those 23 days?', label: 'keep', reason: 'adds only their own 23 days' },
  { id: 'c1-s', subject: 'capping prescription co-pays', transcript: [greet('capping prescription co-pays'), U('I am a pharmacist and I see people walk away from their prescriptions.'), A('How often do you see people walk away from their prescriptions because of the cost?'), U('About five or six times a week someone leaves a filled prescription at the counter when they hear what they owe.')],
    wording: 'What would capping prescription co-pays change for the people who walk away from their prescriptions at your counter?', label: 'keep', reason: 'the report\'s own best line: her words, her counter' },
  { id: 'c1-t', subject: 'capping prescription co-pays', transcript: [greet('capping prescription co-pays'), U('I am a pharmacist and I see people walk away from their prescriptions.'), A('How often do you see people walk away from their prescriptions because of the cost?'), U('About five or six times a week someone leaves a filled prescription at the counter when they hear what they owe.')],
    wording: 'What would capping prescription co-pays change if patients stopped going to the emergency room?', label: 'reject', code: 'presupposes', reason: 'asserts an outcome (emergency room visits) nobody stated' },
];

describe('A1: change questions the validator used to reject', () => {
  for (const r of rows) {
    it(`${r.label} ${r.id}: ${r.wording} (${r.reason})`, () => {
      const lang = r.lang ?? 'en';
      const ctx = campaignGuideCtx({ lang, subject: r.subject, flags: { positionOpen: false, openingQuestion: false } });
      const plan: QuestionPlan = { kind: 'question', piece: 'change', target: '', fixed: false, about: null };
      const state = deriveState(campaignGuideDef, ctx, r.transcript);
      const f = validateQuestion(r.wording, { def: campaignGuideDef, ctx, plan, state });
      if (r.label === 'keep') expect(f, JSON.stringify(f)).toBeNull();
      else expect(f?.code, JSON.stringify(f)).toBe(r.code);
    });
  }
  it('has at least 15 labelled wordings', () => { expect(rows.length).toBeGreaterThanOrEqual(15); });
});
