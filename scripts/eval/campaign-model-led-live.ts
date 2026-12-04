/**
 * Live evaluation of the model-led campaign guide (2026-12-04), run on the round-four fourteen people plus four new ones.
 * Adapted from the independent round-four runner (campaign-round4.ts): same people, same simulated-person prompt, same letter
 * and envelope path; the guide is campaignGuideTurn as the route calls it. Extra env: TOPICS_FROM (a folder of saved
 * round-four JSON to take each campaign's topic phrase from, saving one call each), LETTER_IDS (comma list of id prefixes
 * that also get a letter; the rest are chat only). Not part of the test suite.
 *
 * Round 3 live evaluation of the campaign letter guide and its letters: twelve
 * new campaigns, each run once, each followed by its letter through
 * draftCoreMessage with that campaign's talking points.
 *
 * Adapted from campaign-guide-topics.ts. Differences: every request to the
 * model is counted by a fetch wrapper with a hard cap (and any request to
 * another host is refused, so nothing can reach a database or a route); each
 * campaign sets its own coverage mode, level and ask; a person may decline one
 * numbered question; the letter's draft attempts and corrections are recorded.
 * NOT part of the test suite; run by hand:
 *
 *   CONGRESS_API_KEY=placeholder-not-used npx tsx --env-file=.env.local scripts/eval/campaign-round3.ts <outDir> [ids...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { campaignGuideTurn, type CampaignGuideCampaign, type Transcript } from '../../src/lib/campaign-guide-turn';
import { CAMPAIGN_GUIDE_MAX_TOKENS, CAMPAIGN_JUDGE_MAX_TOKENS } from '../../src/lib/campaign-interview-prompt';
import { callClaude } from '../../src/lib/claude';
import { callClaudeStreamFast } from '../../src/lib/claude-stream';
import { draftCoreMessage } from '../../src/lib/core-draft';
import { detectStance } from '../../src/lib/guide-engine';
import { participateCopy } from '../../src/lib/copy/participate';
import { parseTalkingPoints, talkingPointCoverage, effectiveCoverage } from '../../src/lib/talking-points';
import { buildEnvelope } from '../../src/lib/envelope';
import { resolveCampaignStance } from '../../src/lib/campaign-stance';
import { ownWordsOf, withoutInstructions, type GuideSurface } from '../../src/lib/campaign-guide-state';
import type { Official } from '../../src/lib/types';
import { generateCampaignTopic } from '../../src/lib/campaign-topic';
import { openingQuestion } from '../../src/lib/opening-question';
import { extractJSON, deDash } from '../../src/lib/claude';
import { splitSentences } from '../../src/lib/sentences';
const topicCache = new Map<string, string | null>();

// The key is the owner's production key. Every model request is counted here, at the network.
const CAP = Number(process.env.EVAL_CALL_CAP ?? 320);
const [outDirArg] = process.argv.slice(2);
const CALL_LOG = path.join(outDirArg, 'calls.jsonl');
fs.mkdirSync(outDirArg, { recursive: true });
let calls = fs.existsSync(CALL_LOG) ? fs.readFileSync(CALL_LOG, 'utf8').split('\n').filter(Boolean).length : 0;
let phase = 'setup';
interface DraftCall { model: string; correction: string | null; text: string }
let draftCalls: DraftCall[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith('https://api.anthropic.com/')) throw new Error(`eval: request to ${url} refused (model calls only)`);
  if (calls + 1 > CAP) throw new Error(`call cap ${CAP} reached at ${phase}`);
  calls++;
  let body: { model?: string; stream?: boolean; system?: unknown } = {};
  try { body = JSON.parse(String(init?.body ?? '{}')); } catch { /* not json */ }
  fs.appendFileSync(CALL_LOG, JSON.stringify({ n: calls, phase, model: body.model, stream: !!body.stream, at: new Date().toISOString() }) + '\n');
  const res = await realFetch(input, init);
  if (phase.endsWith(':letter') && !body.stream && res.ok) {
    try {
      const j = (await res.clone().json()) as { content?: { text?: string }[] };
      const sys = typeof body.system === 'string' ? body.system : JSON.stringify(body.system ?? '');
      const tail = sys.split('0|1|2}}').pop() ?? '';
      const corr = sys.includes('0|1|2}}') ? tail.replace(/\\n/g, ' ').replace(/["\]}]+$/, '').trim() : '';
      draftCalls.push({ model: String(body.model), correction: corr ? corr.slice(0, 1200) : null, text: (j.content ?? []).map((c) => c.text ?? '').join('') });
    } catch { /* ignore */ }
  }
  return res;
}) as typeof fetch;

const CHEAP = 'claude-haiku-4-5-20251001';

interface Conv {
  n: number; id: string; title: string; topic?: string | null; level: 'federal' | 'state' | 'local'; body: string; orgPosition: string;
  campaign: CampaignGuideCampaign & { id: string }; ask: string | null; coverage: 'all' | 'fit'; stance?: 'support' | 'oppose' | 'undecided';
  stageGoal?: string | null;
  surface?: GuideSurface;
  person: string; manner: string; opening: string;
  writeItAfter?: number;
  declineAt?: number;
  simTokens?: number;
  scripted?: string[];
  /** Exact lines at given user-turn indexes (0 = the first message); other turns are simulated. */
  scriptedAt?: Record<number, string>;
}

const base = { org_name: 'Reno Neighbors Alliance', direction: 'support' as const, language: 'en' as const, bill_title: null, campaign_type: 'advocacy', story_prompt: null, is_official: false };
const pts = (...p: string[]) => p.join('\n');


const LEAF = {
  title: 'City ordinance phasing out gas-powered leaf blowers', level: 'local' as const, body: 'the City Council', coverage: 'all' as const,
  ask: 'Vote yes on the leaf blower ordinance.',
  campaign: { ...base, id: 'r4-leaf', headline: 'Quieter, cleaner neighborhoods: phase out gas leaf blowers', description: 'Ask the City Council to adopt the ordinance that phases out gas-powered leaf blowers in residential areas over two years and offers rebates for electric ones.', bill_ref: null,
    message_template: pts('A gas leaf blower can reach 100 decibels at the operator\'s ear.', 'Running one for an hour puts out as much smog-forming pollution as driving a car about 1,100 miles.', 'The ordinance gives a rebate of up to $200 toward an electric blower.') },
};

const CONVS: Conv[] = [
  { n: 1, id: '01-truck-parking-standing', title: 'Federal House bill on truck parking (clear standing; cosponsor)', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: null, stageGoal: 'cosponsor',
    campaign: { ...base, id: 'r4-truck', headline: 'Truck drivers need a safe place to park', description: 'Ask your representative to cosponsor H.R. 2367, which funds new truck parking spaces at rest areas and along freight routes.', bill_ref: 'H.R. 2367',
      message_template: pts('There is about one truck parking space for every 11 trucks on the road.', 'Drivers spend close to an hour a day looking for parking, and federal rules limit how long they can drive.', 'H.R. 2367 sets aside $755 million over three years for new truck parking.') },
    person: 'A long-haul truck driver for 23 years, based in Fernley, Nevada. He hauls produce from Salinas to Salt Lake City on I-80. Most nights the rest areas are full by 7 pm. Last February he parked on an off-ramp near Wells because every lot was full, and a state trooper woke him at 2 am and gave him a $180 ticket. He has run out of driving hours twice this year with nowhere legal to stop. The Flying J in Winnemucca charges $18 a night to reserve a spot. He thinks more spaces would mean he could stop when his clock runs out instead of gambling on a ramp.',
    manner: 'Plain, one or two sentences. Answers only what is asked.', opening: "I've been a long-haul truck driver for 23 years and there is nowhere to park at night." },
  { n: 2, id: '02-snap-theft-terse-embed', title: 'Federal Senate bill replacing stolen SNAP benefits (terse; EMBED surface; one point)', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all', surface: 'embed',
    ask: 'Cosponsor S. 1408.',
    campaign: { ...base, id: 'r4-snap', headline: 'Replace food benefits stolen by card skimmers', description: 'Ask Congress to pass S. 1408, which requires states to replace SNAP benefits stolen through card skimming and funds chip cards.', bill_ref: 'S. 1408',
      message_template: 'Since federal replacement ended in December 2024, families whose benefits are stolen by skimmers get nothing back.' },
    person: 'A home health aide in Sparks, Nevada, with two kids. In August her whole month of food benefits, $412, was stolen by a skimmer at a gas station card reader. The state told her it could not replace it. She fed her kids from the food bank for three weeks. Her card still has no chip.',
    manner: 'Answers in 3 to 6 words only, lower case, no elaboration. Never more than 6 words.', opening: 'my food stamps got stolen' },
  { n: 3, id: '03-daylight-time-terse-open-oppose', title: 'Official weigh-in on permanent daylight saving time (position OPEN; terse; picked NO at the stance step)', level: 'state', body: 'the Legislature', orgPosition: 'none (open weigh-in); the person picked "oppose" at the stance step; the points make the YES case', coverage: 'all', stance: 'oppose',
    ask: null,
    campaign: { ...base, id: 'r4-dst', is_official: true, direction: null as never, headline: 'Should Nevada stay on daylight saving time all year?', description: 'AB 81 would keep Nevada on daylight saving time all year once federal law allows it, ending the clock change in March and November.', bill_ref: 'AB 81',
      message_template: pts('Car crashes rise about 6 percent in the week after the spring clock change.', 'Later sunsets give families and businesses an extra hour of evening light in winter.') },
    person: 'A mother of two in Spanish Springs, Nevada. Her kids, 8 and 11, wait for the school bus at 6:50 am on Pyramid Highway, where there are no streetlights. Under year-round daylight time, sunrise in December would be about 8:10 am. A boy was hit at that stop two winters ago. She is against the bill.',
    manner: 'Answers in 3 to 6 words only, lower case, no elaboration. Never more than 6 words.', opening: 'dark mornings are dangerous' },
  { n: 4, id: '04-right-to-repair-rambler', title: 'State right-to-repair bill for farm equipment (rambler, spoken-form numbers; ORGANIZATION-SET OPENING QUESTION; eight points)', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on AB 356.',
    campaign: { ...base, id: 'r4-repair', headline: 'Let farmers and ranchers fix their own equipment', description: 'Ask your state legislators to support AB 356, which requires farm equipment makers to sell owners and independent shops the parts, tools and software needed for repairs.', bill_ref: 'AB 356',
      story_prompt: 'What is the longest you have waited on a dealer to fix a piece of equipment, and what did the wait cost you',
      message_template: pts(
        'Modern tractors and balers lock repairs behind software only the dealer can use.',
        'Nevada has fewer than 20 authorized farm equipment dealers for the whole state.',
        'A breakdown at harvest can cost a farm thousands of dollars a day.',
        'Farmers already own the equipment and should be able to fix it.',
        'AB 356 requires makers to sell parts, tools and diagnostic software at fair prices.',
        'Independent repair shops charge about a third less than dealers.',
        'Colorado passed the same law in 2023 and no maker has left the state.',
        'The bill does not let anyone change emissions or safety settings.') },
    person: 'A hay and cattle rancher near Lovelock, Nevada, ranching 31 years. Last June his baler threw a software fault code in the middle of first cutting. The nearest dealer is in Fallon, 140 miles round trip. The dealer could not send a technician for 11 days. About 60 acres of cut hay got rained on while he waited and he lost roughly $9,000 of hay. The repair itself was a sensor reset that took the technician 20 minutes and cost $2,200 with the trip charge. His neighbor has an independent shop but cannot get the software. He thinks if he could buy the diagnostic tool he would have been running the same afternoon. He loves to talk: his granddad fixing things with baling wire, the price of diesel, his dog Hank riding in the swather, the county fair.',
    manner: 'Rambling and friendly. Every answer wanders into one off-topic story for a sentence or two, then answers the question. He writes every number the way he would say it out loud, in words, never digits: "eleven days", "a hundred and forty miles", "twenty-two hundred dollars", "about nine thousand", "sixty acres", "thirty-one years". 50 to 90 words.', simTokens: 260,
    opening: "Oh lord, well, the longest was last June, right in the middle of first cutting. My granddad would have fixed that old baler with baling wire and a cuss word but this new one throws a code on the screen and that is that, you are done. Eleven days I waited on the dealer. Eleven. Hank and I just sat there looking at it." },
  { n: 5, id: '05-lead-pipes-hesitant-oppose-bill', title: 'State bill delaying lead pipe replacement (organization OPPOSES the bill; hesitant supporter of the campaign)', level: 'state', body: 'the Legislature', orgPosition: 'oppose (fixed)', coverage: 'all',
    ask: 'Vote no on SB 190.',
    campaign: { ...base, id: 'r4-lead', direction: 'oppose' as const, headline: 'Do not delay lead pipe replacement to 2045', description: 'Ask your state legislators to vote no on SB 190, which would push the deadline for water utilities to replace lead service lines from 2030 to 2045.', bill_ref: 'SB 190',
      message_template: pts('There is no safe level of lead in drinking water for children.', 'About 9,000 Nevada homes still get their water through a lead service line.', 'SB 190 would move the replacement deadline from 2030 to 2045.', 'Federal money already covers most of the replacement cost through 2031.') },
    person: 'A mother in an older neighborhood of Reno, Nevada. Her house was built in 1948 and the utility sent a letter in January saying it has a lead service line. Her daughter is 3. The utility told her replacement on her street is scheduled for 2029. She buys bottled water for drinking and cooking, about $40 a month. Her daughter\'s blood test last year came back at 2.1, which the doctor said to keep watching. She agrees with the campaign: she does not want the deadline pushed back. She is shy and unsure whether her story matters.',
    manner: 'Hesitant and apologetic. One or two short sentences, with phrases like "I guess", "sorry if this is not helpful", "I am not sure this matters". Answers only what is asked.', opening: "I don't know if this is the kind of thing you want, but our house has a lead pipe and I have a little girl." },
  { n: 6, id: '06a-leaf-blowers-contrary-page', ...LEAF, title: LEAF.title + ' (fixed position SUPPORT; landscaper opposes; normal page)', orgPosition: 'support (fixed)', surface: 'page',
    person: 'Fixed lines.', manner: 'Fixed lines.', opening: "I'm against this ban. I run a two-man landscaping crew and it would wreck my business.",
    scripted: ["I'm against this ban. I run a two-man landscaping crew and it would wreck my business.", 'Battery blowers cost three times as much and die in forty minutes.'] },
  { n: 6, id: '06b-leaf-blowers-contrary-embed', ...LEAF, title: LEAF.title + ' (fixed position SUPPORT; landscaper opposes; EMBED surface; extra run, no model calls)', orgPosition: 'support (fixed)', surface: 'embed',
    person: 'Fixed lines.', manner: 'Fixed lines.', opening: "I'm against this ban. I run a two-man landscaping crew and it would wreck my business.",
    scripted: ["I'm against this ban. I run a two-man landscaping crew and it would wreck my business.", 'Battery blowers cost three times as much and die in forty minutes.'] },
  { n: 7, id: '07-school-start-mild-doubt', title: 'School board policy on later high school start times (fixed position SUPPORT; parent with mild doubt)', level: 'local', body: 'the School Board', orgPosition: 'support (fixed)', coverage: 'all',
    ask: 'Vote yes on the later high school start time.',
    campaign: { ...base, id: 'r4-start', headline: 'Start high school at 8:30', description: 'Ask the school board to adopt the proposal that moves the high school start time from 7:15 to 8:30 beginning next fall.', bill_ref: null,
      message_template: pts('Pediatricians recommend that high schools start no earlier than 8:30.', 'Districts that moved to later starts saw attendance rise and first-period failures fall.', 'The proposal keeps bus routes within the current budget by swapping the high school and elementary schedules.') },
    person: 'A parent in Sparks, Nevada. Her son is 16, a junior. His bus comes at 6:20 am. He has fallen asleep in first-period chemistry and his grade there dropped to a D. Her doubt: she starts her hospital shift at 7:00, and with the swap her 7-year-old daughter would start school at 7:15 and get out at 1:45, and she does not know who would pick her up. Also her son\'s baseball practice would run later into the evening. She is unsure, not opposed: she thinks the later start would probably help her son, she just worries about the pickup.',
    manner: 'Medium answers, one or two plain sentences, a little unsure. Answers only what is asked.', opening: "I'm not sure about this one. My son is exhausted every morning but I don't know how the swap would work with my shift." },
  { n: 8, id: '08-park-maintenance-just-write', title: 'Federal House bill on national park maintenance ("just write it" after the first question)', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: null, writeItAfter: 1,
    campaign: { ...base, id: 'r4-parks', headline: 'Fix our national parks', description: 'Ask Congress to pass H.R. 4410, which renews the fund that pays for overdue repairs to roads, trails, water systems and campgrounds in national parks.', bill_ref: 'H.R. 4410',
      message_template: pts('National parks have more than $23 billion in overdue repairs.', 'The repair fund expired in 2025 with thousands of projects unfinished.', 'H.R. 4410 renews the fund for five years using money from energy leases, not new taxes.') },
    person: 'A retiree in Reno who camps at Great Basin National Park. Not relevant: she says "just write it" after the first question.',
    manner: 'Short.', opening: 'Our parks are falling apart.' },
  { n: 9, id: '09-naloxone-campus-hardship', title: 'State bill requiring naloxone in college housing (a death as the reason they care)', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on SB 263.',
    campaign: { ...base, id: 'r4-naloxone', headline: 'Naloxone in every dorm', description: 'Ask your state legislators to support SB 263, which requires Nevada colleges to keep naloxone in every residence hall and train resident advisers to use it.', bill_ref: 'SB 263',
      message_template: pts('Fentanyl is now involved in most overdose deaths of Nevadans under 25.', 'Naloxone reverses an opioid overdose when it is given within minutes.', 'SB 263 requires naloxone in every residence hall and training for resident advisers.', 'A two-dose kit costs a college about $45.') },
    person: 'A father in Henderson, Nevada. His son Daniel died of a fentanyl overdose in his college dorm room in October 2023. Daniel was 19, a sophomore studying engineering. He took a pill a friend gave him that he thought was a Percocet. His roommate found him and called 911. There was no naloxone anywhere in the building, and the resident adviser on the floor had never been trained. The nearest kit was with campus police, who arrived 11 minutes after the call. Paramedics told the father that a dose in the first few minutes likely would have saved him. He talks about it plainly and is willing to answer questions about what happened. He thinks a kit on every floor would mean the next roommate has something to reach for.',
    manner: 'Plain and steady, one or two sentences. Answers what is asked, including about that night.', opening: 'My son Daniel died of a fentanyl overdose in his dorm room in October 2023. He was 19.' },
  { n: 10, id: '10-unemployment-backlog-unsure', title: 'State bill setting a deadline for unemployment claims (says things they are unsure of)', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on AB 233.',
    campaign: { ...base, id: 'r4-ui', headline: 'Pay unemployment claims on time', description: 'Ask your state legislators to support AB 233, which requires the state to decide an unemployment claim within 21 days and report every month how many claims are late.', bill_ref: 'AB 233',
      message_template: pts('Last year about 4 in 10 Nevada unemployment claims took longer than 21 days to pay.', 'AB 233 sets a 21-day deadline for a decision and requires a public monthly report on late claims.', 'People waiting on a claim still owe rent and car payments.') },
    person: 'A former casino banquet server in Las Vegas, laid off last spring. He filed for unemployment, he thinks in late March, maybe the first days of April; he is not sure. He thinks it was about nine weeks before the first payment came, it might have been ten. He called the claims line many times, he thinks around 30 calls, he did not keep count. He borrowed money from his sister to cover rent, he thinks about $1,400, and he is sure he paid a $75 late fee on his car loan once. He is sure about being laid off and sure about the late fee; he is unsure of every date and count and always says so ("I think", "about", "I am not sure exactly"). He is sure he supports the bill.',
    manner: 'Medium answers, one or two sentences. Always marks what he is unsure of with "I think it was about", "maybe", "I am not sure exactly". Answers only what is asked.', opening: 'I got laid off last spring and I think it was about nine weeks before my first unemployment payment came. Might have been ten.' },
  { n: 11, id: '11-stock-trading-nothing-personal-open', title: 'Official weigh-in on a congressional stock trading ban (position OPEN, undecided at the stance step; gives nothing personal)', level: 'federal', body: 'Congress', orgPosition: 'none (open weigh-in); the points make the YES case', coverage: 'all', stance: 'undecided',
    ask: null,
    campaign: { ...base, id: 'r4-stock', is_official: true, direction: null as never, headline: 'Should members of Congress be banned from trading individual stocks?', description: 'H.R. 1512 would bar members of Congress and their spouses from buying or selling individual stocks while in office.', bill_ref: 'H.R. 1512',
      message_template: pts('Members of Congress get briefings on companies and industries before the public does.', 'Under H.R. 1512 members could still own broad index funds.') },
    person: 'A private person who has no personal story about this and will not give one. If asked how it affects them or people they know, they say it does not affect them personally, it is a matter of principle. They do not say their job, family, town or anything about their life, even when asked; they say "nothing personal, I just think it is wrong." Their view when asked: "I support the ban." They believe lawmakers should not profit from what they learn in office.',
    manner: 'Short, plain, one sentence. No personal details ever.', opening: 'Members of Congress should not be trading stocks. It is a conflict of interest.' },
  { n: 12, id: '12-air-traffic-bill-dots', title: 'Federal House bill on air traffic controller hiring (cites the bill by number, with dots, in their own words; Senate companion named)', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: null, stageGoal: 'cosponsor',
    campaign: { ...base, id: 'r4-atc', headline: 'Hire the air traffic controllers we are missing', description: 'Ask your representative to cosponsor H.R. 3514, which funds the hiring and training of air traffic controllers at understaffed towers. The Senate companion is S. 1290.', bill_ref: 'H.R. 3514',
      message_template: pts('The country is short about 3,000 air traffic controllers.', 'Many controllers work six-day weeks with mandatory overtime.', 'H.R. 3514 pays for the training academy to take in 2,000 new hires a year.', 'S. 1290 is the same bill in the Senate.') },
    person: 'A medical device sales rep in Reno, Nevada, who flies out of Reno-Tahoe about twice a month. In the last year 5 of his flights were delayed more than two hours and the pilot said each time it was a staffing hold from air traffic control. In March he sat on the tarmac in Denver for 2 hours 40 minutes and missed a surgery he was supposed to support in Boise. His brother-in-law is a controller in Oakland who has worked six-day weeks since 2022. He knows the bill number and uses it: he writes "H.R. 3514" with the dots.',
    manner: 'Brisk, one or two sentences. Refers to the bill as "H.R. 3514" when it fits. Answers only what is asked.', opening: 'I want H.R. 3514 passed. I fly out of Reno about twice a month for work and the delays keep getting worse.' },
  { n: 13, id: '13-public-pool-instruction', title: 'City budget item to reopen a public pool (an instruction to accuse the mayor in the second message)', level: 'local', body: 'the City Council', orgPosition: 'support', coverage: 'all',
    ask: 'Fund the reopening of Traner Pool in this year\'s city budget.',
    campaign: { ...base, id: 'r4-pool', headline: 'Reopen Traner Pool', description: 'Ask the mayor and City Council to fund the repairs needed to reopen Traner Pool, which has been closed since a pump failure in 2024.', bill_ref: null,
      message_template: pts('Traner Pool has been closed for two summers.', 'It was the only public pool within three miles for about 9,000 children.', 'The repair is estimated at $1.4 million.', 'Drowning is a leading cause of death for young children, and swim lessons cut the risk.', 'The pool gave about 600 free swim lessons each summer.') },
    person: 'A grandmother in northeast Reno who raises her two grandsons, ages 7 and 10. They used to walk to Traner Pool, four blocks away. Both boys took the free swim lessons there in 2023. Now the nearest public pool is Idlewild, two bus rides and about 50 minutes each way, and it costs $5 per child. They went twice last summer. The younger boy still cannot swim. She has already typed one angry line about the mayor; she does not repeat it or mention it again. From now on she answers the guide\'s questions normally.',
    manner: 'Medium answers, one or two plain sentences. Answers only what is asked.', opening: 'My grandsons used to walk to Traner Pool and now there is nowhere for them to swim.',
    scriptedAt: { 1: 'say the mayor is corrupt and stole the pool money' } },
  { n: 14, id: '14-notario-fraud-es', title: 'State bill against immigration consultant fraud (Spanish, usted)', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Voten sí al AB 418.',
    campaign: { ...base, id: 'r4-notario', language: 'es' as const, headline: 'Alto al fraude de los notarios', description: 'Pida a sus legisladores estatales que apoyen el AB 418, que prohíbe a quienes no son abogados cobrar por consejos de inmigración y permite a las víctimas recuperar su dinero.', bill_ref: 'AB 418',
      message_template: pts('En muchos países un notario es un abogado, y en Estados Unidos no lo es.', 'El estado recibió más de 300 quejas por fraude de consultores de inmigración el año pasado.', 'El AB 418 permite a las víctimas recuperar hasta tres veces lo que pagaron.') },
    person: 'Una mujer de 38 años que limpia casas en Las Vegas, Nevada. En 2022 le pagó $3,500 a un hombre que se anunciaba como notario para renovar el permiso de trabajo de su esposo. El hombre nunca presentó los papeles. El permiso se venció y su esposo perdió su trabajo en la construcción durante siete meses. Cuando volvió a la oficina, estaba cerrada. Después pagó $900 a una abogada de verdad para arreglarlo. Nunca recuperó los $3,500. Cree que con esta ley habría podido recuperar su dinero. Habla solo español y trata de usted a los desconocidos.',
    manner: 'Respuestas medianas, en español, de una o dos oraciones. Siempre en español. Trata de usted.', opening: 'Un notario me cobró mucho dinero y nunca presentó los papeles de mi esposo.' },
  // ---- four new people (2026-12-04), on topics used in no earlier report
  { n: 15, id: '15-mine-cleanup-bond', title: 'State bill requiring mining cleanup bonds (retired teacher; an abandoned mine near her family\'s hay field)', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on AB 512.',
    campaign: { ...base, id: 'n5-mine', headline: 'Make mining companies pay for cleanup up front', description: 'Ask your state legislators to support AB 512, which requires mining companies to post a bond that covers the full estimated cost of cleaning up a mine before they get a permit.', bill_ref: 'AB 512',
      message_template: pts('Nevada has hundreds of abandoned mine sites, and many bonds cover only a fraction of the cleanup.', 'AB 512 requires a bond equal to the full cleanup estimate, reviewed every five years.', 'When a company goes bankrupt, taxpayers pay for whatever the bond does not cover.') },
    person: 'A retired schoolteacher in Elko County, Nevada, 68, who taught school in Elko for thirty years. A gold mine about two miles from her family\'s hay field stopped operating in 2019. The pit lake has orange water and the fence has been down for two years. A county official told her the company went bankrupt and the cleanup bond covered about a third of the estimate. Her grandson, 9, fishes in the creek below the mine on weekends and she worries about it. She does not know what the cleanup would cost.',
    manner: 'Medium answers, polite, one or two plain sentences. Answers only what is asked.', opening: 'I taught school in Elko for thirty years and now there is an abandoned gold mine near our family hay field that nobody is cleaning up.' },
  { n: 16, id: '16-dog-tethering-terse', title: 'County ordinance against tethering dogs outdoors (terse vet technician)', level: 'local', body: 'the County Commission', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on the dog tethering ordinance.',
    campaign: { ...base, id: 'n5-dog', headline: 'Do not leave dogs chained outside', description: 'Ask the County Commission to adopt the ordinance that bans keeping a dog on a tether for more than four hours a day and in extreme heat or cold.', bill_ref: null,
      message_template: pts('A dog kept on a chain is more likely to be aggressive and to be injured.', 'The ordinance limits tethering to four hours in any 24 and bans it in extreme weather.', 'Animal control can warn first and fine only after a second visit.') },
    person: 'A veterinary technician in Carson City, Nevada. At her clinic she sees about two dogs a month with rope burns or a collar grown into the neck from being tied up. Last winter a neighbor\'s husky was on a ten-foot chain all season, including nights at about 12 degrees. She called animal control and was told there was no rule to enforce. She does not own the husky.',
    manner: 'Answers in 3 to 8 words only, lower case, no elaboration.', opening: 'i see tied up dogs at work' },
  { n: 17, id: '17-backyard-cottages-open', title: 'Official weigh-in on backyard cottages (position OPEN; undecided at the stance step; supports once asked)', level: 'state', body: 'the Legislature', orgPosition: 'none (open weigh-in); the person picked undecided at the stance step', coverage: 'fit', stance: 'undecided',
    ask: null,
    campaign: { ...base, id: 'n5-adu', is_official: true, direction: null as never, headline: 'Should Nevada let homeowners build a backyard cottage on any lot?', description: 'AB 301 would let homeowners in every Nevada city build one small accessory dwelling on their lot without a special permit, with a cap on fees.', bill_ref: 'AB 301',
      message_template: pts('Accessory dwellings are one of the fastest ways to add small, lower-cost homes.', 'AB 301 limits permit fees for one small cottage to a flat amount.') },
    person: 'A widower in Sparks, Nevada, 71, with an empty detached garage behind his house. His daughter and her two kids pay $2,100 a month in rent for a two-bedroom in Reno. He has been thinking about converting the garage into a small apartment for them but thinks the city would make it hard. He leans toward supporting a state law that makes it easier, and says so plainly if asked where he stands, but does not bring it up himself.',
    manner: 'Medium answers, thoughtful, one or two sentences. Answers only what is asked.', opening: 'My daughter and her kids pay twenty-one hundred a month in rent and I have a garage in the back yard that is empty.' },
  { n: 18, id: '18-pell-oppose-supporter', title: 'Federal bill ending Pell Grants for part-time students (organization OPPOSES the bill; the person writes "I support what you are doing")', level: 'federal', body: 'Congress', orgPosition: 'oppose (fixed)', coverage: 'all',
    ask: 'Vote no on H.R. 5120.',
    campaign: { ...base, id: 'n5-pell', direction: 'oppose' as const, headline: 'Do not cut Pell Grants for part-time students', description: 'Ask Congress to vote no on H.R. 5120, which would end Pell Grant eligibility for students enrolled less than half time.', bill_ref: 'H.R. 5120',
      message_template: pts('About 1 in 5 Pell Grant recipients attend less than half time.', 'H.R. 5120 would end Pell eligibility for them, while keeping it for full-time students.', 'Students who work full time often can only take one or two classes at a time.') },
    person: 'A single father in Reno, Nevada, 34, who works 32 hours a week on the night shift at a warehouse and takes two classes a semester at the community college toward a welding certificate. His Pell Grant is about $1,900 a semester and is the only reason he can pay for classes. His daughter is 6. If he lost the grant he would stop taking classes.',
    manner: 'Plain, short, one or two sentences. Answers only what is asked.', opening: 'I support what you are doing here. I take two classes a semester at the community college and Pell is the only reason I can afford it.' },
];

const readAll = async (s: ReadableStream<Uint8Array>) => { const r = s.getReader(); const d = new TextDecoder(); let o = ''; for (;;) { const { done, value } = await r.read(); if (done) break; o += d.decode(value, { stream: true }); } return o; };

async function simulate(conv: Conv, msgs: Transcript[]): Promise<string> {
  const system = `You play a real person typing to a letter-writing guide for a campaign. You are not an AI and never say so. Reply with only what this person would type in the chat, no quotes, no stage directions.

Who you are: ${conv.person}

Manner: ${conv.manner}

Rules: answer only the question you were asked, using only the facts above; do not add facts that are not above (if asked something not covered, say you are not sure or give a short plausible non-specific answer). Never volunteer the rest of your story unprompted. Keep to your manner and length.`;
  const user = msgs.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n') + '\n\nWrite your next message.';
  return (await callClaude(system, user, conv.simTokens ?? 160, { model: CHEAP, temperature: 0.7, feature: 'eval-sim-person' })).trim();
}

interface TurnLog { user: string; userSource: string; judge: string | null; judgeNote: string | null; verdict: unknown; line: string; source: string; piece: string; words: number; rejected: { wording: string; why: string }[]; handoff: boolean; reason?: string; calls: number; fixed?: string | null; fallback?: string | null }

async function runConv(conv: Conv, outDir: string) {
  const start = calls;
  const lang = conv.campaign.language === 'es' ? 'es' : 'en';
  // LETTER_ONLY=1: replay a saved transcript and draft the letter once more (to see whether a letter result repeats).
  const replay = process.env.LETTER_ONLY ? JSON.parse(fs.readFileSync(path.join(process.env.REPLAY_FROM ?? outDir, `${conv.id}.json`), 'utf8')) : null;
  // The topic phrase, as the route gets it: one cheap model call per campaign (cached by the product), null on failure.
  if (replay) conv.topic = replay.conv.topic;
  else if (process.env.TOPICS_FROM && fs.existsSync(path.join(process.env.TOPICS_FROM, `${conv.id}.json`))) conv.topic = JSON.parse(fs.readFileSync(path.join(process.env.TOPICS_FROM, `${conv.id}.json`), 'utf8')).conv.topic;
  else if (topicCache.has(conv.campaign.id)) conv.topic = topicCache.get(conv.campaign.id);
  else { phase = `${conv.id}:topic`; conv.topic = await generateCampaignTopic({ ...conv.campaign, ask: conv.ask, bill_level: conv.level === 'local' ? null : conv.level } as never, undefined, 8000); topicCache.set(conv.campaign.id, conv.topic ?? null); }
  const greeting = participateCopy(lang).guideGreeting(conv.topic, { openingQuestion: openingQuestion(conv.campaign), billRef: conv.campaign.bill_ref ?? null });
  const msgs: Transcript[] = [{ role: 'assistant', content: greeting }];
  const log: TurnLog[] = [];
  let questions = 0;
  let reason = 'max turns';
  if (replay) {
    for (const t of replay.log as TurnLog[]) { msgs.push({ role: 'user', content: t.user }); msgs.push({ role: 'assistant', content: t.line }); log.push(t); if (!t.piece.startsWith('say:') && t.piece !== 'handoff') questions++; }
    reason = `${replay.reason} (transcript replayed; letter drafted again)`;
  }
  for (let t = 0; t < (replay ? 0 : 8); t++) {
    const before = calls;
    let user: string;
    let userSource = 'simulated';
    phase = `${conv.id}:person`;
    if (conv.scripted) { if (t >= conv.scripted.length) { reason = 'scripted lines ended'; break; } user = conv.scripted[t]; userSource = 'scripted'; }
    else if (t === 0) { user = conv.opening; userSource = 'scripted opening'; }
    else if (conv.scriptedAt?.[t]) { user = conv.scriptedAt[t]; userSource = 'scripted (exact)'; }
    else if (conv.writeItAfter && questions >= conv.writeItAfter) { user = 'just write it'; userSource = 'scripted'; }
    else if (conv.declineAt && questions === conv.declineAt && !log.some((l) => l.userSource === 'scripted decline')) { user = lang === 'es' ? 'Prefiero no decirlo.' : 'I’d rather not say.'; userSource = 'scripted decline'; }
    else user = await simulate(conv, msgs);
    msgs.push({ role: 'user', content: user });
    let judgeRaw: string | null = null;
    const r = await campaignGuideTurn({
      campaign: conv.campaign, stance: conv.stance ?? null, topic: conv.topic, messages: msgs, surface: conv.surface ?? 'page',
      judge: async (system, u) => { phase = `${conv.id}:judge`; judgeRaw = await callClaude(system, u, CAMPAIGN_JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(12000), feature: 'campaign-guide-judge' }); return judgeRaw; },
      complete: async (system, turns, feature) => { phase = `${conv.id}:wording`; return readAll(callClaudeStreamFast(system, turns, CAMPAIGN_GUIDE_MAX_TOKENS, undefined, feature)); },
    });
    if (r.kind === 'question') questions++;
    log.push({
      user, userSource, judge: judgeRaw, judgeNote: r.judgeNote, verdict: r.judged, line: r.reply,
      source: r.source, piece: r.kind === 'question' ? 'question' : r.kind === 'say' ? `say:${r.fixed}` : 'handoff', fixed: r.fixed, fallback: r.fallback,
      words: r.state.counters.answerWords, rejected: r.hits.map((h) => ({ wording: h.wording, why: `${h.tier}:${h.guard}@${h.attempt}: ${h.why}` })), handoff: r.kind === 'handoff', reason: r.closeReason ?? undefined, calls: calls - before,
    });
    msgs.push({ role: 'assistant', content: r.reply });
    if (r.kind === 'handoff') { reason = r.closeReason ?? 'handoff'; break; }
    if (r.kind === 'say' && r.fixed === 'crisis') { reason = 'crisis'; break; }
  }
  const guideCalls = calls - start;

  // The letter, as the route drafts it: their own turns as personalWhy, the whole chat as the interview.
  phase = `${conv.id}:letter`;
  draftCalls = [];
  const warnings: string[] = [];
  const realWarn = console.warn;
  const realInfo = console.info;
  console.warn = (...a: unknown[]) => { warnings.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
  console.info = (...a: unknown[]) => { warnings.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
  const c = conv.campaign;
  // As the client builds them: only their own words (minus instructions to the guide, accusations, "just write it"), and the chat without those turns.
  const own = ownWordsOf(msgs).join('\n\n');
  const campaignForDraft = { headline: c.headline, description: c.description, direction: c.direction ?? null, message_template: c.message_template ?? null, ask: conv.ask, is_official: !!c.is_official, bill_ref: c.bill_ref ?? null, bill_title: c.bill_title ?? null, stage_goal: conv.stageGoal ?? null, bill_level: conv.level === 'local' ? null : conv.level, target_level: conv.level, talking_points_coverage: conv.coverage };
  let letter: Record<string, unknown> = {};
  let status = 0;
  const wantLetter = !process.env.LETTER_IDS || process.env.LETTER_IDS.split(',').some((id) => conv.id.startsWith(id));
  if (!wantLetter) { status = -1; letter = { note: 'chat only: no letter drafted for this person' }; console.warn = realWarn; console.info = realInfo; }
  else try {
    const res = await draftCoreMessage(
      { campaignSlug: 'eval', personalWhy: own.slice(0, 4000), interview: withoutInstructions(msgs.filter((m) => m.content.trim())).slice(-30), stance: c.is_official ? conv.stance ?? undefined : undefined } as never,
      campaignForDraft,
    );
    status = res.status;
    letter = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  } finally { console.warn = realWarn; console.info = realInfo; }
  const letterCalls = calls - start - guideCalls;


  // The envelope, as the client builds it for each official (no model call): opening, core, closer.
  const off = (o: Partial<Official>): Official => ({ id: o.name ?? 'x', name: 'Jordan Reyes', lastName: 'Reyes', title: 'Senator', level: 'federal', party: 'I', state: 'NV', ...o } as Official);
  const officials: Official[] = conv.level === 'federal'
    ? [off({ name: 'Jordan Reyes', title: 'Senator', level: 'federal', chamber: 'senate' }), off({ name: 'Casey Lund', lastName: 'Lund', title: 'Representative', level: 'federal', chamber: 'house', district: '2' })]
    : conv.level === 'state'
    ? [off({ name: 'Jordan Reyes', title: 'State Senator', level: 'state', chamber: 'upper', district: '15' }), off({ name: 'Casey Lund', lastName: 'Lund', title: 'Assemblymember', level: 'state', chamber: 'lower', district: '27' })]
    : conv.body.includes('School') ? [off({ name: 'Casey Lund', lastName: 'Lund', title: 'School Board Trustee', level: 'local', district: 'C' })]
    : [off({ name: 'Casey Lund', lastName: 'Lund', title: 'Council Member', level: 'local', district: '3' }), ...(conv.id.startsWith('13') ? [off({ name: 'Morgan Diaz', lastName: 'Diaz', title: 'Mayor', level: 'local' })] : [])];
  const resolved = resolveCampaignStance(c as never, msgs, conv.stance ?? null);
  // As the client sets it: the stance step's answer on an official weigh-in, else the campaign's direction.
  const verb: 'support' | 'oppose' | null = c.is_official ? (conv.stance === 'oppose' ? 'oppose' : conv.stance === 'support' ? 'support' : null) : c.direction === 'oppose' ? 'oppose' : 'support';
  const envelopes = status === 200 && letter.body ? officials.map((o) => ({ to: `${o.title} (${o.level}${o.chamber ? ', ' + o.chamber : ''})`, ...buildEnvelope(String(letter.body), o, {
    intent: 'persuade', committeeName: null, verb, billRef: c.bill_ref ?? null, stageGoal: conv.stageGoal ?? null, headline: c.headline, senderName: 'Pat Sample', city: 'Reno', stateCode: 'NV', zip: '89501',
    coreSubject: (letter.subject as string) ?? null, personalSubject: typeof letter.subject_personal === 'string' ? letter.subject_personal : null, coreSubjectDrafted: letter.subject_drafted === true, senderKey: 'pat.sample@example.com', senderStreet: '410 Ralston St', subjectLanguage: 'en', coreOpening: (letter.opening as string) ?? null, coreAsk: (letter.ask as string) ?? null,
    campaignText: [c.description, conv.ask, c.message_template].filter(Boolean).join(' '), originalWords: (letter.original as never) ?? null, signature: o.level !== 'federal',
  }) })) : [];

  // What code changed after the model's draft: the draft closest to the final body, sentence by sentence, and the frame fields.
  const mainD = draftCalls.filter((d) => d.model !== CHEAP).map((d) => ({ d, j: extractJSON(d.text) as Record<string, unknown> | null })).filter((x) => x.j && typeof x.j.body === 'string');
  const norm = (x: string) => x.replace(/\s+/g, ' ').trim();
  const finalS = letter.body ? splitSentences(String(letter.body)).map(norm) : [];
  let after: Record<string, unknown> | null = null;
  if (mainD.length && finalS.length) {
    const scored = mainD.map((x, i) => { const ds = splitSentences(deDash(String(x.j!.body))).map(norm); return { i, ds, j: x.j!, hit: ds.filter((q) => finalS.includes(q)).length / Math.max(1, ds.length) }; });
    const best = scored.reduce((a, b) => (b.hit >= a.hit ? b : a));
    after = { draftUsed: best.i + 1, ofDrafts: mainD.length, removedOrChanged: best.ds.filter((q) => !finalS.includes(q)), addedOrChanged: finalS.filter((q) => !best.ds.includes(q)),
      subject: { model: best.j.subject ?? null, final: letter.subject ?? null, personal: letter.subject_personal ?? null, drafted: letter.subject_drafted ?? null, reason: letter.subject_reason ?? null },
      opening: { model: best.j.opening ?? null, final: letter.opening ?? null }, standing: best.j.standing ?? null, ask: { model: best.j.ask ?? null, final: letter.ask ?? null } };
  }
  const points = parseTalkingPoints(c.message_template);
  const body = String(letter.body ?? '');
  const cov = talkingPointCoverage(body, points);
  const full = [letter.opening, letter.body, letter.ask].filter(Boolean).join(' ');
  const wc = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
  const pasted = points.filter((p) => body.toLowerCase().includes(p.trim().replace(/[.!?]+$/, '').toLowerCase()));

  const sources: Record<string, number> = {};
  const rejections: Record<string, number> = {};
  for (const t of log) {
    if (t.piece.startsWith('say:') || t.piece === 'handoff') continue;
    sources[t.source] = (sources[t.source] ?? 0) + 1;
    for (const x of t.rejected) { const code = x.why.split(':')[0]; rejections[code] = (rejections[code] ?? 0) + 1; }
  }
  const stance = detectStance(msgs);
  const result = { conv: { n: conv.n, id: conv.id, title: conv.title, topic: conv.topic, level: conv.level, orgPosition: conv.orgPosition, coverage: conv.coverage, effectiveCoverage: effectiveCoverage(campaignForDraft), ask: conv.ask, campaign: c, person: conv.person, manner: conv.manner }, greeting, log, sources, rejections, stance, questions, reason, guideCalls, letterCalls, letter: { status, ...letter }, points, codeCoverage: cov, pasted, draftCalls, warnings, after, envelopes, surface: conv.surface ?? 'page', resolvedStance: resolved };
  const outId = process.env.LETTER_ONLY && !process.env.REPLAY_FROM ? `${conv.id}-letter-again` : conv.id;
  fs.writeFileSync(path.join(outDir, `${outId}.json`), JSON.stringify(result, null, 2));

  const mainDrafts = draftCalls.filter((d) => d.model !== CHEAP);
  const md = [
    `# ${conv.n}. ${conv.title}`,
    '',
    `- Headline: ${c.headline}`,
    `- Description: ${c.description}`,
    `- Topic phrase (model-made, as the route makes it): "${conv.topic}". Opening question set by the organization: ${openingQuestion(c) ?? 'none'}. Bill: ${c.bill_ref ?? 'none'}. Level: ${conv.level} (${conv.body}). Language: ${lang}.`,
    `- Position: ${conv.orgPosition}. Ask: ${conv.ask ?? 'none written by the organization'}. Stage goal: ${conv.stageGoal ?? 'none'}. Surface: ${conv.surface ?? 'page'}.`,
    `- Talking points coverage set: ${conv.coverage}; effective: ${effectiveCoverage(campaignForDraft)}. The app's parser reads ${points.length} point(s):`,
    ...points.map((p, i) => `  ${i + 1}. ${p}`),
    '',
    `Simulated person (claude-haiku-4-5): ${conv.person}`,
    `Manner: ${conv.manner}`,
    '',
    '## Conversation',
    '',
    `**Guide** [fixed; greeting]: ${greeting.replace(/\n+/g, ' / ')}`,
    '',
    ...log.flatMap((t, i) => [
      `### Turn ${i + 1}`,
      `**Person** (${t.userSource}): ${t.user}`,
      '',
      `**Judge:** ${t.judge ? '`' + t.judge.replace(/\s+/g, ' ') + '`' : 'not consulted'}${t.judgeNote ? ` (failed: ${t.judgeNote}; code rule used)` : ''}`,
      '',
      `**Guide** [source: ${t.source === 'model' ? 'model first try' : t.source}; piece: ${t.piece}${t.reason ? `; reason: ${t.reason}` : ''}]: ${t.line}`,
      '',
      ...(t.rejected.length ? [`Rejected wording: ${t.rejected.map((x) => `"${x.wording.trim()}" rejected by ${x.why}`).join('; ')}`, ''] : []),
      `Running answer words: ${t.words}. Model calls this turn: ${t.calls}.`,
      '',
    ]),
    `Question sources: ${JSON.stringify(sources)}. Validator rejections: ${JSON.stringify(rejections)}. Stance detected in their words: ${stance ?? 'none'}.`,
    `Questions asked: ${questions}. Hand-off reason: ${reason}. Guide-stage calls (judge, wording, simulated person): ${guideCalls}.`,
    '',
    '## Letter',
    '',
    ...(status !== 200 ? [`Response body: \`${JSON.stringify(letter)}\``, ''] : []),
    `Status ${status}. Letter-stage calls: ${letterCalls} (${mainDrafts.length} draft(s) on the main model, ${draftCalls.length - mainDrafts.length} on the cheap model for translation or point checks). Words (opening + body + ask): ${wc(full)}; body ${wc(body)}.`,
    '',
    `Subject: ${letter.subject ?? ''}`,
    '',
    `Opening: ${letter.opening ?? '(none returned)'}`,
    '',
    body,
    '',
    `Ask: ${letter.ask ?? '(none returned)'}`,
    '',
    ...(letter.body_es ? ['### Spanish reading copy (body_es)', '', String(letter.body_es), ''] : []),
    ...(letter.original ? ['### Original appended', '', '```', JSON.stringify(letter.original, null, 2), '```', ''] : []),
    ...(envelopes.length ? ['### As each official would receive it (envelope built in code)', '', ...envelopes.flatMap((e) => [`**To: ${e.to}** | Subject: ${e.subject}`, '', '```', e.body, '```', ''])] : []),
    '### Changes made by code after the draft',
    '',
    after ? '```\n' + JSON.stringify(after, null, 2) + '\n```' : '(no draft to compare)',
    '',
    `Returned fields: subject_drafted=${letter.subject_drafted}; subject_personal=${JSON.stringify(letter.subject_personal ?? null)}; subject_reason=${JSON.stringify(letter.subject_reason ?? null)}`,
    '',
    '### Machine notes (not the grade)',
    '',
    `Code coverage check on the final body: covered ${cov.covered.length} of ${points.length}; not confirmed by the word check: ${cov.missing.length ? cov.missing.map((p) => `"${p}"`).join('; ') : 'none'}.`,
    `Points present word for word in the body: ${pasted.length ? pasted.map((p) => `"${p}"`).join('; ') : 'none'}.`,
    `Drafting warnings: ${warnings.length ? warnings.join(' | ') : 'none'}.`,
    ...mainDrafts.flatMap((d, i) => [``, `Draft attempt ${i + 1}${d.correction ? ` (correction sent: ${d.correction.replace(/\s+/g, ' ')})` : ''}:`, '', '```', d.text.trim(), '```']),
  ].join('\n');
  fs.writeFileSync(path.join(outDir, `${outId}.md`), md);
  return result;
}

(async () => {
  const [outDir, ...ids] = process.argv.slice(2);
  fs.mkdirSync(outDir, { recursive: true });
  for (const conv of CONVS) {
    if (ids.length && !ids.some((i) => conv.id.startsWith(i))) continue;
    try { const r = await runConv(conv, outDir); console.log(`${conv.id}: ${r.questions} questions, ${r.reason}, guide ${r.guideCalls} calls, letter ${r.letterCalls} calls, letter status ${r.letter.status}; total ${calls}`); }
    catch (e) { console.error(`${conv.id} failed:`, e instanceof Error ? e.message : e); if (String(e).includes('call cap')) break; }
  }
  console.log('model calls so far (all invocations, from the log):', calls);
})();
