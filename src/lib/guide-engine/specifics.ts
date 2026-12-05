/**
 * `specificsIn`: the one deterministic extractor of what a person stated:
 * numbers, amounts, durations, counts, dates, relations, roles and places.
 * Serves the stated-fact check (Q3), the hand-off floors (H5) and the
 * "volunteered" detectors (H6). No model.
 */
import type { Slot, Specifics } from './types';

const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
  dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
};

/** Numbers as digit strings. "$10,000", "10k" and "10,000 dollars" are all "10000"; number words count except "one" used as a pronoun. */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  const t = text.replace(/\$?(\d[\d,]*(?:\.\d+)?)\s?k\b/gi, (_m, d: string) => ` ${Math.round(parseFloat(d.replace(/,/g, '')) * 1000)} `);
  for (const m of t.match(/\d[\d,]*(?:\.\d+)?/g) ?? []) {
    const n = m.replace(/,/g, '').replace(/\.$/, '');
    if (n) out.add(n);
  }
  const words = t.toLowerCase().match(/[a-záéíóú]+/g) ?? [];
  words.forEach((w, i) => {
    if (!(w in NUM_WORDS)) return;
    const next = words[i + 1] ?? '';
    const prev = words[i - 1] ?? '';
    if (w === 'one' && (/^(of|who|another|more|day|time|thing)$/.test(next) || /^(no|any|every|some|the|this|that|each)$/.test(prev))) return;
    out.add(String(NUM_WORDS[w]));
  });
  return out;
}

/** Relations the person can name ("my father", "mi mamá"). Shared with the detectors and the generator. */
export const RELATIONS =
  'father|mother|dad|mom|mum|son|daughter|husband|wife|brother|sister|grandson|granddaughter|grandmother|grandfather|grandma|grandpa|aunt|uncle|cousin|partner|friend|neighbor|neighbour|coworker|co-worker|boss|teacher|kid|kids|child|children|baby|parents?|spouse|family|students?|patients?|' +
  'padre|madre|papá|mamá|papa|mama|hij[oa]s?|esposo|esposa|hermano|hermana|abuel[oa]|vecin[oa]|t[ií]o|t[ií]a|primo|prima|amig[oa]|familia|nieto|nieta';
/** A word end that also works after an accented letter (\\b does not: "mamá"). */
export const WORD_END = '(?![\\p{L}])';
const REL_AFTER_POSSESSIVE = new RegExp(`\\b(?:my|our|mi|mis|nuestr[oa]s?)\\s+(${RELATIONS})${WORD_END}`, 'giu');
const MONTHS = 'january february march april may june july august september october november december enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ');

const NOT_PLACES = new Set([...MONTHS, 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);

const NUM_W = 'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce';
/** "tenía 4 años", "she was 4", "my 4-year-old", "de 4 años": an age, not a stretch of time. */
export const AGE_RE = new RegExp([
  `\\b(?:tenía|tenia|tienen|tenían|tiene|tengo|tenemos|cumplió|cumple|cumplía)\\s+(?:\\d+|${NUM_W})\\s+(?:años?|meses)(?![\\p{L}])(?:\\s+de edad)?`,
  `\\b(?:de|con)\\s+(?:\\d+|${NUM_W})\\s+(?:años?|meses)(?:\\s+de edad)?(?![\\p{L}])`,
  `\\b(?:\\d+|${NUM_W})\\s+años\\s+de edad\\b`,
  `\\b(?:\\d+|${NUM_W})[- ](?:years?|months?)[- ]old\\b`,
  `\\b(?:aged?|turned|turns|turning)\\s+(?:\\d+|${NUM_W})\\b`,
  `\\b(?:was|is|were|am|when (?:he|she|they|i|we) (?:was|were))\\s+(?:\\d+|${NUM_W})\\b(?!\\s+(?:months?|weeks?|days?|hours?|years?|minutes?|times|percent|dollars|bucks)\\b)`,
].join('|'), 'giu');
/** A text with every age phrase taken out, so an age is never read as how long. */
export const withoutAgePhrases = (text: string): string => text.replace(AGE_RE, ' ');

const DUR_RE = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an|un|una|dos|tres|cinco)\s+(months?|years?|weeks?|days?|meses|años?|semanas?|días?)\b|\bfor (a|an) (while|month|year|week)\b|\b(since|desde) [a-záéíóú]*\s?\d{4}\b/gi;
/** Amounts stated loosely: "like 1400 a month", "about 10k a year", "almost all my salary". */
const LOOSE_MONEY_RE = /\b(?:like|about|around|almost|roughly|nearly|over|under|casi|como|unos)\s+(?:\$\d[\d,.]*k?|\d[\d,.]*k\b|\d[\d,.]*\s*(?:a|per|each|every|al|por)\s+(?:month|year|week|day|hour|mes|a[nñ]o|semana|d[ií]a)\b|(?!(?:19|20)\d\d\b)\d{3,}(?:,\d{3})*\b)|\b\d[\d,.]*k?\s*(?:a|per|each|every|al|por)\s+(?:month|year|week|mes|a[nñ]o|semana)\b|\b(?:all|most|half|a third|much) of my (?:salary|pay|paycheck|income|wages|check)\b|\b(?:almost|nearly) (?:all|every(?:thing)?) (?:of )?my (?:salary|pay|paycheck|income|wages)\b|\b(?:todo|casi todo|la mitad de) (?:mi|el) (?:sueldo|salario|ingreso)\b/gi;
const MONEY_RE = /\$\s?\d[\d,]*(?:\.\d+)?k?|\b\d[\d,]*k\b|\b\d[\d,.]*\s?(dollars|bucks|dólares)\b/gi;
const COUNT_RE = /\b(\d[\d,]*|one|two|three|four|five|six|seven|eight|nine|ten|dos|tres|cuatro|cinco|seis)\s+(?!in\b|for\b|of\b|to\b|and\b|the\b|on\b|at\b|per\b|a\b|months?|years?|weeks?|days?|meses|años?|semanas?|días?)([a-záéíóú]+)/gi;
const DATE_RE = new RegExp(`\\b(${MONTHS.join('|')})\\b|\\b(19|20)\\d{2}\\b|\\blast (spring|summer|fall|winter|year|month|week)\\b|\\bthis (year|month|week)\\b|\\beste año\\b|\\bel año pasado\\b`, 'gi');
const ROLE_RE = /\b(?:i am|i'm|i was|soy|era)\s+(?:an?|un|una)\s+([a-záéíóú]+(?:\s(?!(?:on|in|at|for|with|from|of|who|and|to|by|but|that|about|raising|living|working|en|de|con|que|y|para)\b)[a-záéíóú]+)?)|\b(?:works?|worked|trabaja|trabajo)\s+(?:at|for|in|as|en|para|de)\s+(?:the\s+|an?\s+|el\s+|la\s+)?([a-záéíóú]+(?:\s(?:of|de)\s[a-záéíóú]+)?)|\bi (teach|nurse|drive|cook|clean|farm)\b/gi;

const VERB_ROLES: Record<string, string> = { teach: 'teacher', nurse: 'nurse', drive: 'driver', cook: 'cook', clean: 'cleaner', farm: 'farmer' };
const roleNoun = (r: string): string => VERB_ROLES[r] ?? r;

const grab = (re: RegExp, text: string): string[] => [...text.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'))].map((m) => m[0]);

export function specificsIn(text: string): Specifics {
  const durations = grab(DUR_RE, withoutAgePhrases(text));
  const money = [...grab(MONEY_RE, text), ...grab(LOOSE_MONEY_RE, text)];
  const counts = grab(COUNT_RE, text);
  const dates = grab(DATE_RE, text);
  const relations = [...text.matchAll(REL_AFTER_POSSESSIVE)].map((m) => m[1].toLowerCase());
  const roles = [...text.matchAll(ROLE_RE)].map((m) => roleNoun((m[1] ?? m[2] ?? m[3] ?? '').toLowerCase())).filter(Boolean);
  // A bare one-word answer that is not yes, no or maybe is the role they gave: "teacher".
  const bare = text.trim().replace(/[.!]+$/, '');
  if (/^[a-záéíóúñ]{4,}$/i.test(bare) && !/^(yes|nope|maybe|none|nothing|nada|claro|tal vez|quizas)$/i.test(bare) && !roles.length) roles.push(bare.toLowerCase());
  const places = [...text.matchAll(/\b(?:in|at|en|from|near)\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/g)].map((m) => m[1]).filter((p) => !NOT_PLACES.has(p.toLowerCase()));
  const numbers = numbersIn(text);
  const slots = new Set<Slot>();
  if (durations.length) slots.add('how_long');
  if (money.length) slots.add('how_much');
  if (counts.length || (numbers.size && !money.length && !durations.length)) slots.add('how_many');
  if (relations.length) slots.add('who');
  if (dates.length) slots.add('when');
  if (places.length) slots.add('where');
  return { numbers, durations, money, counts, dates, relations, roles, places, slots };
}

/** Specifics that count toward the hand-off floor: numbers and dates. Relations, roles and places are who they are, not a detail. */
export const specificCount = (s: Specifics): number => s.numbers.size + s.dates.length;

/** The latest "my father" style relation across the turns, or null. */
export function relationFrom(turns: ReadonlyArray<string>): string | null {
  let found: string | null = null;
  for (const t of turns) for (const m of t.matchAll(REL_AFTER_POSSESSIVE)) found = m[1].toLowerCase();
  return found;
}
