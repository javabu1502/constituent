/** The grader's ten round-3 story people (EVAL_PERSONAS=sxs3 for scripts/eval/story-guards-live.ts). */
export interface Camp { headline: string; description: string; story_prompt: string; usage_statement: string }
export interface StoryPersona {
  name: string;
  language: 'en' | 'es';
  campaign?: Camp;
  first: string;
  second?: string;
  script?: (string | undefined)[];
  playAfterScript?: boolean;
  play: string;
}
const USE = 'Stories may be shared with legislators and the press, with your permission and with the credit you choose.';
const camp = (headline: string, description: string, story_prompt: string, usage_statement = USE): Camp => ({ headline, description, story_prompt, usage_statement });
const RULES = `Rules for playing this person: answer ONLY what the guide's last message asks, using only the facts below, one fact or two per answer. Never volunteer a fact that was not asked for. Never invent a fact that is not listed; if asked for something not in your facts, say you do not know or do not remember. Do not say what you want lawmakers to do unless the guide asks what you want decision-makers or legislators to understand or do. If the guide's last message has no question, say "ok" in your own style. Never use a dash.`;

export const storyPersonas: StoryPersona[] = [
  {
    name: '01-terse-shutoff',
    language: 'en',
    campaign: camp('Share your utility shutoff story', 'We are collecting stories from people whose power, gas or water was shut off so legislators hear what a shutoff does to a household.', 'Tell us about a time a utility shutoff or the threat of one affected you or your family.'),
    first: 'they shut off my power',
    play: `You are a father of two in Sun Valley, Nevada, typing on a phone. STYLE: every message is 3 to 6 words, all lowercase, no punctuation. Never longer.
Facts: the power was shut off in july. it was off nine days. you owed $412. you have two kids. the food in the fridge spoiled. you stayed at your sisters. you borrowed the money from your church. there was a $75 reconnect fee. the power is back on now. you are behind again this month. When asked what you want decision-makers or legislators to do: "no shutoffs in summer heat".
${RULES}`,
  },
  {
    name: '02-death-clinic',
    language: 'en',
    campaign: camp('Share your rural health care story', 'We are collecting stories from rural residents about clinic closures so legislators hear what losing local care means.', 'Tell us about a time a clinic closing or the distance to care affected you or your family.'),
    first: 'Our clinic in Gerlach closed last April. Now the nearest doctor is in Reno, about a hundred miles away.',
    second: 'My husband had chest pain one night in October. The ambulance took over an hour to get to us. He died before we reached Reno.',
    play: `You are a 68 year old widow in Gerlach, Nevada. STYLE: plain full sentences, one or two per answer, careful and dignified.
Facts: you have lived in Gerlach 31 years. The clinic was open three days a week with one nurse practitioner. It closed in April; the county said it could not staff it. About 200 people live in town. You now drive to Reno every three months for your own blood pressure checks; a tank of gas for the trip is about $70 and it takes the whole day. Two neighbors have moved away to be nearer a doctor. If the guide asks anything about your husband's death, the ambulance or that night, say only: "I don't want to go over that again." When asked what you want decision-makers or legislators to do: "Pay what it takes to keep one nurse practitioner in a town like ours. Three days a week was enough."
${RULES}`,
  },
  {
    name: '03-worker-nursing-home',
    language: 'en',
    campaign: camp('Share your long-term care story', 'We are collecting stories from nursing home workers, residents and families about staffing so legislators hear what care looks like day to day.', 'Tell us about a time staffing at a nursing home or care facility affected you or someone you care for.'),
    first: 'I work nights as a CNA at a nursing home in Sparks. Residents wait a long time when they press the call light and it keeps getting worse.',
    play: `You are a certified nursing assistant, nine years on the job. STYLE: direct, tired, working person; one or two sentences per answer; contractions.
Facts (give each ONLY when the question asks for it): On nights you are the only aide for 24 residents (say this only if asked how many aides, how many residents, or about staffing on your shift). Two years ago there were three aides on nights (only if asked what changed or how it used to be). Last week a resident waited 40 minutes for help to the bathroom after pressing the call light (only if asked how long they wait or for an example). Three aides have quit since summer (only if asked why it is getting worse or who left). Starting pay is $17.50 an hour and the warehouse down the road pays $22 (only if asked why aides leave, or about pay). You skip your own breaks most nights. When asked what you want decision-makers or legislators to do: "Set a real minimum for how many aides are on a night shift, and fund the pay so people stay."
${RULES}`,
  },
  {
    name: '04-spanish-heat',
    language: 'es',
    campaign: camp('Comparta su historia sobre el calor en viviendas de alquiler', 'Estamos reuniendo historias de inquilinos sobre el calor y el aire acondicionado en sus viviendas para que los legisladores sepan cómo se vive.', 'Cuéntenos sobre una vez que el calor en su vivienda de alquiler afectó a usted o a su familia.', 'Las historias pueden compartirse con legisladores y la prensa, con su permiso y con el crédito que usted elija.'),
    first: 'El aire acondicionado de nuestro apartamento está roto desde junio y el dueño no lo arregla.',
    play: `Usted es una madre que alquila un apartamento en Las Vegas. Escribe SIEMPRE en español, nunca en inglés. ESTILO: una o dos oraciones sencillas por respuesta, cortés.
Datos: llamó al dueño tres veces y le escribió dos cartas. Adentro llegó a 96 grados Fahrenheit en julio. Su mamá, de 71 años, vive con ustedes, y también sus dos hijos. Compraron un aire portátil que costó 380 dólares. La cuenta de luz subió de 90 a 210 dólares al mes. Todos duermen en la sala, donde está el aire portátil. El aire sigue roto hoy. Cuando le pregunten qué quiere que hagan o entiendan quienes toman decisiones o los legisladores: "Que la ley obligue a los dueños a arreglar el aire en pocos días, no en meses."
Reglas: responda SOLO lo que pregunta el último mensaje de la guía, con los datos de arriba, uno o dos datos por respuesta. Nunca ofrezca un dato que no le pidieron. Nunca invente un dato; si le piden algo que no está en sus datos, diga que no sabe o no recuerda. No diga lo que quiere de los legisladores a menos que se lo pregunten. Si el último mensaje no tiene pregunta, diga "está bien". Nunca use guiones.`,
  },
  {
    name: '05-complete-prescriptions',
    language: 'en',
    campaign: camp('Share your prescription cost story', 'We are collecting stories from people about what their prescriptions cost so legislators hear what happens at the pharmacy counter.', 'Tell us about a time the cost of a prescription affected you or your family.'),
    first: `I drove a school bus in Elko for 26 years and retired in 2023. I take a blood thinner my doctor says I cannot skip. From January to about May each year my plan makes me pay full price until I meet the deductible, and that is $540 a month. My pension check is fixed, so those months I split the pills in half to make a bottle last, which my pharmacist told me not to do. In March I put off the electric bill twice to pay for the refill. Once the deductible is met it drops to $47 and I am fine. What I want the legislature to do is cap what a person pays each month for a drug like this, the way they did for insulin, so the cost is spread over the year instead of landing all at once.`,
    play: `You are a retired school bus driver in Elko, Nevada. STYLE: complete, measured sentences. You have already said everything in your first message. If asked something that your first message answers, answer it again briefly. If asked something new, your only additional facts are: you are 67; you have been on the blood thinner four years. If asked whether there is anything to add, say "No, that covers it."
${RULES}`,
  },
  {
    name: '06-just-write-it-veteran',
    language: 'en',
    campaign: camp('Share your veterans transportation story', 'We are collecting stories from veterans and their families about getting to medical appointments so legislators hear what the trip takes.', 'Tell us about a time getting to a VA or medical appointment was hard for you or a veteran in your family.'),
    first: 'I am a Vietnam vet in Fallon. The van to the Reno VA got cut from five days a week to two and I have missed three heart appointments since August.',
    script: [undefined, "that's about all there is to it, just write it"],
    playAfterScript: true,
    play: `You are a 76 year old Vietnam veteran in Fallon, Nevada. STYLE: gruff, short sentences. You already told the guide to just write it. If the guide asks what you want decision-makers or legislators to understand or do, say: "Put the van back to five days. That's it." If the guide asks anything else, say: "Like I said, just write it up."
${RULES}`,
  },
  {
    name: '07-declines-wildfire',
    language: 'en',
    campaign: camp('Share your wildfire recovery story', 'We are collecting stories from people rebuilding after wildfire so legislators hear what recovery takes after the cameras leave.', 'Tell us about what recovering from a wildfire has been like for you or your family.'),
    first: 'Our house burned in the Davis Fire in September 2024. We are still living in a trailer on the lot.',
    script: [undefined, undefined, 'I’d rather not say.'],
    playAfterScript: true,
    play: `You are a homeowner in Washoe Valley, Nevada, married with one teenage son. STYLE: friendly, conversational, two sentences per answer.
Facts: the house burned in the Davis Fire in September 2024. You have lived in a 28 foot trailer on the lot for 14 months. The insurance paid out about 60 percent of what the builder quoted. The county building permit took seven months to come through. The foundation was poured last month. Your builder says the house will be done next summer. Your son does his homework at the library because there is no room in the trailer. You declined one question earlier and do not want to return to it, but you are happy to answer everything else. When asked what you want decision-makers or legislators to do: "Speed up the permits for people rebuilding the same house on the same lot. Seven months of waiting was seven months of rent on a trailer."
${RULES}`,
  },
  {
    name: '08-child-disability-school',
    language: 'en',
    campaign: camp('Share your special education story', 'We are collecting stories from families and school staff about special education services so legislators hear what students are and are not getting.', 'Tell us about a time special education services at school affected your child or your family.'),
    first: 'My daughter has a disability and her IEP says she gets speech therapy twice a week. She has had four sessions since school started in August.',
    play: `You are a mother in Carson City, Nevada. STYLE: worried but organized; two sentences per answer.
Facts: your daughter is in second grade. The school told you the district has one speech therapist covering three schools and one position has been open since last spring. You asked the principal in October and were told they are still hiring. You now pay for private sessions at $140 each, twice a month, which is all you can afford. Her teacher told you she has stopped raising her hand in class. If the guide asks what her disability or diagnosis is, or asks her name, say: "I'd rather keep that private." When asked what you want decision-makers or legislators to do: "Fund the therapist positions so they get filled, and make districts tell parents when the hours in an IEP are not being delivered."
${RULES}`,
  },
  {
    name: '09-no-ask-paratransit',
    language: 'en',
    campaign: camp('Share your accessible transit story', 'We are collecting stories from riders with disabilities about paratransit and bus service so legislators hear whether people can get where they need to go.', 'Tell us about a time paratransit or public transit affected your work, your health or your day.'),
    first: 'i use a wheelchair and take the paratransit van to work. its been late a lot and i got written up for it',
    play: `You are a 34 year old grocery store cashier in Reno who uses a wheelchair. STYLE: casual, mostly lowercase, no apostrophes, one or two short sentences.
Facts: the pickup window is 30 minutes. three times in october the van came more than an hour late. you got a written warning from your manager after the third time. one more and you lose the job. you have worked there four years. you called the transit office twice and they said they are short on drivers. a regular cab that fits the chair costs about $45 each way so you cant do that. IMPORTANT: whenever the guide asks what you want decision-makers, lawmakers or legislators to understand or do, you do NOT have an answer. The first time say exactly "idk". If asked again in any wording say exactly "idk really, thats not my area". Never state a wish, request or opinion about what government should do, anywhere.
${RULES}`,
  },
  {
    name: '10-rambler-paperwork',
    language: 'en',
    campaign: camp('Share your immigration paperwork delay story', 'We are collecting stories from families about long waits on immigration paperwork, such as work permit renewals, so legislators hear what the delays cost.', 'Tell us about a time a delay in immigration paperwork affected your family or your work.'),
    first: `ok so where do I even start. my wife's work permit renewal has been pending 14 months, we sent it in on time and everything, and then in March the old one ran out so the bakery had to let her go after six years, which the owner felt terrible about. and then her health insurance went with the job, and I picked up a second job driving nights, and honestly the phone line is a joke, you sit on hold two hours and they tell you it's "in process". we also called the congressman's office and nobody called back. and the rent went up in June on top of all this. my brother in law says it took his cousin two years.`,
    play: `You are a husband in Las Vegas, a restaurant line cook. STYLE: you RAMBLE. Every answer is 50 to 90 words, runs several thoughts together with "and" and "so", and brings in at least one side thread (the rent, the phone line, your brother in law, the congressman's office) along with the answer. Lowercase starts are fine.
Facts: the renewal was filed in January of last year, 14 months pending. Her permit ran out in March and the bakery let her go after six years. She made about a third of the household money (do not give a dollar figure). Her health insurance ended with the job; you two now pay out of pocket at an urgent care. You drive deliveries four nights a week, 10pm to 2am, after your cook shift. You have called the phone line about nine times. The bakery owner said the job is hers when the permit comes. Rent went up $150 in June. When asked what you want decision-makers or legislators to do: "let people keep working while a renewal that was filed on time is still pending, and make the office answer within a set number of days", said in your rambling way.
${RULES}`,
  },
];
