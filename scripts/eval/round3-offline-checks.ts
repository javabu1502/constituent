/** Round 3: offline checks of the code paths behind faults seen in the live run. No model calls, no network. */
import { deDash } from '../../src/lib/claude';
import { letterProblems, stripLetterProblems, stripCadence, missingSupporterFigures, supporterStanding } from '../../src/lib/letter-fidelity';
import { detectAiCadence, detectUnsourcedStats, detectUnsupportedIdentityClaims, sharesVerbatimRun } from '../../src/lib/message-quality';
import { parseTalkingPoints } from '../../src/lib/talking-points';
import { resolveCampaignStance } from '../../src/lib/campaign-stance';
import { deriveState } from '../../src/lib/guide-engine';
import { campaignGuideDef, campaignGuideCtx } from '../../src/lib/campaign-guide-state';

const pts1 = ['Nevada schools have about one counselor for every 460 students, nearly double the recommended 250.', 'Students who can see a counselor at school miss fewer days and are less likely to drop out.', 'SB 121 pays for 300 more school counselors over two years.'];
const sup1 = "I teach high school English and our counselors are stretched too thin. We have two counselors for about 1,100 students. Students could get help the same week they ask for it instead of waiting weeks. Right now they end up talking to me after class because they can't get a counselor appointment, and I'm not trained for that.";
const ctx1 = { supporter: sup1, material: ['More counselors in Nevada schools', 'Ask your state legislators to support SB 121, which funds more school counselors and school psychologists across Nevada.', pts1.join('\n')].join('\n'), billRef: 'SB 121', points: pts1, billTitle: null, noGoal: false };
const draft1 = deDash("I support SB 121. I teach high school English, and our counselors are stretched too thin — we have two counselors for about 1,100 students. Students who need help end up talking to me after class because they cannot get a counselor appointment, and I am not trained for that. Statewide, Nevada schools have about one counselor for every 460 students, nearly double the recommended 250, so what I see in my own hallways is not unusual. Students who can reach a counselor at school miss fewer days and are less likely to drop out. SB 121 would fund 300 more school counselors across Nevada over two years, which means students could get help the same week they ask for it instead of waiting weeks.");
console.log('L1 problems:', JSON.stringify(letterProblems(draft1, ctx1), null, 1));
const a = stripLetterProblems(draft1, ctx1); console.log('L1 after stripLetterProblems:', a);
console.log('L1 cadence hits:', detectAiCadence(a));
const b = stripCadence(a); console.log('L1 after stripCadence:', b);
console.log('L1 standing found:', supporterStanding(sup1.split(/(?<=[.])\s+/)));
console.log('L1 subject unsourced:', detectUnsourcedStats('Our school has 2 counselors for 1,100 students, please support SB 121', ctx1.material + ' ' + sup1));

console.log('\nL2 "$140" vs "one forty":', detectUnsourcedStats('My rent has gone up $140 a month.', 'social security dont keep up im on it. retired in twenty nineteen. rent went up one forty monthly.'));
console.log('L2 identity:', detectUnsupportedIdentityClaims('My rent went up $140 a month, and the cost-of-living increase did not come close to covering that.', 'social security dont keep up im on it. retired in twenty nineteen. rent went up one forty monthly.'));
console.log('L2 "2019" vs "twenty nineteen":', detectUnsourcedStats('I retired in 2019.', 'retired in twenty nineteen'));

console.log('\nL9 restore figures:', missingSupporterFigures('I have been a volunteer EMT out here going on nine years.', ['Well I have been a volunteer EMT out here going on 9 years, and I drive the propane truck days.']));

console.log('\nparse "S." points:', parseTalkingPoints('Veterans wait an average of 14 months.\nS. 1972 adds conditions to the list.\nH.R. 3981 is the companion.\nA. Smith said so.'));
console.log('pasted run check (13 identical words):', sharesVerbatimRun('Teachers lose class time every day asking students to put their phones away.', 'I agree. Teachers lose class time every day asking students to put their phones away, and schools report fewer fights.'));

const camp = { is_official: false, direction: 'support' };
for (const line of [
  "I'm not totally sure about this but my daughter is on her phone all day",
  "I'm not sure this is a good idea, honestly",
  "I don't know if a ban is the right move",
  "I have mixed feelings about it",
  "I'm not against phones but something has to change",
  "I don't think kids should have phones in class",
  "I wouldn't say I'm against it, I just worry about emergencies",
  "Part of me thinks it's a bad idea to take them away completely",
  "I think this bill is government overreach and I'm against it",
]) console.log(resolveCampaignStance(camp, [{ role: 'user', content: line }]).kind.padEnd(9), '|', line);

const ctx = campaignGuideCtx({ lang: 'en', subject: 'bus fare capping', flags: {} });
const first = 'I ride the 11 bus to my job at the hospital laundry five days a week and the 5 on weekends to see my mom, about 50 rides a month. At $2 a ride that is around $100 a month. The pass is $65 but I never have $65 at once at the start of the month because rent takes everything, so I end up paying about $35 more than people who can afford the pass. If the fares stopped once I hit $65 I would have that $35 for groceries. I have lived in Reno 14 years and ridden the bus the whole time. Please pass the fare cap.';
const st = deriveState(campaignGuideDef, ctx, [{ role: 'assistant', content: 'To start: when it comes to bus fare capping, how does it affect you or people you know?' }, { role: 'user', content: first }]);
console.log('\nconv 4 state:', JSON.stringify({ pieces: st.pieces, openingComplete: st.openingComplete, relation: st.relation }));
const st7 = deriveState(campaignGuideDef, campaignGuideCtx({ lang: 'en', subject: "veterans' toxic exposure benefits", flags: {} }), [{ role: 'assistant', content: 'To start: how does it affect you?' }, { role: 'user', content: 'My dad served two tours in Iraq and got sick a few years after he came home. I do his VA paperwork now.' }]);
console.log('conv 7 state:', JSON.stringify({ pieces: st7.pieces, openingComplete: st7.openingComplete, blocked: st7.blocked, answered: st7.answeredQuestions }));
const st3 = deriveState(campaignGuideDef, campaignGuideCtx({ lang: 'en', subject: 'sealing eviction records', flags: {} }), [{ role: 'assistant', content: 'To start: how does it affect you?' }, { role: 'user', content: 'I was evicted once, in 2021, and it still follows me.' }]);
console.log('conv 3 state:', JSON.stringify({ pieces: st3.pieces }));
