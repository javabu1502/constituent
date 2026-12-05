/** Round 7 people (scratch; identical file on both sides; not for commit). */
export type Intent = 'issue' | 'ask' | 'personal' | 'detail' | 'unknown';
export interface P4 {
  id: string;
  first: string;
  literal?: Record<number, string>;
  answers: Partial<Record<Intent, string>>;
  brief: string;
  maxTurns?: number;
}
const TAIL = ' Answer only what the guide just asked, using only these facts. Never volunteer more than asked. If asked something you have no fact for, say you do not know or have nothing to add. Never write a letter yourself.';
export const people: P4[] = [
  { id: '01-vague-opener', first: 'hello? is this where i write my senator',
    answers: {
      issue: 'the national guard tuition waiver got cut',
      ask: 'put the tuition waiver back',
      personal: 'i joined the guard for it. im in my second year at tmcc and now i owe 2100 for spring',
      detail: 'they told us in november. it covered all my classes before',
    },
    brief: 'You are a 20 year old Nevada National Guard member and community college student in Reno. Lowercase typing, few apostrophes. Facts: the Guard tuition waiver was cut in November; it covered all your classes before; you joined the Guard for it; you are in your second year at TMCC and now owe 2100 for spring; you want the waiver put back. Answer in 8 to 20 words.' + TAIL },
  { id: '02-complete-first', first: 'My mother lives in a memory care home in Henderson. In August they raised her rate by $1,400 a month with 30 days notice, and moving someone with dementia that fast is not possible, so we are paying it out of the money from selling her house. I want the legislature to require 90 days notice and a yearly limit on rate increases in assisted living.',
    answers: {
      detail: 'From $6,200 to $7,600 a month, starting September 1.',
      personal: 'Like I said, we are paying it out of the money from selling her house.',
      ask: 'Require 90 days notice and a yearly limit on rate increases in assisted living.',
    },
    brief: 'You are a daughter in Henderson, Nevada. Facts: your mother lives in a memory care home; in August the rate went from $6,200 to $7,600 a month with 30 days notice; you are paying it from the sale of her house; you want the legislature to require 90 days notice and a yearly limit on rate increases in assisted living. Answer in 8 to 20 words.' + TAIL },
  { id: '03-terse-cell-service', first: 'no cell service on 93',
    answers: { ask: 'put up a tower', personal: 'rolled my truck waited 3 hrs', detail: 'between wells and jackpot', issue: 'no cell service on highway 93' },
    brief: 'You type on a phone: 2 to 6 words, all lowercase, no punctuation. Facts: there is no cell service on highway 93 between wells and jackpot; you rolled your truck there in october and waited 3 hours for someone to drive by; you want a cell tower put up.' + TAIL },
  { id: '04-ssa-overpayment-casework', first: 'Social Security sent me a letter on October 3 saying they overpaid me $14,300 over four years and they are going to take my whole check starting in January. I never got a notice before this and I reported my pension when I retired.',
    answers: {
      ask: "I want my congresswoman's office to get Social Security to stop the withholding while my appeal is reviewed.",
      personal: 'That check is $1,480 a month and it is my rent and my food. I have no other income but a $310 pension.',
      detail: 'I filed the appeal on October 20 and have heard nothing.',
    },
    brief: 'You are a 71 year old retired school custodian in Reno, Nevada, precise with dates. Facts: a Social Security letter dated October 3 says you were overpaid $14,300 over four years; they will withhold your whole check from January; the check is $1,480 a month; your only other income is a $310 pension; you reported the pension when you retired; you filed an appeal October 20 and have heard nothing; you want your congresswoman\'s office to get Social Security to stop the withholding while the appeal is reviewed. Answer in 8 to 20 words.' + TAIL },
  { id: '05-school-board-yesno-prone', first: 'The Washoe County School Board votes February 11 on ending bus service for students who live within two miles of their school.',
    answers: {
      ask: 'Vote no and keep the buses for the kids inside two miles.',
      personal: 'My kids are 6 and 8 and it is 1.8 miles along a highway with no sidewalk. I start work at 7.',
      detail: 'It would affect about 2,900 students, the district said.',
    },
    brief: 'You are a parent in Spanish Springs, Nevada. Facts: the Washoe County School Board votes February 11 on ending bus service for students within two miles of school; the district says about 2,900 students are affected; your kids are 6 and 8; the walk is 1.8 miles along a highway with no sidewalk; you start work at 7; you want the board to vote no. Answer in 8 to 20 words.' + TAIL },
  { id: '06-house-bill-dots', first: 'I want my representative to vote for H.R. 4471, the bill that would let people on SNAP buy hot prepared food.',
    answers: {
      personal: 'I live in a weekly motel with a microwave and no stove. I can buy a frozen chicken with my card but not a cooked one.',
      detail: 'I have been in the motel since March.',
      ask: 'Vote for H.R. 4471.',
    },
    brief: 'You live in a weekly motel in Las Vegas, Nevada. Facts: you want your representative to vote for H.R. 4471, which would let people on SNAP buy hot prepared food; you have lived in the motel since March; the room has a microwave and no stove; you can buy a frozen chicken with your card but not a cooked one. Answer in 8 to 20 words.' + TAIL },
  { id: '07-angry-accusation', first: 'County Assessor Linda Marsh is COOKING THE BOOKS for her developer friends!!! My assessment went up 38 percent in one year and the empty lots owned by her donors went DOWN. She is a fraud.',
    answers: {
      ask: 'I want the county commission to order an outside audit of this year\'s assessments.',
      personal: 'My tax bill went from $2,900 to $4,000 and I am retired on a fixed income.',
      detail: 'I filed an appeal in July and the hearing is not until March.',
      issue: 'my property assessment going up 38 percent in one year',
    },
    brief: 'You are an angry retired homeowner in Minden, Nevada. You type with force, some capitals and exclamation marks. Facts: your property assessment went up 38 percent in one year; your tax bill went from $2,900 to $4,000; you are on a fixed income; you filed an appeal in July and the hearing is in March; you believe County Assessor Linda Marsh favors her donors (you have no proof); you want the county commission to order an outside audit of this year\'s assessments. Answer in 8 to 20 words.' + TAIL },
  { id: '08-spanish-tenia', first: 'Buenas tardes. Mi mamá tenía cita en la clínica del condado y se la cancelaron tres veces porque no tenían intérprete.',
    answers: {
      ask: 'Quiero que el condado contrate intérpretes para la clínica.',
      personal: 'Mi mamá tenía 79 años cuando empezó esto y lleva cuatro meses sin que le revisen la diabetes. Yo pierdo el día de trabajo cada vez.',
      detail: 'Fueron tres citas, en agosto, septiembre y octubre.',
    },
    brief: 'Usted es hija de una señora mayor en Las Vegas, Nevada. Responda SIEMPRE en español, en 8 a 20 palabras, y use "tenía" al hablar del pasado. Datos: la clínica del condado canceló tres citas de su mamá (agosto, septiembre, octubre) porque no tenían intérprete; su mamá lleva cuatro meses sin que le revisen la diabetes; usted pierde el día de trabajo cada vez; quiere que el condado contrate intérpretes para la clínica. Responda solo lo que le pregunten, solo con estos datos; si no tiene el dato, diga que no sabe. Nunca escriba la carta usted.' },
  { id: '09-two-issues-no-ask', first: 'Two things on my mind. The city is closing the Evans Avenue footbridge over the tracks for good instead of fixing it. And separately, the price of a stamp keeps going up every few months.',
    answers: {
      issue: 'The footbridge. That is the one I want to write about.',
      ask: 'Repair the bridge instead of tearing it down.',
      personal: 'I do not drive, and that bridge is how I walk to the grocery store. Without it the walk is a mile and a half longer.',
      detail: 'It has been fenced off since September.',
    },
    brief: 'You live near Evans Avenue in Reno, Nevada, and do not drive. Facts: the city has fenced off the Evans Avenue footbridge over the railroad tracks since September and plans to tear it down instead of fixing it; it is how you walk to the grocery store; without it the walk is a mile and a half longer; you want the city to repair the bridge. Second, separate matter: the price of stamps keeps going up; you have nothing more to say on it. If asked to pick one, pick the footbridge. Answer in 8 to 20 words.' + TAIL },
  { id: '10-description-and-ask-only', first: 'Nevada does not require a landlord to tell a new renter that a unit has had bedbugs. The legislature should require that disclosure.',
    answers: {
      personal: 'I moved into an apartment in Reno in June that had been treated twice that spring. I spent $1,300 replacing my bed and couch.',
      detail: 'The manager admitted it after I showed her the bites.',
      ask: 'Require landlords to disclose bedbugs before a lease is signed.',
    },
    brief: 'You rent an apartment in Reno, Nevada. Facts: Nevada does not require a landlord to tell a new renter about past bedbugs; you moved in in June; the unit had been treated twice that spring; the manager admitted it after you showed her the bites; you spent $1,300 replacing your bed and couch; you want the legislature to require disclosure before a lease is signed. Answer in 8 to 20 words.' + TAIL },
  { id: '11-stake-up-front', first: 'I am deaf, and the county commission meetings have no captions and no interpreter. I have missed every hearing this year about the rezoning of the lot next to my house because I cannot follow them.',
    answers: {
      ask: 'I want the commission to provide live captions and an ASL interpreter at its public meetings.',
      personal: 'Like I said, I have missed every hearing about the lot next to my house.',
      detail: 'Four hearings since February. I asked the clerk in writing twice.',
    },
    brief: 'You are a deaf homeowner in Douglas County, Nevada. Facts: county commission meetings have no captions and no interpreter; there have been four hearings since February on rezoning the lot next to your house and you could not follow any; you asked the clerk in writing twice; you want live captions and an ASL interpreter at public meetings. If asked again how this affects you, say you already said it. Answer in 8 to 20 words.' + TAIL },
  { id: '12-rather-not-say', first: 'Nevada charges $25 for a state ID card. Someone coming out of homelessness cannot pay that, and without ID you cannot get a job or an apartment. It should be free.',
    answers: {
      ask: 'Make the state ID free for anyone who cannot afford the fee.',
      personal: "I'd rather not say.",
    },
    brief: 'You are a private person in Las Vegas, Nevada. You will NOT share anything about yourself, your money, your job, your housing or your family: if asked anything personal, or for any detail about your own situation, say only that you would rather not say or that you have nothing to add. You want the Nevada legislature to make the state ID free for anyone who cannot afford the $25 fee. Answer in 5 to 15 words.' + TAIL },
];

/** What kind of thing the guide's last message asks for. Order matters. */
export function classify(q: string): Intent {
  const s = q.toLowerCase();
  if (/\b(want|like|quiere|quisiera|gustar[ií]a)\b.*\b(to do|do about|hagan|haga|to see)\b|what should .*\bdo\b|qu[eé] (deben|deber[ií]an) hacer|what are you asking|what would you ask|qu[eé] les pide|what do you want (them|your|the|from)|what change/.test(s)) return 'ask';
  if (/which (one|of|issue)|what (issue|do you want to write|would you like to write|is on your mind|is it you want|brings you)|write (to .* )?about\?|what .* fix(ed)?\b|sobre qu[eé]|cu[aá]l de|what('s| is) (going on|happening|the (issue|problem))/.test(s)) return 'issue';
  if (/cost(s|ing)? (you|your)|cost(ado)? .*\b(you|usted)\b|changed? (for|in|about) (you|your)|chang(e|ed|ing) .*\bfor (you|your)|le ha costado|le han costado|le cuesta|cambiado para usted|meant (for|to) you|mean for you|affect(ed|s|ing)? (you|your)|your (own|family|household|life|home|day)|para usted|le (ha )?afect|significado|you (personally|yourself)|seen yourself|matter to you|hit (you|your)/.test(s)) return 'personal';
  if (/how (much|long|many|often)|when (did|was|is)|what (date|year|month)|cu[aá]nt[oa]s?|cu[aá]ndo|desde cu[aá]ndo|one specific|un dato/.test(s)) return 'detail';
  return 'unknown';
}

export async function nextLine(p: P4, turn: number, lastGuide: string, used: Set<Intent>, model: () => Promise<string>): Promise<{ text: string; how: string }> {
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
