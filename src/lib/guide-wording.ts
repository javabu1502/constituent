/**
 * Wording shared by every guide, as data (owner-approved). A guide definition
 * imports what it uses; the campaign, contact and story guides say these the
 * same way. Client-safe.
 */
import type { Lang } from './guide-engine/types';

/** One sentence in the greeting, before the opening question, saying what a useful answer looks like. */
export const USEFUL_ANSWER: Record<Lang, string> = {
  en: 'Specifics help your officials understand: a number, a date, what you have seen. Share only what you want to.',
  es: 'Los detalles ayudan a sus funcionarios a entender: un número, una fecha, lo que ha visto. Comparta solo lo que quiera.',
};

/** The same sentence for the storytelling guide: who reads a story, not an official. */
export const USEFUL_ANSWER_STORY: Record<Lang, string> = {
  en: 'Specifics help the people who read it: a number, a date, what happened next. Share only what you want to.',
  es: 'Los detalles ayudan a quienes lo lean: un número, una fecha, lo que pasó después. Comparta solo lo que quiera.',
};

/** Opens the last question, when code knows no question can follow it. */
export const LAST_QUESTION: Record<Lang, string> = { en: 'One more question.', es: 'Una pregunta más.' };

/** The fixed line for self-harm or danger words, sent by code. */
export const CRISIS_LINE: Record<Lang, string> = {
  en: 'If you are in danger or thinking about hurting yourself, call or text 988, the Suicide and Crisis Lifeline, or call 911 now. I cannot help with an emergency.',
  es: 'Si está en peligro o piensa en hacerse daño, llame o envíe un mensaje de texto al 988, la línea de ayuda para crisis y suicidio, o llame al 911 ahora. No puedo ayudar con una emergencia.',
};
