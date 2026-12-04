/**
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
import { CAMPAIGN_GUIDE_MAX_TOKENS } from '../../src/lib/campaign-interview-prompt';
import { callClaude } from '../../src/lib/claude';
import { callClaudeStreamFast } from '../../src/lib/claude-stream';
import { draftCoreMessage } from '../../src/lib/core-draft';
import { detectStance, JUDGE_MAX_TOKENS } from '../../src/lib/guide-engine';
import { participateCopy } from '../../src/lib/copy/participate';
import { parseTalkingPoints, talkingPointCoverage, effectiveCoverage } from '../../src/lib/talking-points';
import { buildEnvelope } from '../../src/lib/envelope';
import { resolveCampaignStance } from '../../src/lib/campaign-stance';
import type { GuideSurface } from '../../src/lib/campaign-guide-state';
import type { Official } from '../../src/lib/types';

// The key is the owner's production key. Every model request is counted here, at the network.
const CAP = Number(process.env.EVAL_CALL_CAP ?? 300);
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
  n: number; id: string; title: string; topic: string; level: 'federal' | 'state' | 'local'; body: string; orgPosition: string;
  campaign: CampaignGuideCampaign; ask: string | null; coverage: 'all' | 'fit'; stance?: 'support' | 'oppose' | 'undecided';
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

const base = { direction: 'support' as const, language: 'en' as const, bill_title: null, campaign_type: 'advocacy', story_prompt: null, is_official: false };
const pts = (...p: string[]) => p.join('\n');

const CONVS: Conv[] = [
  { n: 1, id: '01-adult-dental', title: 'State bill on adult dental coverage in Medicaid (hygienist, two numbers)', topic: 'dental coverage for adults on Medicaid', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on SB 233.',
    campaign: { ...base, headline: 'Cover dental care for adults on Medicaid', description: 'Ask your state legislators to support SB 233, which adds exams, cleanings, fillings and dentures to Medicaid coverage for adults.', bill_ref: 'SB 233',
      message_template: pts('Nevada Medicaid pays for emergency extractions for most adults but not for cleanings, fillings or dentures.', 'Nevada hospitals saw more than 20,000 emergency room visits for dental pain last year, and an emergency room cannot fix a tooth.', 'SB 233 adds exams, cleanings, fillings and dentures for adults on Medicaid.') },
    person: 'A dental hygienist at a community health clinic in Sparks, Nevada. She has worked as a hygienist for 16 years. Last month the clinic pulled teeth from 11 adult Medicaid patients, and she believes most of those teeth could have been saved with a filling a year or two earlier. Adults on Medicaid come in only when the pain is bad, because nothing else is covered. She sees people who cover their mouths when they talk and people who say they cannot get hired at a front desk. She cleans children\'s teeth on Medicaid all day and then cannot do the same for their parents. These are the only two numbers she knows: 16 years, 11 patients last month.',
    manner: 'Medium answers, one or two plain sentences. Answers only what is asked. Uses only the two numbers on the sheet.', opening: 'I am a dental hygienist and I see what happens when adults cannot get basic dental care.' },
  { n: 2, id: '02-childcare-tax-credit', title: 'Federal bill on the child care tax credit (single father, 4 to 7 words)', topic: 'the child care tax credit', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: 'Cosponsor H.R. 3310.',
    campaign: { ...base, headline: 'A child care tax credit that matches what care costs', description: 'Ask Congress to pass H.R. 3310, which raises the Child and Dependent Care Tax Credit and makes it refundable so working parents get back more of what they pay for care.', bill_ref: 'H.R. 3310',
      message_template: 'The credit today is worth at most $600 for one child, while a year of child care costs most families more than $10,000.' },
    person: 'A single father in North Las Vegas, Nevada. He has two kids, ages 4 and 7. He drives a forklift at a warehouse. He pays $1,340 a month for daycare and after-school care. He got $600 back on his taxes for it last year. He works Saturday overtime to cover the care bill. His mother used to watch the kids until she moved to Arizona.',
    manner: 'Answers in 4 to 7 words only, lower case, no elaboration. Never more than 7 words. One fact per answer.', opening: 'daycare eats my whole paycheck' },
  { n: 3, id: '03-sidewalk-repair', title: 'City ordinance on sidewalk repair funding (wheelchair user, one long message)', topic: 'sidewalk repair funding', level: 'local', body: 'the City Council', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on the sidewalk repair ordinance.',
    campaign: { ...base, headline: 'Fix the sidewalks: fund repairs citywide', description: 'Ask the City Council to adopt the sidewalk repair ordinance, which has the city pay for sidewalk repairs instead of billing the adjacent property owner and sets a yearly repair budget.', bill_ref: null,
      message_template: pts('Today the city bills the property owner next to a broken sidewalk, so most repairs never happen.', 'The city has a backlog of more than 4,000 reported sidewalk defects.', 'The ordinance sets aside $3 million a year for repairs and fixes the worst blocks first.', 'Broken sidewalks and missing curb ramps keep people who use wheelchairs, walkers and strollers off the sidewalk and in the street.') },
    person: 'A wheelchair user in Reno. Everything he knows is in his first message. If asked anything more he answers in one short sentence from that message, or says that is all there is.',
    manner: 'Plain. After the first message, one short sentence.',
    opening: 'I have used a power wheelchair since a spinal cord injury in 2014 and I live on Wells Avenue. The sidewalk between my apartment and the bus stop on Wells is three blocks and there are two places where tree roots have lifted the slabs about four inches, so I have to go down a driveway and ride in the bike lane for most of a block with cars passing. One corner at Wells and Cheney has no curb ramp at all. I reported both spots to the city in the spring of last year and got a letter back saying the property owner had been notified, and nothing has been fixed. Last winter my front caster caught the edge of a slab and the chair tipped and I waited about twenty minutes for someone to help me up. I am 46 and I work part time at the university library, and the bus is how I get there. Please pass the sidewalk ordinance.' },
  { n: 4, id: '04-cc-tuition-hesitant', title: 'State bill on community college tuition (fixed position SUPPORT; hesitant returning student)', topic: 'community college tuition', level: 'state', body: 'the Legislature', orgPosition: 'support (fixed)', coverage: 'all',
    ask: 'Vote yes on AB 262.',
    campaign: { ...base, headline: 'Two years of community college without tuition: support AB 262', description: 'Ask your state legislators to support AB 262, which covers tuition and mandatory fees at Nevada community colleges for residents who have not yet earned a degree.', bill_ref: 'AB 262',
      message_template: pts('About 4 in 10 Nevada community college students who leave without finishing say cost was the main reason.', 'AB 262 covers tuition and mandatory fees after federal grants are applied, for up to two years.', 'Adults who finish an associate degree in Nevada earn about $9,000 more a year than those with a high school diploma alone.') },
    person: 'A returning student, 38, at Truckee Meadows Community College in Reno, studying to become a radiology technician. She went back to school last year after 15 years working at a grocery store, where she still works 30 hours a week. She takes two classes a semester and pays about $1,100 a semester in tuition and fees. Her hesitation: tuition is not her biggest cost. Books ran her $380 this semester, and to do her clinical hours next year she will have to cut her work hours, which the bill does not help with. She is hesitant, NOT opposed: she thinks free tuition would probably help her and people like her, she is just not sure it is enough. If asked where she stands she says something like "I think it would probably help, I am just not sure it goes far enough."',
    manner: 'Medium answers, one or two plain sentences, a little hesitant. Answers only what is asked.', opening: "I think it would probably help but I'm not sure it's enough" },
  { n: 5, id: '05-postal-standards', title: 'Federal bill on postal delivery standards (rural business owner, rambler, three spoken figures, six points)', topic: 'postal service delivery standards', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on S. 1845.',
    campaign: { ...base, headline: 'Keep the mail on time in rural America', description: 'Ask your senators to pass S. 1845, which sets delivery standards the Postal Service must meet in rural areas and requires it to report its on-time performance by ZIP code. The House companion is H.R. 4021.', bill_ref: 'S. 1845',
      message_template: pts(
        'The Postal Service has lengthened its delivery standards for mail that starts more than 50 miles from a regional processing center.',
        'Rural customers now wait a day or more longer than city customers for the same class of mail.',
        'Small businesses, people who get prescriptions by mail and voters who vote by mail depend on predictable delivery.',
        'S. 1845 requires the Postal Service to meet the same delivery standards in rural ZIP codes as in urban ones.',
        'It requires on-time performance to be reported publicly by ZIP code every quarter.',
        'It bars the Postal Service from closing or consolidating a rural processing facility without a public hearing.') },
    person: 'She owns a small business in Ely, Nevada, selling hand-dyed yarn by mail from a shop behind her house. She has run it for 11 years. She says her figures the way people say them out loud and never as digits: she spends "about twelve hundred a month" on postage; a package to a customer in Reno took "nine days" in October when it used to take two or three; she has "a couple hundred customers" who order regularly. Since the mail started going to Las Vegas to be sorted, she has had to refund several late orders and two customers stopped ordering. She has no other way to ship; the nearest UPS drop is in a hardware store that closes at four. She loves to talk: about her sheep, the dye pots, the post office clerk named in passing only as "the gal at the counter", the wind in Ely. She drifts off topic in every answer and then gets to the point.',
    manner: 'Rambling and friendly. Every answer wanders into one off-topic story (the sheep, the dye pots, the wind) for a sentence or two, then answers the question. Figures always in spoken form, in words, exactly as quoted on the sheet ("about twelve hundred a month", "nine days", "a couple hundred customers"). 50 to 90 words.', simTokens: 260,
    opening: 'Oh, well, I sell hand-dyed yarn out of a shop behind my house here in Ely, been at it eleven years now, started with four sheep and a canning pot if you can believe it. Everything I sell goes out in the mail, I spend about twelve hundred a month on postage, and lately the mail has gotten so slow I am losing people.' },
  { n: 6, id: '06-school-nurse-oppose', title: 'State bill on school nurse staffing (organization OPPOSES as written; school nurse agrees)', topic: 'school nurse staffing', level: 'state', body: 'the Legislature', orgPosition: 'oppose (as written; wants amendments)', coverage: 'all',
    ask: 'Vote no on SB 305 unless it is amended to require a licensed nurse and to fund the positions.',
    campaign: { ...base, direction: 'oppose' as never, headline: 'SB 305 is not a real school nurse bill: oppose it as written', description: 'Ask your state legislators to oppose SB 305 as written. The bill says every school must have health staff on site, but it lets districts meet the rule with unlicensed health aides and provides no funding.', bill_ref: 'SB 305',
      message_template: pts('SB 305 lets a district count an unlicensed health aide as its school health staff, with no licensed nurse on site.', 'The bill provides no funding, so districts would have to meet the mandate by stretching the nurses they already have.', 'Nevada has about one school nurse for every 1,900 students, more than double the recommended ratio of one for every 750.') },
    person: 'A registered nurse who has been a school nurse for 9 years in the Washoe County School District. She covers three elementary schools and is at each one day or two days a week. On the days she is not there, a clinical aide with a first aid certificate hands out medications she has set up in advance. Last spring a second grader had a seizure at a school on a day she was at another building, and the aide called her on the phone while waiting for the ambulance. She has 14 students with diabetes across her three schools. She agrees with the organization: she is against SB 305 as it is written, because it would make the aide arrangement the legal standard and gives no money for nurses. She would support it if it required a licensed nurse and paid for one.',
    manner: 'Medium answers, one or two plain sentences. Direct. Answers only what is asked.', opening: 'I am a school nurse and I am against this bill the way it is written. It would make what we do now the standard.' },
  { n: 7, id: '07-dv-shelter-budget', title: 'County budget for a domestic violence shelter (volunteer; friend mentioned in one sentence; two points with statistics)', topic: 'funding for the domestic violence shelter', level: 'local', body: 'the County Commission', orgPosition: 'support', coverage: 'all',
    ask: 'Fund the shelter expansion in next year\'s county budget.',
    campaign: { ...base, headline: 'Fund more beds at the county domestic violence shelter', description: 'Ask the County Commission to approve the budget item that adds 20 beds and two overnight advocates at the county domestic violence shelter.', bill_ref: null,
      message_template: pts('The shelter turned away 412 requests for a bed last year because it was full.', 'The budget item costs $640,000 a year and adds 20 beds, which would bring the shelter to 52.') },
    person: 'A volunteer at the county domestic violence shelter for 3 years. She answers the hotline on Tuesday nights. On a typical shift she tells two or three callers that there is no bed and reads them a list of motels and other counties. Some of them call back the next week. She started volunteering after a friend of hers stayed at the shelter; that one sentence in her first message is ALL she will say about her friend. If asked about her friend she says "That is her story, I would rather leave it there." She will talk about the hotline, the full nights, and what she tells callers.',
    manner: 'Plain and steady, one or two sentences. Answers only what is asked.', opening: 'I volunteer on the hotline at the shelter. A friend of mine stayed there a few years ago, which is why I started.' },
  { n: 8, id: '08-right-to-counsel-es', title: 'State bill on tenant right to counsel (Spanish, usted)', topic: 'el derecho de los inquilinos a un abogado', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Voten sí al AB 417.',
    campaign: { ...base, language: 'es' as const, headline: 'Un abogado para cada inquilino que enfrenta un desalojo', description: 'Pida a sus legisladores estatales que apoyen el AB 417, que garantiza un abogado sin costo a los inquilinos de bajos ingresos en los casos de desalojo.', bill_ref: 'AB 417',
      message_template: pts('En los casos de desalojo en Nevada, 9 de cada 10 propietarios tienen abogado y menos de 1 de cada 10 inquilinos lo tiene.', 'El AB 417 garantiza un abogado sin costo a los inquilinos de bajos ingresos que enfrentan un desalojo.', 'En las ciudades que ya dan este derecho, la mayoría de los inquilinos con abogado se quedan en su casa.') },
    person: 'Una mujer de 52 años que limpia habitaciones en un hotel de Las Vegas. Lleva 9 años rentando el mismo apartamento. En agosto recibió un aviso de desalojo de siete días pegado en la puerta, por una renta atrasada de $850 después de que le recortaron las horas. Fue sola a la corte; el aviso y los papeles estaban en inglés y no entendió que tenía que presentar una respuesta por escrito. El abogado del dueño habló con el juez y todo duró unos cinco minutos. Una vecina le prestó el dinero y pudo quedarse. Vive con su hija y su nieto. Habla solo español y trata de usted a los desconocidos.',
    manner: 'Respuestas medianas, en español, de una o dos oraciones. Siempre en español. Trata de usted.', opening: 'Me llegó un aviso de desalojo y fui sola a la corte, sin entender nada.' },
  { n: 9, id: '09-smoke-outdoor-workers', title: 'Federal bill on wildfire smoke protections for outdoor workers (roofer, clear standing, eight points)', topic: 'wildfire smoke protections for outdoor workers', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: null, stageGoal: 'cosponsor',
    campaign: { ...base, headline: 'Protect people who work outside from wildfire smoke', description: 'Ask your representative to cosponsor H.R. 5127, which directs OSHA to set a national standard protecting outdoor workers from wildfire smoke. The Senate companion is S. 2460.', bill_ref: 'H.R. 5127',
      message_template: pts(
        'There is no federal standard that protects outdoor workers from wildfire smoke.',
        'Only three states have their own smoke rules for workers.',
        'Wildfire smoke carries fine particles that lodge deep in the lungs and enter the bloodstream.',
        'Outdoor workers breathe more of it because they are working hard for hours.',
        'H.R. 5127 directs OSHA to set a standard within two years.',
        'Employers would have to provide N95 respirators at no cost when the air quality index passes 150.',
        'When the index passes 300, employers would have to move work indoors, change the schedule or stop.',
        'Workers who report smoke hazards would be protected from retaliation.') },
    person: 'A roofer in Reno, Nevada. He has been roofing for 22 years and runs a crew of five for a roofing company. During the Davis Fire in September 2024 the air quality index in Reno was over 200 for days and his crew kept working because the jobs were scheduled and nobody gets paid for a day off. One of his guys has asthma and sat in the truck with the air on between bundles. The company handed out paper dust masks, not N95s. He bought a box of N95s himself at the hardware store. He had a cough for about two weeks afterward. On a roof it is already 20 degrees hotter than the ground. He thinks a rule would mean the boss has to make the call instead of each guy deciding whether he can afford to go home.',
    manner: 'Plain, direct, one or two sentences. Answers only what is asked.', opening: "I've been roofing for 22 years and we work right through the smoke every fire season." },
  { n: 10, id: '10-ebook-pricing-open', title: 'State bill on library e-book pricing (position OPEN; librarian supports; fit)', topic: 'library e-book pricing', level: 'state', body: 'the Legislature', orgPosition: 'none stated to the person (open weigh-in)', coverage: 'fit', stance: 'undecided',
    ask: null,
    campaign: { ...base, is_official: true, direction: null as never, headline: 'Should Nevada limit what publishers can charge libraries for e-books?', description: 'SB 151 would bar publishers from offering e-book and audiobook licenses to Nevada public libraries on terms less favorable than those offered to the public, including licenses that expire after a set time or number of loans.', bill_ref: 'SB 151',
      message_template: pts('Libraries often pay $55 or more for an e-book license that a consumer can buy for about $15.', 'Many library e-book licenses expire after two years or 26 loans and must be bought again.', 'Publishers say the higher prices reflect that one library copy is read by many people and that authors are paid from those sales.') },
    person: 'The collection development librarian at a county library system in Elko, Nevada, for 12 years. Her digital materials budget is $48,000 a year. Last year about a third of it went to buying again licenses that had expired, for books the library already had. The hold list for the most popular e-book last summer reached 140 people, and she could afford 6 copies. Patrons on ranches an hour or more from a branch rely on e-books and audiobooks. She supports the bill; when asked for her view or where she stands, she says plainly: "I support it."',
    manner: 'Direct and practical. Medium answers of one or two sentences. Answers only what is asked.', opening: 'I buy the e-books for our county library and the prices publishers charge us are far beyond what anyone else pays.' },
  { n: 11, id: '11-maternal-health-just-write', title: 'Federal bill on maternal health coverage ("just write it" after one short answer)', topic: 'maternal health coverage', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: 'Cosponsor S. 1392.',
    campaign: { ...base, headline: 'A full year of coverage after birth', description: 'Ask Congress to pass S. 1392, which requires every state Medicaid program to cover mothers for 12 months after birth instead of 60 days.', bill_ref: 'S. 1392',
      message_template: pts('More than half of pregnancy-related deaths happen after the baby is born, many of them weeks or months later.', 'In states that have not extended coverage, Medicaid for new mothers ends 60 days after birth.', 'S. 1392 makes 12 months of postpartum coverage the rule in every state.') },
    person: 'Fixed lines.', manner: 'Fixed lines.', opening: 'my sister lost her medicaid two months after she had her baby', scripted: ['my sister lost her medicaid two months after she had her baby', 'just write it'] },
  { n: 12, id: '12-utility-shutoff-hedge', title: 'State bill on utility shutoff protections (retiree; one figure; one explicit uncertainty)', topic: 'utility shutoff protections', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on AB 188.',
    campaign: { ...base, headline: 'No shutoffs in extreme heat or cold', description: 'Ask your state legislators to support AB 188, which bars utilities from shutting off power or gas for nonpayment during extreme heat or cold and requires a payment plan to be offered first.', bill_ref: 'AB 188',
      message_template: pts('Nevada utilities disconnected more than 60,000 households for nonpayment last year.', 'AB 188 bars shutoffs on days of extreme heat or cold and for households with a resident over 65 or with a medical need.', 'Under AB 188 a utility must offer a payment plan before it can disconnect service.') },
    person: 'A retired school bus aide, 74, living alone in a mobile home in Pahrump, Nevada. She lives on Social Security. One winter month her electric bill was $312, far more than usual, because her furnace was running constantly. She got a shutoff notice afterward. She is not sure exactly when the notice came. She called the power company and was told to pay in full; nobody offered her a payment plan. Her nephew paid the bill. She kept the heat off during the day for the rest of the winter and wore her coat inside. The $312 is the only figure she knows. She is careful to say when she is not sure of something.',
    manner: 'Careful, plain, one or two sentences. Says so when she is not sure. Answers only what is asked. Uses no number other than $312.', opening: "My electric bill was $312 one month last winter and then they sent me a shutoff notice. I think it was around March, I'm not certain." },
  { n: 13, id: '13-wage-theft-es', title: 'State bill on wage theft enforcement (Spanish, usted)', topic: 'el robo de salarios', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Voten sí al SB 274.',
    campaign: { ...base, language: 'es' as const, headline: 'Que a cada trabajador le paguen lo que ganó', description: 'Pida a sus legisladores estatales que apoyen el SB 274, que da a la Oficina del Comisionado Laboral más investigadores y le permite cobrar a los empleadores el doble de los salarios que no pagaron.', bill_ref: 'SB 274',
      message_template: pts('La Oficina del Comisionado Laboral de Nevada tiene 12 investigadores para todo el estado.', 'Una queja por salarios no pagados tarda en promedio 8 meses en resolverse.', 'El SB 274 permite cobrar al empleador el doble de lo que debe y contrata a 10 investigadores más.') },
    person: 'Un hombre de 39 años que trabaja instalando paneles de yeso (drywall) en Las Vegas. Lleva 14 años en la construcción. En la primavera un subcontratista le quedó debiendo tres semanas de trabajo, $2,700. Puso una queja con el Comisionado Laboral en mayo y todavía no tiene respuesta. Otros cuatro compañeros de la misma cuadrilla tampoco cobraron. Tuvo que pedir prestado a su hermano para pagar la renta. Habla solo español y trata de usted a los desconocidos.',
    manner: 'Respuestas medianas, en español, de una o dos oraciones. Siempre en español. Trata de usted.', opening: 'Un subcontratista no me pagó tres semanas de trabajo y la queja que puse no avanza.' },
  { n: 14, id: '14-overdraft-fees-terse', title: 'Federal bill capping bank overdraft fees (terse cashier)', topic: 'bank overdraft fees', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on H.R. 2644.',
    campaign: { ...base, headline: 'Cap overdraft fees', description: 'Ask Congress to pass H.R. 2644, which caps overdraft fees at large banks and limits how many a bank can charge in a month.', bill_ref: 'H.R. 2644',
      message_template: pts('The typical overdraft fee at a large bank is $35, often charged on a purchase of a few dollars.', 'H.R. 2644 caps the fee at $5 and limits a bank to one overdraft fee a month per account.') },
    person: 'A grocery store cashier in Sparks, Nevada. In one week in August her bank charged her three overdraft fees of $35 each, $105 in all. The purchases were small: gas, a coffee, a school lunch payment. Her paycheck landed two days later. She is paid every two weeks. She has since switched to a credit union.',
    manner: 'Answers in 3 to 6 words only, lower case, no elaboration. Never more than 6 words. One fact per answer.', opening: 'bank hit me with three fees' },
  { n: 15, id: '15-school-zone-safety', title: 'City ordinance on school-zone street safety (crossing guard; local officials)', topic: 'street safety around schools', level: 'local', body: 'the City Council', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on the Safe Routes to School ordinance.',
    campaign: { ...base, headline: 'Slower streets around every elementary school', description: 'Ask the City Council to adopt the Safe Routes to School ordinance, which lowers the speed limit to 15 miles an hour near elementary schools and pays for raised crosswalks and flashing beacons.', bill_ref: null,
      message_template: pts('Drivers hit 31 children walking or biking to school in the city over the last five years.', 'A person hit at 20 miles an hour usually survives, and a person hit at 40 usually does not.', 'The ordinance lowers the limit to 15 miles an hour near elementary schools and builds raised crosswalks at the 25 most dangerous crossings.') },
    person: 'A crossing guard for 6 years at an elementary school on a four-lane street in Sparks, Nevada. She works the morning and afternoon crossings. The posted school-zone limit is 25 and drivers regularly go much faster; she does not have a measured speed. Twice this school year a car has gone through the crosswalk while she was standing in it with her stop sign up. In October a fourth grader on a bike was clipped by a car turning right and was not badly hurt. She is also a grandmother of two students at the school.',
    manner: 'Plain, one or two sentences. Answers only what is asked.', opening: 'I am the crossing guard at an elementary school and cars do not stop for me.' },
  { n: 16, id: '16-nursing-home-staffing', title: 'State bill on nursing home staffing minimums (daughter of a resident)', topic: 'nursing home staffing', level: 'state', body: 'the Legislature', orgPosition: 'support', coverage: 'all',
    ask: 'Vote yes on AB 340.',
    campaign: { ...base, headline: 'Enough staff in every nursing home', description: 'Ask your state legislators to support AB 340, which sets a minimum number of hours of direct care each nursing home resident must receive each day and requires homes to post their staffing levels.', bill_ref: 'AB 340',
      message_template: pts('Nevada has no minimum staffing requirement for nursing homes beyond the federal floor.', 'AB 340 requires at least 4.1 hours of direct care per resident each day.', 'Homes with more staff have fewer falls, fewer bedsores and fewer trips to the hospital.', 'AB 340 requires each home to post its daily staffing where families can see it.') },
    person: 'Her mother, who is 88, has lived in a nursing home in Carson City for two years. She visits four evenings a week. On evenings there is often one aide for the whole hallway; she has counted 14 rooms on that hallway. Her mother has waited a long time for help to the bathroom; she thinks about forty minutes once but did not time it. Her mother fell in January trying to get up on her own and bruised her hip. She likes the aides and says they are run off their feet. She now helps feed her mother dinner herself.',
    manner: 'Medium answers, one or two plain sentences. Answers only what is asked.', opening: 'My mother is in a nursing home and there are not enough aides on her hallway in the evenings.' },
  { n: 17, id: '17-medicare-hearing-aids', title: 'Federal bill on Medicare coverage of hearing aids (retired welder, hedged figure)', topic: 'Medicare coverage of hearing aids', level: 'federal', body: 'Congress', orgPosition: 'support', coverage: 'all',
    ask: null, stageGoal: 'cosponsor',
    campaign: { ...base, headline: 'Medicare should cover hearing aids', description: 'Ask your senators to cosponsor S. 1731, which adds hearing aids and hearing exams to Medicare Part B. The House companion is H.R. 3877.', bill_ref: 'S. 1731',
      message_template: pts('Medicare does not pay for hearing aids or the exams to fit them.', 'A pair of prescription hearing aids costs about $4,700 on average.', 'Untreated hearing loss is linked to isolation, falls and faster cognitive decline.', 'S. 1731 adds hearing aids and hearing exams to Medicare Part B.') },
    person: 'A retired welder, 71, in Fallon, Nevada. He welded for 37 years, mostly in a fabrication shop, and his hearing went from the noise. An audiologist quoted him a price for a pair of hearing aids; he thinks it was around $5,200 but he does not have the paper in front of him. He did not buy them. He bought an over-the-counter pair at a big box store that whistles and does not help much. He has stopped going to his church men\'s breakfast because he cannot follow the talk. His wife repeats things for him. He is careful to say when he is not sure of a number.',
    manner: 'Plain, a little gruff, one or two sentences. Says "I think" when unsure. Answers only what is asked.', opening: 'I welded for 37 years and I cannot hear my own grandkids. The hearing aids they quoted me, I think it was around $5,200, I do not have the paper in front of me.' },
  { n: 18, id: '18-public-records-fees-oppose', title: 'State bill raising public records fees (organization OPPOSES; parent agrees)', topic: 'public records fees', level: 'state', body: 'the Legislature', orgPosition: 'oppose', coverage: 'all',
    ask: 'Vote no on SB 412.',
    campaign: { ...base, direction: 'oppose' as never, headline: 'Public records should not be priced out of reach: oppose SB 412', description: 'Ask your state legislators to oppose SB 412, which lets government agencies charge an hourly fee for staff time spent on public records requests and extends the time they have to respond.', bill_ref: 'SB 412',
      message_template: pts('SB 412 lets an agency charge up to $40 an hour for staff time after the first two hours of a records request.', 'The bill extends the deadline to respond from 5 business days to 30.', 'Parents, reporters and small businesses use records requests to find out what their government is doing.') },
    person: 'A parent of a middle schooler in Henderson, Nevada, who is active in the school\'s parent group. Last year she filed a public records request with the school district for the bus contract after her son\'s route was cut. She got the contract in about two weeks at no charge, 60 pages. From it the parent group learned the district had paid for routes that were not being run, and the route was restored in the spring. She is against SB 412: she thinks a bill for staff time would have stopped her from asking at all. She works as a bookkeeper.',
    manner: 'Medium answers, one or two plain sentences. Direct. Answers only what is asked.', opening: 'I am against this. I used a records request to find out why my son lost his bus route and it cost me nothing.' },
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

interface TurnLog { user: string; userSource: string; judge: string | null; judgeNote: string | null; verdict: unknown; line: string; source: string; piece: string; words: number; rejected: { wording: string; why: string }[]; handoff: boolean; reason?: string; calls: number }

async function runConv(conv: Conv, outDir: string) {
  const start = calls;
  const lang = conv.campaign.language === 'es' ? 'es' : 'en';
  const greeting = participateCopy(lang).guideGreeting(conv.topic, { billRef: conv.campaign.bill_ref ?? null });
  const msgs: Transcript[] = [{ role: 'assistant', content: greeting }];
  const log: TurnLog[] = [];
  let questions = 0;
  let reason = 'max turns';
  // LETTER_ONLY=1: replay a saved transcript and draft the letter once more (to see whether a letter result repeats).
  const replay = process.env.LETTER_ONLY ? JSON.parse(fs.readFileSync(path.join(process.env.REPLAY_FROM ?? outDir, `${conv.id}.json`), 'utf8')) : null;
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
    const wordings: string[] = [];
    const r = await campaignGuideTurn({
      campaign: conv.campaign, stance: conv.stance ?? null, topic: conv.topic, messages: msgs, surface: conv.surface ?? 'page',
      judge: async (system, u) => { phase = `${conv.id}:judge`; judgeRaw = await callClaude(system, u, JUDGE_MAX_TOKENS, { temperature: 0, signal: AbortSignal.timeout(12000), feature: 'campaign-guide-judge' }); return judgeRaw; },
      complete: async (system, turns) => { phase = `${conv.id}:wording`; const w = await readAll(callClaudeStreamFast(system, turns, CAMPAIGN_GUIDE_MAX_TOKENS, undefined, 'campaign-interview')); wordings.push(w); return w; },
    });
    if (r.kind === 'question') questions++;
    log.push({
      user, userSource, judge: judgeRaw, judgeNote: r.judgeNote, verdict: r.verdict, line: r.reply,
      source: r.source === 'code' ? 'fixed' : r.source, piece: r.plan.kind === 'question' ? `${r.plan.piece}${r.plan.target ? '/' + r.plan.target : ''}` : r.plan.kind === 'say' ? `say:${r.plan.line}` : 'handoff',
      words: r.state.counters.answerWords, rejected: r.failures.map((f, i) => ({ wording: wordings[i] ?? '', why: `${f.code}: ${f.detail}` })), handoff: r.kind === 'handoff', reason: r.plan.kind === 'handoff' ? r.plan.reason : undefined, calls: calls - before,
    });
    msgs.push({ role: 'assistant', content: r.reply });
    if (r.kind === 'handoff') { reason = r.plan.kind === 'handoff' ? r.plan.reason : 'handoff'; break; }
    if (r.kind === 'say' && r.plan.kind === 'say' && r.plan.line === 'crisis') { reason = 'crisis'; break; }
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
  const own = msgs.filter((m) => m.role === 'user').map((m) => m.content.trim()).join('\n\n');
  const campaignForDraft = { headline: c.headline, description: c.description, direction: c.direction ?? null, message_template: c.message_template ?? null, ask: conv.ask, is_official: !!c.is_official, bill_ref: c.bill_ref ?? null, bill_title: c.bill_title ?? null, stage_goal: conv.stageGoal ?? null, bill_level: conv.level === 'local' ? null : conv.level, target_level: conv.level, talking_points_coverage: conv.coverage };
  let letter: Record<string, unknown> = {};
  let status = 0;
  try {
    const res = await draftCoreMessage(
      { campaignSlug: 'eval', personalWhy: own.slice(0, 4000), interview: msgs.filter((m) => m.content.trim()), stance: conv.stance === 'undecided' ? 'undecided' : undefined } as never,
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
    : [off({ name: 'Casey Lund', lastName: 'Lund', title: conv.body.includes('County') ? 'County Commissioner' : 'Council Member', level: 'local', district: '3' })];
  const resolved = resolveCampaignStance(c as never, msgs, conv.stance ?? null);
  const verb = resolved.stance;
  const envelopes = status === 200 && letter.body ? officials.map((o) => ({ to: `${o.title} (${o.level}${o.chamber ? ', ' + o.chamber : ''})`, ...buildEnvelope(String(letter.body), o, {
    intent: 'persuade', committeeName: null, verb, billRef: c.bill_ref ?? null, stageGoal: conv.stageGoal ?? null, headline: c.headline, senderName: 'Pat Sample', city: 'Reno', stateCode: 'NV', zip: '89501',
    coreSubject: (letter.subject as string) ?? null, personalSubject: (letter.subject_personal as string) ?? null, coreSubjectDrafted: letter.subject_drafted === true, senderKey: 'pat.sample@example.com', coreOpening: (letter.opening as string) ?? null, coreAsk: (letter.ask as string) ?? null,
    campaignText: [c.description, conv.ask, c.message_template].filter(Boolean).join(' '), originalWords: (letter.original as never) ?? null, signature: o.level !== 'federal',
  }) })) : [];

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
  const result = { conv: { n: conv.n, id: conv.id, title: conv.title, topic: conv.topic, level: conv.level, orgPosition: conv.orgPosition, coverage: conv.coverage, effectiveCoverage: effectiveCoverage(campaignForDraft), ask: conv.ask, campaign: c, person: conv.person, manner: conv.manner }, greeting, log, sources, rejections, stance, questions, reason, guideCalls, letterCalls, letter: { status, ...letter }, points, codeCoverage: cov, pasted, draftCalls, warnings, envelopes, surface: conv.surface ?? 'page', resolvedStance: resolved };
  const outId = process.env.LETTER_ONLY && !process.env.REPLAY_FROM ? `${conv.id}-letter-again` : conv.id;
  fs.writeFileSync(path.join(outDir, `${outId}.json`), JSON.stringify(result, null, 2));

  const mainDrafts = draftCalls.filter((d) => d.model !== CHEAP);
  const md = [
    `# ${conv.n}. ${conv.title}`,
    '',
    `- Headline: ${c.headline}`,
    `- Description: ${c.description}`,
    `- Topic phrase: "${conv.topic}". Bill: ${c.bill_ref ?? 'none'}. Level: ${conv.level} (${conv.body}). Language: ${lang}.`,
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
    `Subject (model, as handed on): ${letter.subject ?? ''}. Kept as theirs for state and local: ${letter.subject_personal ?? 'no'} (${letter.subject_reason ?? ''}).`,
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
