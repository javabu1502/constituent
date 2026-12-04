/**
 * What in a teller's last answer a follow-up question can be about: a thing
 * (the infant room, the background check), a person (your sister, your
 * manager) or a counted group (the eleven places, the eight babies), as a
 * short noun phrase in their own words. Pure code, no model.
 *
 * The story guide follows the newest thing they said that no earlier guide
 * question already holds, so a question is never about something already
 * asked and a terse teller always has something to be asked about.
 */
import { contentStems, discloses, ES_STOP, STOP, sentences, stem, type Lang, type State } from './guide-engine';

const DET_EN: Record<string, string> = { the: 'the', a: 'the', an: 'the', this: 'the', that: 'the', these: 'the', those: 'the', my: 'your', our: 'your', their: 'their', his: 'his', her: 'her' };
const DET_ES: Record<string, string> = { el: 'el', la: 'la', los: 'los', las: 'las', un: 'el', una: 'la', mi: 'su', mis: 'sus', su: 'su', sus: 'sus', nuestro: 'su', nuestra: 'su', nuestros: 'sus', nuestras: 'sus' };

const NUMBER_WORDS = new Set('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty hundred dos tres cuatro cinco seis siete ocho nueve diez once doce quince veinte treinta'.split(' '));

/** Not things to follow: units of time and money, vague nouns, the story's own frame. */
const GENERIC = new Set(
  (
  'none nobody nothing empty only own salary sueldo salario income ingreso ingresos wage wages paycheck pay paychecks least most leaving full exact total whole entire same actual regular certain real huge tiny little rest bunch type amount number numbers average maximum minimum ' +
  'time times day days week weeks month months year years hour hours minute minutes night morning way ways thing things lot lots while moment point end part kind sort bit one ones situation reason notice money dollar dollars cent cents percent half rest same other others first last next date january february march april may june july august september october november december spring summer fall winter ' +
    'vez veces dia dias semana semanas mes meses ano anos hora horas manera cosa cosas parte momento dinero dolar dolares aviso mitad resto'
  ).split(' '),
);
const FILLER = new Set(
  (
  'down up out off over back away there here near again still too also just only now then today later soon once yet even ever never always already because but while when where which who whom whose not never however though although very really quite pretty much many some any every each all both few several most more less than into onto upon through across along around between without within toward towards ' +
    'went got had made took came gave said told asked called paid left lost found felt knew thought wanted needed tried started stopped closed opened moved quit cut raised cost costs pay pays make makes take takes get gets give gives help helps need needs want wants live lives work works go goes come comes run runs ' +
    'ahora ayer hoy luego siempre nunca todavia ya tambien solo muy mucho mucha muchos muchas pero porque cuando donde'
  ).split(' '),
);
const FIRST = /^(i|me|my|mine|we|us|our|you|your|he|she|it|they|them|yo|nos|mi|tu|su)$/;

/** First words of a compound noun ("infant room", "background check", "home health aide"): the next word may join them. */
const COMPOUND = new Set('infant baby toddler day child care home health background work school front emergency medical grocery dental part full summer after before warehouse hospital city state county staff pay wage food bus gas rent job waiting wait'.split(' '));

const isNounish = (w: string, es: boolean): boolean => {
  const t = w.toLowerCase();
  if (/['’]/.test(t) || t.length < 3 || /^\d/.test(t) || NUMBER_WORDS.has(t) || /^(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-/.test(t)) return false;
  // A name or a place ("Reno", "Sparks") is not a thing to follow.
  if (/^[A-ZÁÉÍÓÚÑ]/.test(w)) return false;
  if (STOP.has(t) || ES_STOP.has(t) || FILLER.has(t) || FIRST.test(t)) return false;
  if (/ly$/.test(t) && !es) return false;
  if (es && /(ó|aba|aban|ando|iendo|aron|ieron)$/.test(t) || /^(ten[ií]an?|hac[ií]an?|hab[ií]an?|sab[ií]an?|pod[ií]an?|quer[ií]an?|viv[ií]an?|dec[ií]an?|ven[ií]an?)$/.test(t)) return false;
  if (!es && /^[a-z]{3,}ing$/.test(t) && !/^(building|morning|evening|parking|housing|training|meeting|funding|ceiling|spring|during)$/.test(t)) return false;
  return !/^[a-z]{4,}ed$/.test(t) || /^(bed|shed|need)$/.test(t);
};

const words = (sentence: string): string[] => sentence.match(/[\p{L}\p{N}$][\p{L}\p{N}'’.$,-]*/gu)?.map((w) => w.replace(/[.,'’-]+$/, '').replace(/['’]s$/i, '')) ?? [];

const PREP = new Set('in at with from for about on into during after before of'.split(' '));
const VERBISH = new Set('starts means works lives comes looks asks tells gives puts sees leaves feels stays tries turns pays costs gets makes takes wants needs keeps says helps goes sits runs hires closes opens calls waits'.split(' '));
const QUANT = new Set('more fewer less any some no all many several few both'.split(' '));

/**
 * The noun phrases in a text that a question could be about, in the person's language: "your infant room", "your sister", "the eleven places".
 * Ranked: things they own or name ("our", "my", "the", a number) first, then "a ..." things, then bare nouns after a quantity or a
 * preposition ("more slots", "in home care") and bare plurals.
 */
export function anchorsIn(text: string, lang: Lang): string[] {
  const es = lang === 'es';
  const DET = es ? DET_ES : DET_EN;
  const tiers: string[][] = [[], [], []];
  const seen = new Set<string>();
  const push = (tier: number, phrase: string, head: string) => {
    const h = head.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (GENERIC.has(h)) return;
    const key = stem(h);
    if (seen.has(key)) return;
    seen.add(key);
    tiers[tier].push(phrase);
  };
  /** The words after position i that form one noun phrase: one word, or a compound ("home health aide"). */
  const nounAfter = (toks: string[], i: number): string[] => {
    const take: string[] = [];
    for (let j = i + 1; j < toks.length && take.length < 3; j++) {
      if (!isNounish(toks[j], es) || (j === i + 1 && VERBISH.has(toks[j].toLowerCase()))) break;
      take.push(toks[j].toLowerCase());
      // One word is the thing; a further word joins it only when the one before is a compound's first word.
      if (es || !COMPOUND.has(toks[j].toLowerCase())) break;
    }
    return take;
  };
  for (const sentence of text.split(/(?<=[.!?;])\s+|\n+/)) {
    const toks = words(sentence);
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i].toLowerCase();
      const isNum = /^\d[\d,.]*$/.test(t) || NUMBER_WORDS.has(t);
      const det = DET[t];
      if (det || isNum) {
        // "I am not a parent": what they say they are not is nothing to follow.
        if (/^(not|no|never|nor|nunca|ni)$/i.test(toks[i - 1] ?? '')) continue;
        const take = nounAfter(toks, i);
        if (!take.length || (isNum && GENERIC.has(take[0]))) continue;
        const lead = isNum ? `${es ? 'los' : 'the'} ${t}` : det!;
        push(/^(a|an|un|una)$/.test(t) ? 1 : 0, `${lead} ${take.join(' ')}`, take[take.length - 1]);
      } else if (QUANT.has(t) || PREP.has(t)) {
        const take = nounAfter(toks, i);
        if (take.length) push(2, `${es ? 'los' : 'the'} ${take.join(' ')}`.replace(/^the ((?:[a-z]+ )*[a-z]+s)$/, 'the $1'), take[take.length - 1]);
      }
    }
    // Bare plurals ("slots", "waitlists"): things said without a determiner.
    for (const w of toks) {
      const t = w.toLowerCase();
      if (/^[a-z]{5,}s$/.test(t) && !es && isNounish(w, es) && !VERBISH.has(t) && !/(ss|us|is)$/.test(t)) push(2, `the ${t}`, t);
    }
  }
  return tiers.flat();
}

/** The people and the work in a story say the most: they are followed first. */
const PEOPLE_WORK = /\b(sister|brother|mother|father|mom|dad|husband|wife|grand\w+|aunt|uncle|cousin|friend|neighbor|manager|boss|employer|job|work|supervisor|coworkers?|families|family|parents?|babies|baby|clients?|patients?|students?|teachers?|staff|workers?|hermana|hermano|madre|padre|esposo|esposa|jefe|trabajo|empleo|familias?|beb[eé]s|clientes?)\b/i;
const rank = (list: string[]): string[] => [...list.filter((a) => PEOPLE_WORK.test(a)), ...list.filter((a) => !PEOPLE_WORK.test(a))];

/** Whether an earlier guide question already holds the thing the phrase names (its head noun). */
const usedIn = (phrase: string, askedStems: Set<string>): boolean => {
  const head = contentStems(phrase.split(' ').pop()!)[0];
  return !!head && askedStems.has(head);
};

/**
 * The things to follow: `fresh` are in their last answer, not in any earlier one and not in an earlier guide question;
 * `recent` adds the same from the two answers before it (then any earlier one), newest first. The campaign's own subject is never an anchor.
 */
export function storyAnchors(s: State, subject: string | null, lang: Lang): { fresh: string[]; recent: string[] } {
  if (!s.answers.length) return { fresh: [], recent: [] };
  const askedStems = new Set(contentStems(s.asked.filter((a) => !a.synthetic).map((a) => a.text).join(' ')));
  const subj = new Set(contentStems(subject ?? ''));
  // The sentence that discloses a hardship is never something to follow (and never names a person to ask about).
  const clean = (text: string): string => sentences(text).filter((x) => !discloses(x)).join(' ');
  const usable = (text: string): string[] =>
    rank(anchorsIn(clean(text), lang)).filter((a) => {
      const st = contentStems(a);
      return !usedIn(a, askedStems) && !(st.length > 0 && subj.size > 0 && st.every((w) => subj.has(w)));
    });
  const last = s.answers[s.answers.length - 1];
  const before = new Set(contentStems(s.answers.slice(0, -1).join(' ')));
  const fresh = usable(last).filter((a) => !before.has(contentStems(a.split(' ').pop()!)[0]));
  const older = [...s.answers.slice(0, -1)].reverse().flatMap(usable);
  const recent = [...new Set([...usable(last), ...older])];
  return { fresh, recent };
}
