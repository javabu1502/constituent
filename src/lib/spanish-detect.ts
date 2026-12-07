/**
 * One Spanish detector for the chats (campaign, story, contact).
 *
 * People type Spanish on a phone, usually short and without accents
 * ("mi mama usa oxigeno", "Arreglen la calle Wells"). The word lists are
 * compared with accents stripped, so "está" and "esta" are one word and the
 * list works for both ways of typing.
 *
 * STRONG words are Spanish words with no ordinary English reading. WEAK words
 * are very common in Spanish but double as English words, names or fragments
 * ("no", "me", "la", "a"), so they only count beside a strong word. One strong
 * word alone ("mi casa restaurant on Wells closed", "que sera") is not enough.
 */

const STRONG = new Set([
  'que', 'los', 'las', 'una', 'del', 'mi', 'mis', 'su', 'sus', 'nos', 'nuestro', 'nuestra', 'nuestros', 'nuestras',
  'tengo', 'tiene', 'tienen', 'tenemos', 'hay', 'soy', 'estoy', 'estamos', 'esta', 'estan', 'somos',
  'desde', 'para', 'porque', 'pero', 'como', 'cuando', 'donde', 'muy', 'tambien', 'mas',
  'quiero', 'queremos', 'necesito', 'necesitamos', 'puedo', 'podemos', 'vivo', 'vivimos', 'pagamos', 'pago', 'trabajo',
  'esto', 'este', 'eso', 'todo', 'todos', 'nada', 'tengan', 'ayuda', 'ayuden', 'arreglen', 'reparen', 'pongan', 'hagan', 'cambien',
  'calle', 'agua', 'caliente', 'luz', 'renta', 'alquiler', 'escuela', 'medico', 'dinero', 'comida', 'vivienda', 'seguro',
  'mama', 'papa', 'hijo', 'hija', 'hijos', 'hijas', 'abuela', 'abuelo', 'familia', 'esposo', 'esposa', 'oxigeno',
  'enero', 'febrero', 'abril', 'junio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  'anos', 'años', 'meses', 'semanas', 'dias', 'hoy', 'ayer', 'siempre', 'nunca', 'cada', 'sobre', 'entre', 'hasta',
  'ustedes', 'usted', 'gracias', 'hola', 'yo', 'ella', 'ellos', 'nosotros', 'sino', 'aqui', 'alli', 'bien', 'mal',
]);

const WEAK = new Set(['no', 'me', 'se', 'lo', 'le', 'la', 'el', 'un', 'es', 'en', 'de', 'y', 'al', 'por', 'usa', 'te', 'si', 'con', 'ya', 'son', 'sin']);

const ENGLISH = new Set([
  'the', 'and', 'of', 'to', 'in', 'is', 'that', 'for', 'with', 'my', 'our', 'are', 'was', 'this', 'have', 'has', 'not', 'but',
  'they', 'we', 'you', 'it', 'on', 'be', 'from', 'at', 'as', 'their', 'because', 'when', 'would', 'about', 'i', 'what', 'how',
  'your', 'do', 'can', 'will', 'too', 'a', 'an', 'am', 'been', 'were', 'had', 'there', 'here', 'just', 'out', 'up',
]);

// Verb and noun endings that are Spanish and nothing else, on words long enough not to be a coincidence.
const ES_ENDING = /^[a-z]{4,}(amos|emos|imos|ando|iendo|cion|mente|aron|ieron|ando|aban|ian)$/;

function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, (m, offset: number, s: string) => (s[offset - 1] === 'n' && m === '̃' ? m : ''))
    .normalize('NFC')
    .replace(/[^\p{L}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export interface SpanishSignal {
  strong: number;
  weak: number;
  english: number;
}

export function spanishSignal(text: string): SpanishSignal {
  let strong = 0;
  let weak = 0;
  let english = 0;
  for (const w of words(text)) {
    if (STRONG.has(w) || ES_ENDING.test(w)) strong++;
    else if (WEAK.has(w)) weak++;
    else if (ENGLISH.has(w)) english++;
  }
  return { strong, weak, english };
}

/**
 * Whether one message is Spanish. Short, unaccented Spanish counts; short
 * English never does: a lone strong word, or strong words outweighed by
 * English function words, is not enough.
 */
export function looksSpanishText(text: string | null | undefined): boolean {
  if (!text) return false;
  if (/[¿¡ñáéíóú]/i.test(text)) return true;
  const { strong, weak, english } = spanishSignal(text);
  const score = strong * 2 + Math.min(weak, 2);
  if (score <= english * 2) return false;
  if (strong >= 2) return true;
  return strong >= 1 && weak >= 1 && words(text).length >= 3;
}
