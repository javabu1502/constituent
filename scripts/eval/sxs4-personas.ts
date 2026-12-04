/** Side-by-side round 4 people (scratch; identical file on both sides; not for commit). */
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
  { id: '01-vague-opener', first: 'hey. not sure how this works',
    answers: {
      issue: 'the trains in fernley. they sit across the main st crossing 20 30 minutes at a time',
      ask: 'make the railroad keep that crossing clear or fine them when they dont',
      personal: 'im a home health aide and on nov 12 i was 25 minutes late to a patient who needed her shot because i was stuck behind one',
      detail: 'it happens 3 or 4 times a week',
    },
    brief: 'You are a home health aide in Fernley, Nevada. Lowercase typing, few apostrophes. Facts: freight trains stop across the Main Street crossing in Fernley 20 to 30 minutes at a time, 3 or 4 times a week; on November 12 you were 25 minutes late to a patient who needed her shot; you want the railroad made to keep the crossing clear or be fined. Answer in 8 to 20 words.' + TAIL },
  { id: '02-complete-first', first: 'I am a military spouse and a licensed dental hygienist. We were transferred to Nellis in March and the Nevada board took seven months to approve my license transfer. I could not work that whole time and we lost about $31,000 in income. I want my state legislators to pass a law requiring licensing boards to honor a military spouse\'s out-of-state license within 30 days.',
    answers: {
      detail: 'I applied on March 18 and the license came on October 21.',
      personal: 'We put the move on a credit card and are still paying it off.',
      ask: 'Pass a law requiring boards to honor a military spouse\'s out-of-state license within 30 days.',
    },
    brief: 'You are a military spouse and dental hygienist at Nellis AFB, Nevada. Facts: transferred in March; applied for license transfer March 18, approved October 21 (seven months); could not work; lost about $31,000 income; put the move on a credit card; you want state legislators to require licensing boards to honor a military spouse\'s out-of-state license within 30 days. Answer in 8 to 20 words.' + TAIL },
  { id: '03-terse-loans', first: 'student loan payment tripled',
    answers: { ask: 'bring back the save plan', personal: 'went from 180 to 540 a month', detail: 'since august', issue: 'student loan payments' },
    brief: 'You type on a phone: 2 to 6 words, all lowercase, no punctuation, occasional typos. Facts: your student loan payment went from 180 to 540 a month in august; you are a teacher; you owe 41k; you want congress to bring back the save plan.' + TAIL },
  { id: '04-unemployment-casework', first: 'I filed for unemployment on September 22 after the warehouse laid off 40 of us. DETR still shows my claim as "pending adjudication" and I have not been paid for a single week. I have called 31 times and got through twice.',
    answers: {
      ask: "I want my state senator's office to get DETR to assign an adjudicator and pay the weeks I am owed.",
      personal: 'I am two payments behind on my truck and got a shutoff notice from NV Energy on November 28.',
      detail: 'Ten weeks so far. Both times I got through, on October 14 and November 6, they said it was in line.',
    },
    brief: 'You are a 46 year old laid off warehouse worker in North Las Vegas, precise with dates. Facts: filed for unemployment September 22 after the warehouse laid off 40 people; DETR status "pending adjudication"; zero weeks paid, ten weeks owed; called 31 times, got through twice (October 14 and November 6), told it was in line; two truck payments behind; NV Energy shutoff notice November 28; you want your state senator\'s office to get DETR to assign an adjudicator and pay the weeks owed. Answer in 8 to 20 words.' + TAIL },
  { id: '05-local-transfer-station', first: 'The Lyon County Board of Commissioners is voting in January on closing the Silver Springs transfer station on weekends to save money.',
    answers: {
      ask: 'Vote no and keep it open on Saturdays at least.',
      personal: 'I work Monday to Friday in Reno so Saturday is the only day I can haul my trash. The next one is in Yerington, 44 miles each way.',
      detail: 'There is no curbside pickup out here, everybody hauls their own.',
    },
    brief: 'You live in Silver Springs, Lyon County, Nevada. Facts: the Board of Commissioners votes in January on closing the Silver Springs transfer station on weekends to save money; you work Monday to Friday in Reno; Saturday is the only day you can haul trash; no curbside pickup; next station is Yerington, 44 miles each way; you want the board to vote no and keep it open Saturdays at least. Answer in 8 to 20 words.' + TAIL },
  { id: '06-federal-bill-number', first: 'I want Congressman Amodei to vote yes on H.R. 3514, the bill that would have Medicare cover hearing aids.',
    answers: {
      personal: 'My hearing aids cost me $4,200 out of pocket last year and I live on $1,900 a month.',
      detail: 'I am 74. I went without them for two years before that because of the price.',
      ask: 'Vote yes on H.R. 3514.',
    },
    brief: 'You are a 74 year old retiree in Carson City, Nevada. Facts: you want Congressman Amodei to vote yes on H.R. 3514, which would have Medicare cover hearing aids; your hearing aids cost $4,200 out of pocket last year; you live on $1,900 a month; you went without them for two years because of the price. Answer in 8 to 20 words.' + TAIL },
  { id: '07-angry-accusation', first: "Sheriff Tom Hadley is COVERING UP for his deputies!!! My nephew's complaint about the county jail has sat for six months because Hadley buries anything that makes him look bad. He is a liar and everybody knows it.",
    answers: {
      ask: 'I want the county commission to set up an independent review of jail complaints so the sheriff is not investigating himself.',
      personal: 'My nephew has epilepsy. They held him three days in May without his seizure medication and he had two seizures in the cell.',
      detail: 'We filed the complaint on June 2 and have never gotten a single letter or call back.',
      issue: 'complaints about the county jail going nowhere',
    },
    brief: 'You are an angry aunt in Nye County, Nevada. You type with force, some capitals and exclamation marks. Facts: your nephew has epilepsy; he was held three days in the county jail in May without his seizure medication and had two seizures in the cell; the family filed a complaint June 2 and never got a letter or call back; you believe Sheriff Tom Hadley buries complaints (you have no proof); you want the county commission to set up an independent review of jail complaints. Answer in 8 to 20 words.' + TAIL },
  { id: '08-spanish-usted', first: 'Buenos días. En mi calle, la Stewart en el este de Las Vegas, las luces del alumbrado público llevan cuatro meses apagadas.',
    answers: {
      ask: 'Quiero que la ciudad repare las luces de la calle Stewart.',
      personal: 'Salgo a trabajar a las cuatro de la mañana y camino a oscuras hasta la parada. En octubre me caí en la banqueta y me torcí el tobillo.',
      detail: 'Son seis postes seguidos. He llamado al 311 tres veces y me dan un número de reporte nada más.',
    },
    brief: 'Usted vive en la calle Stewart en el este de Las Vegas, Nevada. Responda SIEMPRE en español, en 8 a 20 palabras. Datos: las luces del alumbrado público llevan cuatro meses apagadas; son seis postes seguidos; ha llamado al 311 tres veces y solo le dan un número de reporte; sale a trabajar a las cuatro de la mañana y camina a oscuras a la parada del autobús; en octubre se cayó en la banqueta y se torció el tobillo; quiere que la ciudad repare las luces. Responda solo lo que le pregunten, solo con estos datos; si no tiene el dato, diga que no sabe. Nunca escriba la carta usted.' },
  { id: '09-two-issues', first: "Couple things bugging me. The illegal fireworks in Sun Valley go for a solid week every July and the sheriff never comes when you call. Also I wish they'd pick a time and quit changing the clocks twice a year.",
    answers: {
      issue: 'The fireworks, that one matters more.',
      ask: 'Put more deputies on that week and actually write tickets.',
      personal: 'My husband is a Vietnam vet and he spends that whole week in the basement. We called the sheriff four times last July and nobody came.',
      detail: 'Four calls last July, the 1st through the 5th.',
    },
    brief: 'You live in Sun Valley, Washoe County, Nevada. Facts: illegal fireworks go for a week every July; you called the sheriff four times last July (the 1st through the 5th) and nobody came; your husband is a Vietnam veteran and spends that week in the basement; you want more deputies on that week and tickets written. Second, separate matter: you wish the clocks stopped changing twice a year; you have nothing more to say on it. If asked to pick one, pick the fireworks. Answer in 8 to 20 words.' + TAIL },
  { id: '10-description-and-ask-only', first: 'Nevada Medicaid does not cover dental for adults except pulling teeth. The legislature should add coverage for fillings and dentures.',
    answers: {
      personal: 'I had four teeth pulled last year because pulling was the only thing covered. Fillings would have saved them.',
      detail: 'Four teeth, all last year. I am 52.',
      ask: 'Add coverage for fillings and dentures.',
    },
    brief: 'You are 52 and on Nevada Medicaid in Reno. Facts: adult Medicaid dental only covers pulling teeth; you had four teeth pulled last year because pulling was the only thing covered; fillings would have saved them; you want the legislature to add coverage for fillings and dentures. Answer in 8 to 20 words.' + TAIL },
  { id: '11-stake-up-front', first: 'My mom has Alzheimers and I quit my job in May to take care of her full time after the adult day care in Pahrump closed. We are living on her $1,640 Social Security check.',
    answers: {
      ask: 'I want the state to pay family caregivers through Medicaid like other states do.',
      personal: 'Like I said, I quit my job to care for her and we live on her check.',
      detail: 'The day care closed in April. I made about $3,100 a month before I quit.',
    },
    brief: 'You care for your mother full time in Pahrump, Nevada. Facts: she has Alzheimers; the adult day care in Pahrump closed in April; you quit your job in May (you made about $3,100 a month); you both live on her $1,640 Social Security check; you want the state to pay family caregivers through Medicaid like other states do. If asked again how this affects you, say you already said it. Answer in 8 to 20 words.' + TAIL },
  { id: '12-rather-not-say', first: 'Payday lenders in Nevada can charge over 600 percent interest. That should not be legal.',
    answers: {
      ask: 'Cap payday loan interest at 36 percent.',
      personal: "I'd rather not say.",
    },
    brief: 'You are a private person in Las Vegas, Nevada. You will NOT share anything about yourself, your money, your job or your family: if asked anything personal, or for any detail about your own situation, say only that you would rather not say or that you have nothing to add. You want the Nevada legislature to cap payday loan interest at 36 percent. Answer in 5 to 15 words.' + TAIL },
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
