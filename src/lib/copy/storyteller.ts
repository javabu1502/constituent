/**
 * Storyteller-facing copy for the storytelling campaign flow, in the
 * campaign's language. English is the source. The consent step is the
 * legally meaningful part: each Spanish line says exactly what its English
 * line says, no more and no less.
 */
import type { AttributionLevel } from '@/lib/types';
import { instructionClause } from '@/lib/guide-engine/text';

const en = {
  // Intro
  howItWorks: 'How it works',
  step1: 'We ask a few gentle questions to help you put your experience into words, at your pace.',
  step2: 'We write a draft from your answers only. You review and edit every word.',
  step3: 'You choose how your name appears and which uses you allow.',
  step4: 'You press Share my story. The organization can then read it. Nothing is shared before that.',
  nothingSharedUntil: 'Nothing is shared until you review the draft, choose how your name appears, and press Share my story.',
  startMyStory: 'Start my story',

  // Guide greeting
  greetingLead: 'Hi. I’m here to help you put your experience into words. Nothing is shared until you read the final story and agree to it. There is no rush, and you can skip anything.',
  specifics: 'Specifics help the people who read it: a number, a date, what happened next. Share only what you want to.',
  toStart: 'To start:',
  toStartDefault: (headline: string) => `what’s your experience with ${headline}, or what happened?`,

  // Interview
  ratherNotSayInput: 'I’d rather not say.',
  ratherNotSay: 'Rather not say',
  sharePlaceholder: 'Share as much or as little as you like…',
  send: 'Reply',
  turnIntoStory: 'Turn this into my story',
  canComposeHint: 'You can edit the draft and choose how your name appears before anything is shared.',
  needMoreHint: 'The draft is built only from what you write here. The button turns on once you have written about 40 words, or if you tell the guide you would rather it just write the story.',
  connectError: 'Sorry, we could not connect just now. Please try again.',
  somethingWrong: 'Something went wrong',
  tooManyRequests: 'Too many requests right now. Wait a minute and try again.',
  campaignClosed: 'This issue is closed. It is no longer collecting stories.',
  composeFailed: 'We could not draft your story. Try again.',
  editFailed: 'We could not make that change. Try again.',
  prepareFailed: 'We could not get your story ready. Try again.',
  submitFailed: 'We could not share your story. Try again.',
  anonymizeFailed: 'We could not remove your details just now, so nothing was saved. Try again in a moment.',
  withdrawFailed: 'Could not withdraw the story',
  withdrawn: 'Your story was withdrawn. The organization can no longer see it.',

  // Review
  titleLabel: 'Title',
  optional: '(optional)',
  yourStory: 'Your story',
  draftNote: 'We wrote this draft from your answers and kept your words where we could. Nothing here comes from anywhere else. Change anything you want.',
  wantChange: 'Want a change made for you?',
  describeEdit: 'Describe the edit and it happens, using only what you shared. Nothing gets made up.',
  editPlaceholder: 'e.g. "Make it shorter" or "Start with the part about my son"',
  makeEdit: 'Make the edit',
  backToQuestions: 'Back to the questions',
  continue: 'Continue',

  // Consent
  consentTitle: 'Your name, and what you allow',
  chooseCredit: 'Choose how your name appears',
  attribution: {
    named: { label: 'Use my full name', help: 'Your story is attributed to your name.' },
    first_name_only: { label: 'First name only', help: 'We remove your last name before the story is shared.' },
    anonymous: { label: 'Keep me anonymous', help: 'We remove names, places, and other identifying details before the organization sees it. You check the result first.' },
  } as Record<AttributionLevel, { label: string; help: string }>,
  yourFirstName: 'Your first name',
  yourName: 'Your name',
  firstNamePlaceholder: 'First name',
  fullNamePlaceholder: 'Full name',
  keepFirstOnly: 'If you enter a full name, we keep only your first name.',
  yourAddress: 'Your address',
  addressOnce: 'We use your street address once, to find who represents you. We never share or keep the street. Below you choose whether the organization sees your city, state and officials.',
  shareLocationLabel: 'Share my city, state, and the officials who represent me with this organization',
  campaignWillSeeA: 'The organization will see',
  yourCityState: 'your city and state',
  campaignWillSeeB: 'and the names of your elected officials, so it can bring your story to them.',
  withoutLocation: 'The organization will see your story without a location.',
  howMayUse: 'How this organization may use your story',
  howMayUseQ: 'How may the organization use your story?',
  checkEach: 'The organization may use your story only in the ways checked below. Uncheck any you do not want. If you uncheck all of them, they can read it and nothing more.',
  usage: {
    shared_with_legislators: { label: 'Shared with elected officials', description: 'Sent to or shown to lawmakers and their staff to support the cause.' },
    published_web_social: { label: 'Published on web or social media', description: 'Posted on the organization’s website or social channels.' },
    included_in_reports: { label: 'Quoted in reports & materials', description: 'Used in reports, presentations, or printed materials.' },
    shared_with_media: { label: 'Shared with the press', description: 'Given to journalists or news outlets covering the issue.' },
    used_in_campaign_messaging: { label: 'Used in emails and fundraising', description: 'Included in the organization’s emails, fundraising appeals or advocacy.' },
    contact_me_followup: { label: 'They may contact me about it', description: 'The organization can reach out to you about your story.' },
  } as Record<string, { label: string; description: string }>,
  contactEmail: 'Contact email',
  emailPlaceholder: 'you@example.com',
  sharedOnlyIfTyped: 'Shared with this organization only, and only if you type it here.',
  shareWith: 'Share my story with',
  throughDashboard: 'so they can read it.',
  anonSavedNote: ' No name, contact, or location is saved with it.',
  truthful: 'This is my own experience and it is truthful to the best of my knowledge.',
  adult: 'I am 18 or older, or a parent or guardian sharing my family’s experience.',
  laterSignedIn: 'You can edit or withdraw your story later from your account. If the organization has already used it, that use cannot always be undone.',
  laterAnon: 'After you share it you will get a withdraw link on the next screen. Keep it: without an account it is the only way to remove the story later. If the organization has already used it by then, that use cannot always be undone.',
  back: 'Back',
  checkAnonVersion: 'Check the anonymous version',
  submitStory: 'Share my story',
  vChooseCredit: 'Please choose how you would like your name to appear.',
  vConfirmShare: (headline: string) => `Please confirm you want to share your story with ${headline}.`,
  vConfirmTruthful: 'Please confirm this is your own true experience.',
  vConfirmAdult: 'Please confirm you are 18 or older, or a parent or guardian sharing a family experience.',
  vEnterName: 'Please enter the name you would like used, or choose to stay anonymous.',
  vEnterAddress: 'Please enter your address. The street is used only to find who represents you and is never stored.',
  vEnterValidEmail: 'Please enter a valid email address, or leave the box empty.',

  // Preview (anonymous)
  previewTitle: 'This is what the organization will receive',
  previewNote: 'We removed names, places, and other details that could identify you. Read it once more. Nothing has been saved yet.',
  checkDetails: 'Please check these details yourself:',
  anonAria: 'Anonymous version of your story',
  submitThisVersion: 'Share this version',

  // Done
  thankYou: 'Thank you for sharing',
  storyWithdrawn: 'Story withdrawn',
  canReadNow: 'The organization can now read your story.',
  canNoLonger: 'The organization can no longer see it.',
  unresolved: 'Details we may not have removed:',
  copied: 'Copied',
  copyMyStory: 'Copy my story',
  editFromDashboardA: 'You can edit or withdraw this story from your',
  dashboard: 'account',
  changedMind: 'Changed your mind? You can',
  withdrawNow: 'withdraw it now',
  keepLink: '. To withdraw later, keep this link:',
  copyLink: 'Copy link',
  linkCopied: 'Link copied',
  shareText: (headline: string) => `I shared my story with "${headline}". You can share yours here:`,
  shareTitle: (headline: string) => `Share your story: ${headline}`,
  alsoAsked: (org: string) => `${org} also asked`,
  answerAny: 'Answer any you want. You can leave them all blank and still share your story.',
  sharePrompt: 'Know someone with a story? Send them the link to this page.',
  sharesLinkOnly: 'This shares a link to this page, never your story.',
};

export type StorytellerCopy = typeof en;

const es: StorytellerCopy = {
  howItWorks: 'Cómo funciona',
  step1: 'Le hacemos algunas preguntas sencillas para ayudarle a poner su experiencia en palabras, a su ritmo.',
  step2: 'Escribimos un borrador solo con sus respuestas. Usted revisa y edita cada palabra.',
  step3: 'Usted elige cómo aparece su nombre y qué usos permite.',
  step4: 'Usted presiona Compartir mi historia. La organización puede leerla entonces. Nada se comparte antes de eso.',
  nothingSharedUntil: 'Nada se comparte hasta que revise el borrador, elija cómo aparece su nombre y presione Compartir mi historia.',
  startMyStory: 'Empezar mi historia',

  greetingLead: 'Hola. Estoy aquí para ayudarle a poner su experiencia en palabras. Nada se comparte hasta que usted lea la historia final y esté de acuerdo. No hay prisa, y puede saltarse lo que quiera.',
  specifics: 'Los detalles ayudan a quienes la leen: una cifra, una fecha, lo que pasó después. Comparta solo lo que quiera.',
  toStart: 'Para empezar:',
  toStartDefault: (headline: string) => `¿cuál es su experiencia con ${headline}, o qué pasó?`,

  ratherNotSayInput: 'Prefiero no decirlo.',
  ratherNotSay: 'Prefiero no decirlo',
  sharePlaceholder: 'Comparta tanto o tan poco como quiera…',
  send: 'Responder',
  turnIntoStory: 'Convertir esto en mi historia',
  canComposeHint: 'Podrá editar el borrador y elegir cómo aparece su nombre antes de que se comparta nada.',
  needMoreHint: 'El borrador se construye solo con lo que usted escribe aquí. El botón se activa cuando haya escrito unas 40 palabras, o si le dice a la guía que prefiere que escriba la historia directamente.',
  connectError: 'Lo sentimos, no pudimos conectar en este momento. Inténtelo de nuevo.',
  somethingWrong: 'Algo salió mal',
  tooManyRequests: 'Demasiadas solicitudes en este momento. Espere un minuto e inténtelo de nuevo.',
  campaignClosed: 'Este tema está cerrado. Ya no está recibiendo historias.',
  composeFailed: 'No pudimos redactar su historia. Inténtelo de nuevo.',
  editFailed: 'No pudimos hacer ese cambio. Inténtelo de nuevo.',
  prepareFailed: 'No pudimos preparar su historia. Inténtelo de nuevo.',
  submitFailed: 'No pudimos compartir su historia. Inténtelo de nuevo.',
  anonymizeFailed: 'No pudimos quitar sus datos en este momento, así que no se guardó nada. Inténtelo de nuevo en un momento.',
  withdrawFailed: 'No pudimos retirar la historia',
  withdrawn: 'Su historia fue retirada. La organización ya no puede verla.',

  titleLabel: 'Título',
  optional: '(opcional)',
  yourStory: 'Su historia',
  draftNote: 'Escribimos este borrador con sus respuestas y conservamos sus palabras donde pudimos. Nada de esto viene de otro lugar. Cambie lo que quiera.',
  wantChange: '¿Quiere que hagamos un cambio por usted?',
  describeEdit: 'Describa el cambio y se hace, usando solo lo que usted compartió. No se inventa nada.',
  editPlaceholder: 'p. ej. "Hazla más corta" o "Empieza con la parte sobre mi hijo"',
  makeEdit: 'Hacer el cambio',
  backToQuestions: 'Volver a las preguntas',
  continue: 'Continuar',

  consentTitle: 'Su nombre y lo que usted permite',
  chooseCredit: 'Elija cómo aparece su nombre',
  attribution: {
    named: { label: 'Usar mi nombre completo', help: 'Su historia se atribuye a su nombre.' },
    first_name_only: { label: 'Solo mi primer nombre', help: 'Quitamos su apellido antes de compartir la historia.' },
    anonymous: { label: 'Mantenerme en el anonimato', help: 'Quitamos nombres, lugares y otros detalles que identifiquen antes de que la organización la vea. Usted revisa el resultado primero.' },
  },
  yourFirstName: 'Su primer nombre',
  yourName: 'Su nombre',
  firstNamePlaceholder: 'Primer nombre',
  fullNamePlaceholder: 'Nombre completo',
  keepFirstOnly: 'Si escribe su nombre completo, solo conservamos su primer nombre.',
  yourAddress: 'Su dirección',
  addressOnce: 'Usamos su dirección una sola vez, para encontrar quién le representa. Nunca compartimos ni guardamos la calle. Abajo elige si la organización ve su ciudad, estado y funcionarios.',
  shareLocationLabel: 'Compartir mi ciudad, estado y los funcionarios que me representan con esta organización',
  campaignWillSeeA: 'La organización verá',
  yourCityState: 'su ciudad y estado',
  campaignWillSeeB: 'y los nombres de sus funcionarios electos, para que pueda llevar su historia a ellos.',
  withoutLocation: 'La organización verá su historia sin ubicación.',
  howMayUse: 'Cómo puede usar su historia esta organización',
  howMayUseQ: '¿Cómo puede la organización usar su historia?',
  checkEach: 'La organización puede usar su historia solo de las formas marcadas abajo. Desmarque las que no quiera. Si las desmarca todas, puede leerla y nada más.',
  usage: {
    shared_with_legislators: { label: 'Compartida con funcionarios electos', description: 'Enviada o mostrada a legisladores y su personal para apoyar la causa.' },
    published_web_social: { label: 'Publicada en la web o en redes sociales', description: 'Publicada en el sitio web o en las redes de la organización.' },
    included_in_reports: { label: 'Citada en informes y materiales', description: 'Usada en informes, presentaciones o materiales impresos.' },
    shared_with_media: { label: 'Compartida con la prensa', description: 'Entregada a periodistas o medios que cubren el tema.' },
    used_in_campaign_messaging: { label: 'Usada en correos y recaudación de fondos', description: 'Incluida en los correos, las solicitudes de fondos o la labor de promoción de la organización.' },
    contact_me_followup: { label: 'Pueden contactarme al respecto', description: 'La organización puede comunicarse con usted sobre su historia.' },
  },
  contactEmail: 'Correo de contacto',
  emailPlaceholder: 'nombre@ejemplo.com',
  sharedOnlyIfTyped: 'Se comparte solo con esta organización, y solo si lo escribe aquí.',
  shareWith: 'Compartir mi historia con',
  throughDashboard: 'para que pueda leerla.',
  anonSavedNote: ' No se guarda ningún nombre, contacto ni ubicación con ella.',
  truthful: 'Esta es mi propia experiencia y es verdadera hasta donde sé.',
  adult: 'Tengo 18 años o más, o soy padre, madre o tutor y comparto la experiencia de mi familia.',
  laterSignedIn: 'Puede editar o retirar su historia más tarde desde su cuenta. Si la organización ya la usó, ese uso no siempre se puede deshacer.',
  laterAnon: 'Después de compartirla recibirá un enlace para retirarla en la siguiente pantalla. Guárdelo: sin una cuenta es la única forma de eliminar la historia después. Si la organización ya la usó para entonces, ese uso no siempre se puede deshacer.',
  back: 'Atrás',
  checkAnonVersion: 'Revisar la versión anónima',
  submitStory: 'Compartir mi historia',
  vChooseCredit: 'Elija cómo quiere que aparezca su nombre.',
  vConfirmShare: (headline: string) => `Confirme que quiere compartir su historia con ${headline}.`,
  vConfirmTruthful: 'Confirme que esta es su propia experiencia verdadera.',
  vConfirmAdult: 'Confirme que tiene 18 años o más, o que es padre, madre o tutor y comparte una experiencia familiar.',
  vEnterName: 'Escriba el nombre que quiere que se use, o elija permanecer en el anonimato.',
  vEnterAddress: 'Escriba su dirección. La calle se usa solo para encontrar quién le representa y nunca se guarda.',
  vEnterValidEmail: 'Escriba un correo electrónico válido o deje la casilla vacía.',

  previewTitle: 'Esto es lo que recibirá la organización',
  previewNote: 'Quitamos nombres, lugares y otros detalles que podrían identificarle. Léalo una vez más. Todavía no se ha guardado nada.',
  checkDetails: 'Revise usted mismo estos detalles:',
  anonAria: 'Versión anónima de su historia',
  submitThisVersion: 'Compartir esta versión',

  thankYou: 'Gracias por compartir',
  storyWithdrawn: 'Historia retirada',
  canReadNow: 'La organización ya puede leer su historia.',
  canNoLonger: 'La organización ya no puede verla.',
  unresolved: 'Detalles que quizá no quitamos:',
  copied: 'Copiado',
  copyMyStory: 'Copiar mi historia',
  editFromDashboardA: 'Puede editar o retirar esta historia desde su',
  dashboard: 'cuenta',
  changedMind: '¿Cambió de opinión? Puede',
  withdrawNow: 'retirarla ahora',
  keepLink: '. Para retirarla más tarde, guarde este enlace:',
  copyLink: 'Copiar enlace',
  linkCopied: 'Enlace copiado',
  shareText: (headline: string) => `Compartí mi historia con "${headline}". Usted puede compartir la suya aquí:`,
  shareTitle: (headline: string) => `Comparta su historia: ${headline}`,
  alsoAsked: (org: string) => `${org} también preguntó`,
  answerAny: 'Responda las que quiera. Puede dejarlas todas en blanco y aun así compartir su historia.',
  sharePrompt: '¿Conoce a alguien con una historia? Envíele el enlace de esta página.',
  sharesLinkOnly: 'Esto comparte un enlace a esta página, nunca su historia.',
};

export function storytellerCopy(language: string | null | undefined): StorytellerCopy {
  return language === 'es' ? es : en;
}

/** The exact text the "Rather not say" button puts in the box, in each
 *  language. These are not the storyteller's words and never count toward
 *  the word gate for composing a draft. */
export const RATHER_NOT_SAY_INPUTS: readonly string[] = [en.ratherNotSayInput, es.ratherNotSayInput];

export function isRatherNotSay(text: string): boolean {
  return RATHER_NOT_SAY_INPUTS.includes(text.trim());
}

/** The fewest of the storyteller's own words a draft can be built from. The
 *  button and the compose route share it. */
export const STORY_MIN_TELLER_WORDS = 40;

/** The lower floor for someone who has said they would rather not say more or
 *  asked the guide to just write it. Their choice is honored, with enough to
 *  draft from. */
export const STORY_MIN_TELLER_WORDS_DECLINED = 15;

/** The floor once the guide's last question (what they want decision-makers to do) has been asked and answered: the questions are
 *  used up, so what a terse teller has given is drafted from, instead of a "not enough" line with no way forward. */
export const STORY_MIN_TELLER_WORDS_AFTER_ASK = 25;

/** The guide's line asking what they want decision-makers to understand or do. Shared with the guards. */
export const ASK_LINE_RE =
  /\b(want|like|hope|wish)\b[^?.]{0,60}\b(decision-?makers?|lawmakers?|legislators?|officials?|policy ?makers?|elected)\b[^?.]{0,40}\b(understand|do|know|change|hear|see)\b|\bwhat would you (tell|say to|want|like)\b[^?.]{0,50}\b(decision-?makers?|lawmakers?|legislators?|officials?)\b|qu[eé] (quiere|le gustar[ií]a|querr[ií]a)\b[^?.]{0,70}\b(entiendan|hagan|haga|hiciera|tomadores|toman decisiones|legisladores?|funcionarios)\b/i;

/** The ask has been put to them and they have replied to it. */
export function storyAskAnswered(messages: ReadonlyArray<{ role: string; content: string }>): boolean {
  return messages.some((m, i) => i > 0 && m.role === 'assistant' && /[?？]/.test(m.content) && ASK_LINE_RE.test(m.content) && messages.slice(i + 1).some((x) => x.role === 'user'));
}

/** The guide only closes by choice once the storyteller has written this much
 *  (and all four pieces of a story are present). */
export const STORY_CLOSE_TELLER_WORDS = 70;

const WRITE_IT_PATTERNS: readonly RegExp[] = [
  /\bjust\s+(write|draft)\b/i,
  /^\W*(please\s+)?just\s+do\s+it\W*$/i,
  /^\W*(please\s+)?(go\s+ahead\s+and\s+)?write\s+(it|this|the story)(\s+(now|up|already))?\W*$/i,
  /\bwrite\s+(it|this|the story)\s+(for me|up)\b/i,
  /\b(you|please)\s+(write|draft)\s+(it|this|the story)\b/i,
  /\b(can|could|will|would)\s+you\s+(just\s+)?(write|draft)\b/i,
  /\b(escr[ií]ba(la|lo|me)|red[aá]ct(ela|elo|eme))\b/i,
  // Typed without accents or in the tu form, as short fragments: "escribelo tu", "redactalo".
  /^\W*(por favor,? )?(escr[ií]b[ea]l[oa]|redact[ae]l[oa])(\s+(t[uú]|usted|ya|ahora))?\W*$/i,
  /\bs[oó]lo\s+(escr[ií]ba|redacte)\b/i,
];

const DECLINE_PATTERNS: readonly RegExp[] = [
  /^\W*(no|nope|pass|skip|skip (it|that|this)|next|not really|no thanks|no thank you)\W*$/i,
  /^\W*(no|paso|saltar|siguiente|no gracias|prefiero no|mejor no)\W*$/i,
  /\bi('d| would)\s+rather\s+not\b/i,
  /\bi\s+prefer\s+not\s+to\b/i,
  /\b(that'?s|it'?s|that is|it is)\s+(private|personal)\b/i,
  /\bi\s+(don'?t|do not)\s+(want|wish)\s+to\s+(share|say|talk|tell|get into|go into|answer)\b/i,
  /\bi\s+(can'?t|cannot|won'?t|will not)\s+(share|say|talk about)\b/i,
  /\bnot\s+comfortable\s+(sharing|saying|talking)\b/i,
  /\bi('d| would)\s+prefer\s+(not|to\s+(focus|stay|keep))\b/i,
  /\b(i'?ve|i have)\s+said\s+(what|all|everything|enough)\b/i,
  /\bnothing\s+(more|else)\s+to\s+(add|say)\b/i,
  /\bno\s+(quiero|deseo)\s+(compartir|contar|hablar|decir|responder)\b/i,
  /\bprefiero\s+(no|que no)\b/i,
  /\bes\s+(privado|personal)\b/i,
  // A short reply that is itself the decline, with or without accents. "Es todo lo que tengo para mis hijos" is an answer.
  /^\W*(ya\s+)?(lo\s+)?(dije|he\s+dicho)\s+(todo|lo\s+que\s+(tengo|quer[ií]a|ten[ií]a)|suficiente)\W*$/i,
  /^\W*(pues\s+|bueno\s+)?(eso\s+)?es\s+todo\W*$/i,
  /^\W*(pues\s+|bueno\s+)?no\s+tengo\s+nada\s+(m[aá]s\s+)?(que\s+)?(decir|agregar|a[nñ]adir|contar)\W*$/i,
  /^\W*(pues\s+|bueno\s+)?(ya\s+)?(no\s+hay\s+)?nada\s+m[aá]s(\s+que\s+(decir|agregar))?\W*$/i,
];

export type AnswerKind = 'write_it' | 'decline' | 'short' | 'full';

/** What one message from the storyteller is. Kept apart on purpose:
 *  - write_it: they want the guide to stop and write the story;
 *  - decline: they will not say that one thing (skip, rather not, private, no);
 *  - short: a willing answer in a few words ("couldn't find care"), under 12
 *    words and not a decline, which earns an easier follow-up, never a close;
 *  - full: anything longer.
 *  A short answer is never a decline and a decline is never a short answer. */
export function classifyAnswer(text: string): AnswerKind {
  const t = text.trim();
  if (isRatherNotSay(t)) return 'decline';
  const n = t.split(/\s+/).filter(Boolean).length;
    // Only the whole reply or its final clause counts, never a clause in the middle of a story or one that quotes what they told someone else.
  const tail = instructionClause(t, 6);
  if (tail && WRITE_IT_PATTERNS.some((re) => re.test(tail))) return 'write_it';
  // A long message that happens to contain "rather not" is mostly an answer.
  if (n <= 25 && DECLINE_PATTERNS.some((re) => re.test(t))) return 'decline';
  return n < 12 ? 'short' : 'full';
}

type Msgs = ReadonlyArray<{ role: string; content: string }>;

/** The classes of the storyteller's messages, oldest first. */
export function answerKinds(messages: Msgs): AnswerKind[] {
  return messages.filter((m) => m.role === 'user').map((m) => classifyAnswer(m.content));
}

/** True when the storyteller has asked the guide to just write it, or has
 *  declined twice in a row. One decline is only a skipped question. */
export function storyTellerDeclined(messages: Msgs): boolean {
  const kinds = answerKinds(messages);
  if (kinds.includes('write_it')) return true;
  // Declining before the guide has asked anything is declining to share a
  // personal moment at all. They are still on topic; the guide asks for the
  // ask once and closes.
  if (kinds[0] === 'decline') return true;
  return kinds.some((k, i) => k === 'decline' && kinds[i + 1] === 'decline');
}

/** True when the most recent message is what made them count as declined. */
export function storyTellerJustDeclined(messages: Msgs): boolean {
  const kinds = answerKinds(messages);
  const last = kinds[kinds.length - 1];
  if (last === 'write_it') return true;
  if (last === 'decline' && kinds.length === 1) return true;
  return last === 'decline' && kinds[kinds.length - 2] === 'decline';
}

/** The guide's questions that drew a decline, verbatim. The decline answers
 *  the question the guide asked just before it. */
export function declinedQuestions(messages: Msgs): string[] {
  const out: string[] = [];
  messages.forEach((m, i) => {
    if (m.role !== 'user' || classifyAnswer(m.content) !== 'decline') return;
    const prev = messages[i - 1];
    if (prev && prev.role === 'assistant' && /[?？]/.test(prev.content)) out.push(prev.content.trim());
  });
  return out;
}

export const ASK_QUESTION_RE = /decision-?makers?|lawmakers?|legislators?|officials?|policy ?makers?|tomadores? de decisiones|legisladores|funcionarios/i;

/** True when they declined the question that asked what they want done. */
export function askDeclined(messages: Msgs): boolean {
  return declinedQuestions(messages).some((q) => ASK_QUESTION_RE.test(q));
}

/** Questions the guide gets after the greeting: 5, or 8 for someone whose
 *  answers are still thin (under 70 of their own words) and who has not
 *  declined. Counted by the server. */
export const STORY_QUESTIONS_NORMAL = 5;
export const STORY_QUESTIONS_THIN = 8;
export function storyQuestionBudget(messages: Msgs): number {
  return tellerWordCount(messages) < STORY_CLOSE_TELLER_WORDS && !storyTellerDeclined(messages) ? STORY_QUESTIONS_THIN : STORY_QUESTIONS_NORMAL;
}

/** Words needed before the compose button is enabled and the compose route
 *  accepts the transcript. One rule, used by both. */
export function storyMinWords(messages: ReadonlyArray<{ role: string; content: string }>): number {
  if (storyTellerDeclined(messages)) return STORY_MIN_TELLER_WORDS_DECLINED;
  return storyAskAnswered(messages) ? STORY_MIN_TELLER_WORDS_AFTER_ASK : STORY_MIN_TELLER_WORDS;
}

/** Words the storyteller actually wrote: every user turn except the
 *  "Rather not say" button text. */
export function tellerWordCount(messages: ReadonlyArray<{ role: string; content: string }>): number {
  return messages
    .filter((m) => m.role === 'user' && !isRatherNotSay(m.content))
    .reduce((n, m) => n + m.content.split(/\s+/).filter(Boolean).length, 0);
}

/** The Draft button's rule: the storyteller's own words reach the floor. The button and the compose route both use storyMinWords. */
export function storyCanDraft(messages: ReadonlyArray<{ role: string; content: string }>): boolean {
  return tellerWordCount(messages) >= storyMinWords(messages);
}
