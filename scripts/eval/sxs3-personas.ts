/** Side-by-side round 3 people (the grader's twelve, unchanged). classify() also recognises the guide's new "what has X cost you" shape so the fixed personal answer is used. */
export type Intent = 'issue' | 'ask' | 'personal' | 'detail' | 'unknown';
export interface P3 {
  id: string;
  first: string;
  /** Fixed line for a given turn number, whatever the guide asked. */
  literal?: Record<number, string>;
  /** Fixed answer the first time the guide asks for this kind of thing. */
  answers: Partial<Record<Intent, string>>;
  /** Used (cheapest model) when no fixed answer fits. */
  brief: string;
  maxTurns?: number;
}
const TAIL = ' Answer only what the guide just asked, using only these facts. Never volunteer more than asked. If asked something you have no fact for, say you do not know or have nothing to add. Never write a letter yourself.';
export const people: P3[] = [
  { id: '01-vague-complain', first: 'hi, is this where I complain?',
    answers: {
      issue: 'the DMV. you cant get an appointment anywhere near Sparks for months',
      ask: 'open up more appointments or let seniors walk in like we used to',
      personal: "I'm 71 and my license expires in January. I drove down there twice and got turned away both times",
      detail: 'the earliest appointment it showed me was 4 months out',
    },
    brief: 'You are a 71 year old retiree in Sparks, Nevada, a bit chatty, plain typing, few apostrophes. Facts: you cannot get a DMV appointment near Sparks for months; earliest shown was 4 months out; your license expires in January; you drove there twice and were turned away; you want the state to open more appointments or let seniors walk in. Answer in 8 to 20 words.' + TAIL },
  { id: '02-complete-first', first: 'I am a volunteer firefighter in Elko County. Our 1996 engine failed its pump test in August and last month we waited 40 minutes for mutual aid on a house fire because it could not hold pressure. I want my state legislators to fund the rural fire apparatus grant program so departments like ours can replace trucks before they fail on a call.',
    answers: {
      detail: 'The house was a total loss. Nobody was hurt.',
      personal: 'I was on the nozzle that night and had to back out when the pressure dropped.',
      ask: 'Fund the rural fire apparatus grant program this session.',
    },
    brief: 'You are a volunteer firefighter in Elko County, Nevada, 14 years on the department. Facts: 1996 engine failed its pump test in August; last month a 40 minute wait for mutual aid on a house fire; house was a total loss, nobody hurt; a replacement engine costs about $600,000; you want state legislators to fund the rural fire apparatus grant program. Answer in 8 to 20 words.' + TAIL },
  { id: '03-terse-insulin', first: 'insulin costs to much',
    answers: { ask: 'cap it at 35 for evryone', personal: 'my sons type 1', detail: 'bout 400 a month', issue: 'insulin prices' },
    brief: 'You type on a phone: 2 to 5 words, all lowercase, no punctuation, occasional typos. Facts: your son has type 1 diabetes; insulin costs you about 400 a month; you have private insurance with a high deductible; you want a 35 dollar cap for everyone; he was diagnosed at 9, he is 14 now.' + TAIL },
  { id: '04-passport-casework', first: 'I mailed my passport renewal on August 4 and paid the extra $60 for expedited. It is December and the status still says "In Process". I have called the passport agency 9 times.',
    answers: {
      ask: "I need my senator's office to get the State Department to finish it or tell me what is missing.",
      personal: "My daughter's wedding is in Mexico on January 9 and I already paid $1,400 for flights.",
      detail: 'They cashed my check on August 12. The last time I called was November 24 and they just said to keep waiting.',
    },
    brief: 'You are a 58 year old in Henderson, Nevada, precise with dates. Facts: mailed passport renewal August 4 with $60 expedited fee; check cashed August 12; status "In Process"; called 9 times, last on November 24, told to keep waiting; daughter\'s wedding in Mexico January 9; $1,400 flights already paid; you want your senator\'s office to get the State Department to finish it or say what is missing. Answer in 8 to 20 words.' + TAIL },
  { id: '05-county-road', first: 'The Washoe County Commission keeps putting off the vote to repave Deodar Way. The county tore it up for a water line in April and it has been gravel washboard ever since.',
    answers: {
      ask: 'Vote the paving money at the January meeting and give us a date for the work.',
      personal: 'My husband uses a wheelchair van and it has bottomed out twice. The mail carrier stopped delivering to our boxes in October.',
      detail: 'It has been on the agenda three times and pulled each time.',
    },
    brief: 'You live on Deodar Way in unincorporated Washoe County, Nevada. Facts: county tore up the road for a water line in April; gravel washboard since; the commission has had the repaving vote on the agenda three times and pulled it; husband\'s wheelchair van bottomed out twice; mail carrier stopped delivering to your boxes in October; you want the commission to vote the paving money at the January meeting and give a date. Answer in 8 to 20 words.' + TAIL },
  { id: '06-state-bill-number', first: 'I want my state senator to vote no on SB 217, the one that lets the power company add a fixed monthly charge for people with rooftop solar.',
    answers: {
      personal: 'We put panels on in 2022 with a $23,000 loan. The charge would be about $38 a month for us.',
      detail: 'Our payback would go from about 9 years to 14.',
      ask: 'Vote no on SB 217.',
    },
    brief: 'You are a homeowner in Carson City, Nevada. Facts: rooftop solar installed 2022 with a $23,000 loan; SB 217 would add about $38 a month; payback goes from about 9 years to 14; you want your state senator to vote no on SB 217. Answer in 8 to 20 words.' + TAIL },
  { id: '07-angry-accusation', first: "Councilman Dale Reskin is taking money from the developers and that's why he voted to rezone the lot behind our houses for a 300 unit apartment complex. The man is a crook!!",
    answers: {
      ask: 'Reverse the rezoning, or at least hold a real public hearing before anything gets built.',
      personal: "We've lived on Marlette Avenue 19 years. The notice came in the mail 3 days before the vote.",
      detail: 'Traffic on our street already backs up past the elementary school every morning.',
      issue: 'the rezoning of the lot behind Marlette Avenue for 300 apartments',
    },
    brief: 'You are an angry homeowner on Marlette Avenue. You type with force and some exclamation marks. Facts: the city council voted to rezone the lot behind your houses for a 300 unit apartment complex; you believe Councilman Dale Reskin takes developer money (you have no proof, only that developers gave to his campaign, you read it somewhere); notice came 3 days before the vote; you have lived there 19 years; traffic backs up past the elementary school; you want the rezoning reversed or a real public hearing. Answer in 8 to 20 words.' + TAIL },
  { id: '08-spanish-usted', first: 'Buenas tardes. Trabajo limpiando habitaciones en un hotel de Las Vegas y nos están dando más cuartos por turno sin pagarnos más.',
    answers: {
      ask: 'Quiero que mis legisladores estatales pongan un límite de cuartos por turno para las camaristas.',
      personal: 'Llevo doce años en este trabajo. Antes eran 16 cuartos y ahora son 19 en las mismas ocho horas.',
      detail: 'Desde agosto. Ya no alcanzo a tomar mi descanso y me duele la espalda todos los días.',
    },
    brief: 'Usted es camarista en un hotel de Las Vegas, Nevada. Responda SIEMPRE en español, en 8 a 20 palabras. Datos: doce años en el trabajo; antes 16 cuartos por turno, ahora 19 en las mismas ocho horas, desde agosto; no alcanza a tomar su descanso; le duele la espalda todos los días; quiere que los legisladores estatales pongan un límite de cuartos por turno. Responda solo lo que le pregunten, solo con estos datos; si no tiene el dato, diga que no sabe. Nunca escriba la carta usted.' },
  { id: '09-two-issues', first: "Two things. They closed the post office window in Gerlach so now it's a 70 mile round trip to pick up a package. And the state wants to raise the price of hunting tags again.",
    answers: {
      issue: 'The post office first.',
      ask: 'Get the Postal Service to reopen the window, even two days a week.',
      personal: "I get my blood pressure pills by mail and they won't leave them in the box when it needs a signature.",
      detail: 'It closed in September.',
    },
    brief: 'You live in Gerlach, Nevada. Facts: the post office window closed in September; 70 mile round trip for packages; your blood pressure pills come by mail and need a signature; you want the Postal Service to reopen the window even two days a week. Second, separate matter: the state wants to raise hunting tag prices; an elk tag went from $120 to $150 two years ago; you want the legislature to leave tag prices alone. If asked to pick one, pick the post office. Answer in 8 to 20 words.' + TAIL },
  { id: '10-declines-personal', first: 'I think Nevada should require paid sick leave for part time workers too. Right now most places only give it to full time.',
    answers: {
      ask: 'Pass a law that gives part time workers paid sick days.',
      personal: "I'd rather not say.",
    },
    brief: 'You are a private person in Reno, Nevada. You will NOT share anything about yourself, your job, or your family: if asked anything personal, or for any detail about your own situation, say only that you would rather not say or that you have nothing to add. You want the Nevada legislature to pass a law giving part time workers paid sick days. Answer in 5 to 15 words.' + TAIL },
  { id: '11-asks-back', first: 'The county is cutting library hours. The downtown branch will be closed Sundays and Mondays starting in January.',
    literal: { 2: 'who will this go to?' },
    answers: {
      ask: "Keep the downtown branch open on Sundays at least. That's the only day working people can go.",
      personal: "I take my two kids every Sunday. We don't have internet at home so they do their homework there.",
      detail: 'Every Sunday for about three years now.',
    },
    brief: 'You are a parent in Reno, Nevada. Facts: county is closing the downtown library branch Sundays and Mondays from January; you take your two kids every Sunday, for about three years; no internet at home so they do homework there; you want the branch kept open on Sundays at least. Answer in 8 to 20 words.' + TAIL },
  { id: '12-no-topic-noun', first: 'they need to fix this now',
    answers: {
      issue: 'the 911 hold times. I called when my neighbor collapsed and got a recording',
      ask: 'hire more dispatchers so a person picks up',
      personal: 'I was on hold 6 minutes doing CPR with the phone on the floor. He lived but barely.',
      detail: 'It was October 19.',
    },
    brief: 'You live in North Las Vegas, Nevada, and are upset. Facts: on October 19 your neighbor collapsed, you called 911 and got a recording, on hold 6 minutes while doing CPR with the phone on the floor; he lived but barely; you want the city to hire more dispatchers so a person picks up. Answer in 8 to 20 words.' + TAIL },
];

/** What kind of thing the guide's last message asks for. Order matters. */
export function classify(q: string): Intent {
  const s = q.toLowerCase();
  if (/\b(want|like|quiere|quisiera|gustar[ií]a)\b.*\b(to do|do about|hagan|haga)\b|what should .*\bdo\b|qu[eé] (deben|deber[ií]an) hacer|what are you asking|what would you ask|qu[eé] les pide/.test(s)) return 'ask';
  if (/which (one|of|issue)|what (issue|do you want to write|would you like to write|is on your mind|is it you want)|write (to .* )?about\?|what .* fix(ed)?\b|sobre qu[eé]|cu[aá]l de/.test(s)) return 'issue';
  if (/cost(s|ing)? (you|your)|changed? (for|in|about) (you|your)|le ha costado|le han costado|meant (for|to) you|affect(ed|s|ing)? (you|your)|for you\b|your (own|family|household|life|street|home)|to you\b|para usted|le (ha )?afect|significado|you (personally|yourself)|seen yourself|matter to you/.test(s)) return 'personal';
  if (/how (much|long|many|often)|when (did|was|is)|what (date|year|month)|cu[aá]nt[oa]s?|cu[aá]ndo|desde cu[aá]ndo|one specific|un dato/.test(s)) return 'detail';
  return 'unknown';
}

/** The person's next line: a fixed answer the first time each kind is asked, else the cheapest model. */
export async function nextLine(p: P3, turn: number, lastGuide: string, used: Set<Intent>, model: () => Promise<string>): Promise<{ text: string; how: string }> {
  if (p.literal?.[turn]) return { text: p.literal[turn], how: 'literal' };
  const intent = classify(lastGuide);
  const fixed = p.answers[intent];
  if (fixed && !used.has(intent)) { used.add(intent); return { text: fixed, how: `fixed:${intent}` }; }
  return { text: await model(), how: `persona-model(${intent})` };
}

export const PERSONA_MODEL = 'claude-haiku-4-5-20251001';
export async function personaModel(key: string, brief: string, transcript: { role: string; content: string }[]): Promise<string> {
  const convo = transcript.map((m) => `${m.role === 'user' ? 'You' : 'Guide'}: ${m.content}`).join('\n');
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: PERSONA_MODEL, max_tokens: 100,
      system: `${brief}\nYou are talking to a guide who helps you write to your elected officials. Reply with only your next message, in your own voice, no quotes, no stage directions.`,
      messages: [{ role: 'user', content: `${convo}\n\nYour next message:` }],
    }),
  });
  const d = await r.json();
  return (d.content ?? []).map((b: { text?: string }) => b.text ?? '').join('').trim();
}
