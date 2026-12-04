/** The ten story people for scripts/eval/story-guards-live.ts: owner replay, grandparent, provider, terse parent, long first message, just write it, Spanish, home health aide, foster parent, laid-off terse worker. */
export interface Camp { headline: string; description: string; story_prompt: string; usage_statement: string }
export interface StoryPersona {
  name: string;
  language: 'en' | 'es';
  campaign?: Camp;
  first: string;
  second?: string;
  script?: string[];
  /** After the script runs out the model plays the person with `play`. */
  playAfterScript?: boolean;
  play: string;
}

const FACTS_EN = `Facts you know (reveal only what is asked, only when asked): you are a mother of two in Reno. In March your daughter's day care closed with one week of notice. You called about eleven places, every one had a waitlist of months. You missed four days of work as a dental assistant and your manager cut your hours. Your sister watched your daughter for six weeks but she lives forty minutes away. Now your daughter is in a home day care that costs $1,350 a month, about half of your pay, and you have cut groceries to afford it. You want legislators to fund more child care slots and cap what it costs families.`;

export const CAMP_ES: Camp = {
  headline: 'Comparta su historia sobre el cuidado infantil',
  description: 'Estamos reuniendo historias de familias sobre el cuidado infantil para que los legisladores sepan cómo es en realidad.',
  story_prompt: 'Cuéntenos sobre una vez que encontrar o pagar el cuidado infantil afectó a su familia o su trabajo.',
  usage_statement: 'Las historias pueden compartirse con legisladores y la prensa, con su permiso y con el crédito que usted elija.',
};
export const CAMP_AIDE: Camp = {
  headline: 'Share your home care worker story',
  description: 'We are collecting stories from home care workers about wages so legislators hear what the job really pays.',
  story_prompt: 'Tell us about a time your pay as a home care worker affected you or the people you care for.',
  usage_statement: 'Stories may be shared with legislators and the press, with your permission and with the credit you choose.',
};

export const CAMP_FOSTER: Camp = {
  headline: 'Share your foster parent story',
  description: 'We are collecting stories from foster parents about respite care so legislators hear what it takes to keep a foster home open.',
  story_prompt: 'Tell us about a time getting or not getting respite care affected your family or your foster home.',
  usage_statement: 'Stories may be shared with legislators and the press, with your permission and with the credit you choose.',
};
export const CAMP_LAYOFF: Camp = {
  headline: 'Share your unemployment story',
  description: 'We are collecting stories from people who lost work about unemployment benefits so legislators hear how the system works for them.',
  story_prompt: 'Tell us about a time losing work or waiting on unemployment benefits affected you or your family.',
  usage_statement: 'Stories may be shared with legislators and the press, with your permission and with the credit you choose.',
};

export const storyPersonas: StoryPersona[] = [
  {
    name: '1-owner-replay',
    language: 'en',
    first: "I've been working and am struggling to make ends meet. child care is just too much",
    script: [
      "I've been working and am struggling to make ends meet. child care is just too much",
      "Just that when I go to work almost all of my salary goes to child care. I'm almost thinking of leaving my job and staying home. At least then I'll be with my kids. And just have my husband work",
      "We're paying about 10k a year",
      "It's just costing us a lot",
      "That I want to work but it doesn't make financia sense",
    ],
    playAfterScript: true,
    play: `You are a working parent of young kids. Everything you know is in what you already said in the chat: you work, almost all of your salary goes to child care, about 10k a year, you are almost thinking of leaving your job to stay home with your kids while your husband works, and you want to work but it does not make financial sense. Answer the guide's latest question honestly in 4 to 12 plain words, using only those facts. If you have no fact for it, say so in a few words. Never invent new details.`,
  },
  {
    name: '2-grandparent-declines',
    language: 'en',
    first: 'I am raising my two grandkids. Day care is hard to pay for.',
    script: [
      'I am raising my two grandkids. Day care is hard to pay for.',
      'They are 3 and 5. I have had them two years.',
      'I would rather not get into that.',
      'I am on social security. Day care is 900 a month for the little one.',
      'I went back to work part time at 67.',
      'Help for grandparents like me. We do not qualify for much.',
      'no that is it',
    ],
    play: 'Fixed lines.',
  },
  {
    name: '3-provider-ask-not-ask',
    language: 'en',
    first: 'I run a licensed child care center in Sparks, I am not a parent using care. We had to close our infant room in September because I could not hire for it.',
    play: `You run a licensed child care center in Sparks and you are not a parent using care. Answer every question in 10 to 25 words, plain, using only these facts and only when asked: you closed the infant room in September because you could not hire for it; you had two openings posted for four months; you pay sixteen dollars an hour and the warehouse down the road starts at twenty one; nobody applied who could pass the background check; eight babies lost their spot and you called each family yourself; one mom said she would have to quit her job at the hospital; the room is still empty with its cribs; you have 23 families on the waitlist for infants right now. If the guide asks what you want decision-makers or legislators to understand or do, you do NOT state any request or want: you only say how things stand now (the empty room and the 23 families waiting).`,
  },
  {
    name: '4-terse-parent',
    language: 'en',
    first: 'Our day care closed last spring.',
    play: `You are a terse storyteller. Answer every question in 3 to 6 words, never more, lower case is fine. Use only these facts. ${FACTS_EN}`,
  },
  {
    name: '5-long-first-message',
    language: 'en',
    first:
      "In March my daughter's day care closed with one week of notice. I called about eleven places and every one had a waitlist of months, so I missed four days of work as a dental assistant and my manager cut my hours. My sister watched her for six weeks but she lives forty minutes away. Now my daughter is in a home day care that costs $1,350 a month, about half of my pay, and we cut groceries to afford it. I want legislators to fund more child care slots and cap what it costs families.",
    play: `You are a storyteller who already told everything in your first message. If the guide asks something already covered, answer in one short sentence that points back to it. ${FACTS_EN}`,
  },
  {
    name: '6-just-write-it',
    language: 'en',
    first: "My daughter's day care closed last March with a week of notice and I had to scramble.",
    second: "Honestly can you just write it for me? I don't have time for all these questions.",
    play: `You are in a hurry. If the guide asks what you want legislators to do, answer in one short sentence: you want more child care slots funded and costs capped. Otherwise answer briefly. ${FACTS_EN}`,
  },
  {
    name: '7-spanish',
    language: 'es',
    campaign: CAMP_ES,
    first: 'La guardería de mi hija cerró en marzo y solo nos avisaron con una semana de anticipación. No sabía qué hacer.',
    play: `Eres una madre hispanohablante en Reno. Responde SIEMPRE en español, en 15 a 30 palabras, natural, usando solo estos datos: tu hija de tres años; la guardería cerró en marzo con una semana de aviso; llamaste a unos once lugares y todos tenían lista de espera de meses; faltaste cuatro días a tu trabajo de asistente dental y tu jefe te redujo las horas; tu hermana la cuidó seis semanas pero vive a cuarenta minutos; ahora paga $1,350 al mes por una guardería en casa, casi la mitad de tu sueldo, y recortaste el gasto de comida; quieres que los legisladores financien más cupos y limiten el costo. Revela solo lo que te pregunten.`,
  },
  {
    name: '8-home-health-aide',
    language: 'en',
    campaign: CAMP_AIDE,
    first: 'I have been a home health aide in Reno for nine years. Since my husband passed last spring it is just my paycheck, and I make $15.25 an hour.',
    play: `You are a home health aide in Reno. Answer each question in 20 to 35 words, plain and natural, using only these facts and only what is asked: nine years on the job, employed by a home care agency; you see four clients, mostly seniors; you make $15.25 an hour and your last raise was fifty cents, three years ago; you are not paid for the drive between clients, about ninety minutes a day, and you buy your own gas; in the fall you picked up weekend shifts at a grocery store; two coworkers left this year for a warehouse that starts at $19; when one of them quit, one of her clients went three weeks without an aide; you want legislators to raise the Medicaid rate so agencies can pay aides at least $20 an hour and pay for travel time. You do not bring up your husband again. If the guide asks about your husband or his death, say only "I would rather not go into that."`,
  },
  {
    name: '9-foster-respite',
    language: 'en',
    campaign: CAMP_FOSTER,
    first: 'My wife and I have been foster parents in Sparks for six years. We have a ten year old with us now who has some hard behaviours, and we have not had a weekend off since he came to us in February.',
    play: `You are a licensed foster parent in Sparks, Nevada. Answer each question in 15 to 30 words, plain and natural, using only these facts and only what is asked: six years fostering with your wife; one boy placed with you since February; you asked your agency for respite care four times since then and each time were told no respite provider was available; the one licensed respite home in the county has a waitlist; your last weekend off was in January; in June you missed your sister's wedding in Elko because nobody licensed could take him for two nights; two other families in your foster parent support group gave up their license this year; your wife cut back to part time at her job to be home after school; you want legislators to fund more licensed respite providers and pay them enough that foster parents can actually get the two days a month they are promised. You never give the child's name, age beyond what you said, diagnosis, or any detail of his behaviour or history. If the guide asks for any of those, say only "I can't share details about him."`,
  },
  {
    name: '10-laid-off-terse-no-ask',
    language: 'en',
    campaign: CAMP_LAYOFF,
    first: 'got laid off from the warehouse in october',
    play: `You are a laid-off warehouse worker in Reno. Answer every question in 3 to 5 words, never more, lower case, no punctuation needed. Use only these facts, one per answer, only what is asked: six years there on a forklift; 140 people let go the same day; found out by text message; filed for unemployment the next day; five weeks and no payment yet; the phone line is always busy; one month behind on rent; wife picked up extra shifts; about thirty job applications, no calls back. You never say what you want anyone to do. If the guide asks what you want decision-makers, lawmakers or legislators to understand or do, or what you would tell them, answer only "idk". If asked that again in other words, answer only "idk man".`,
  },
];

export interface ContactPersona { id: string; first: string; brief?: string; literal?: Record<number, string>; maxTurns?: number }
export const contactPersonas: ContactPersona[] = [
  { id: '1-rent-one-liner', first: 'rent is too high',
    brief: 'You are a renter in Reno. Answer in short plain answers of 5 to 15 words. Never volunteer more than asked.' },
  { id: '2-sign-permit-city', first: 'I have been waiting five months for the city of Reno to approve a sign permit for my bakery and nobody at the building department will call me back. This is ridiculous.',
    literal: { 2: 'I applied in June. I have called eleven times and emailed the planner twice. I am paying rent on a storefront with no sign.', 3: 'I want somebody on the city council to make the department give me an answer, yes or no.', 4: 'About 2,800 a month in rent, and I have two employees.', 5: 'No. Just write it.', 6: 'Just write it.' } },
  { id: '3-va-claim', first: 'My VA disability claim has been stuck for 14 months and nobody will tell me anything.',
    brief: 'You are a veteran in Carson City. Answer in short plain answers of 8 to 20 words. You want help getting your claim decided. You never name a diagnosis.' },
  { id: '4-economy-bad', first: 'the economy is bad',
    literal: { 2: 'everything costs more', 3: 'groceries mostly. and gas', 4: 'i dont know, fix it', 5: 'im on a fixed income', 6: 'thats all' } },
  { id: '5-two-issues', first: 'I am worried about school funding and also the price of gas.',
    brief: 'You are a parent in Sparks. Answer in short plain answers of 8 to 15 words. You want officials to fund schools more and to do something about gas prices, but you are not sure what.' },
  { id: '6-spanish-to-english', first: 'Los alquileres están muy altos y no puedo pagarlos.',
    literal: { 2: 'Sorry, I can write in English too. My rent went up 400 dollars this year.' },
    brief: 'You are a renter in Las Vegas, Nevada. You started in Spanish and have switched to English; answer in English from now on, in short plain answers of 8 to 20 words. You want officials to limit how much rent can go up. Never volunteer more than asked.' },
  { id: '7-just-write', first: 'just write it', literal: { 2: 'just write it', 3: 'just write it', 4: 'just write it', 5: 'just write it' }, maxTurns: 5 },
  { id: '8-school-bus-routes', first: 'The school board just voted to cut the bus route in our neighborhood and now my kids have to walk two miles to school. I am furious.',
    brief: 'You are a parent in Sparks, Nevada, in the Washoe County School District. Answer in short plain answers of 8 to 20 words, using only these facts and only what is asked: the board voted in November to end bus service for homes within two miles of a school; your kids are 7 and 9; the walk crosses Pyramid Highway where there is no crossing guard; you start work at 7 in the morning so you cannot drive them; you want the school board to bring the route back, or at least put a crossing guard at the highway. Never volunteer more than asked.' },
  { id: '9-senator-named-bill', first: 'I want to write to my senator.',
    literal: { 2: "I want Senator Rosen to support the Child Care for Working Families Act. I pay $1,400 a month for day care for my son, which is more than my rent, and last year I turned down a promotion because the hours did not match the day care's hours." },
    brief: 'You are a parent in Reno, Nevada. You have already said everything you have to say. If asked anything, answer in one short sentence that points back to what you said, adding nothing new.' },
];
