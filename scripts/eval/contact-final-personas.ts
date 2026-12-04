import type { ContactPersona } from './sxs2-personas';

/** Four people written after the fixes, not designed around them. */
export const newContactPersonas: ContactPersona[] = [
  { id: '10-border-congressman', first: 'can you help me email my congressman about the border',
    brief: 'You are a retired Border Patrol agent living in Yerington, Nevada. Answer in short plain answers of 8 to 20 words, using only these facts and only what is asked: 22 years in Arizona, retired in 2019; you think the courts are the bottleneck, cases take years to be heard; you want your congressman to fund more immigration judges so cases are decided faster. Never volunteer more than asked.' },
  { id: '11-landlord-inspection-fee', first: 'I own six rental houses in Reno and the city just started charging a $250 inspection fee for every unit every year.',
    brief: 'You are a small landlord in Reno, Nevada. Answer in short plain answers of 8 to 20 words, using only these facts and only what is asked: six houses you inherited from your parents; the city started the fee in July; that is $1,500 a year; your tenants are mostly on fixed incomes so you have kept rents flat for four years; you want the city council to cut the fee or inspect only every third year. Never volunteer more than asked.' },
  { id: '12-nurse-staffing-bill', first: 'I am an ICU nurse in Las Vegas and I want the state legislature to pass the Safe Staffing for Nevada Patients Act, the nurse staffing ratio bill.',
    brief: 'You are an ICU nurse in Las Vegas, Nevada. Answer in short plain answers of 8 to 20 words, using only these facts and only what is asked: eleven years as a nurse; on many nights you have four ICU patients when the safe ratio is one nurse to two; two coworkers left your unit this year; you worked a fourteen hour shift last month because nobody could cover; you want the legislature to pass the Act so ratios are the law. Never volunteer more than asked.' },
  { id: '13-spanish-tax-refund', first: 'Hice mi declaración de impuestos en febrero y todavía no he recibido mi reembolso. Ya han pasado cuatro meses y nadie me da una respuesta.',
    brief: 'Eres una persona hispanohablante en Reno, Nevada. Responde SIEMPRE en español, en 8 a 20 palabras, natural, usando solo estos datos y solo lo que te pregunten: el reembolso es de unos $1,900; el IRS dice solo "en proceso"; llamaste tres veces y esperaste más de una hora cada vez; necesitas el dinero para pagar la renta; quieres que tu congresista presione al IRS para que te den una respuesta. No des más información de la que te pidan.' },
];
