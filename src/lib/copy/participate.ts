/**
 * Participant-facing copy for the campaign participation flow, in the
 * campaign's language. English is the source; Spanish follows the same
 * flat, declarative register. Add a key here and to both blocks; the type
 * keeps the two in step.
 */
import { USEFUL_ANSWER } from '../campaign-guide-state';
import { deliveryStatusLabel, deliveryNextStep } from '@/lib/delivery-status';
import { shortBillRef } from '@/lib/opening-question';

export type CampaignLanguage = 'en' | 'es';

const en = {
  // Stance step
  positionTitle: 'What’s your position?',
  positionHelp: 'Pick one to start your letter. Nothing is sent yet. You read and edit it first.',
  supportLabel: 'I support this',
  supportHelp: 'Start a letter asking your officials to support it.',
  opposeLabel: 'I oppose this',
  opposeHelp: 'Start a letter asking your officials to oppose it.',
  stanceSupport: 'Support',
  stanceOppose: 'Oppose',
  stanceUndecided: 'Still deciding',
  yourPosition: 'Your position:',
  change: 'Change',

  // Compose step
  followUpTitle: 'A couple quick questions',
  writing: 'Writing your letter…',
  continue: 'Draft my letter',
  whyLabel: 'Why does this matter to you?',
  whyOptional: '(optional)',
  whyPlaceholder: 'How does this affect you, your family, your community? A sentence or two is plenty.',
  oneMoment: 'One moment…',
  draftMyMessage: 'Draft my letter',
  reviewBeforeAnything: 'You read and edit the letter before anything is sent. No address needed yet.',
  yourMessage: 'Your letter',
  yourMessageHint: '(edit anything, these are your words)',
  greetingAdded: 'We add the greeting and each official’s name automatically. Your words above are never changed.',
  looksGoodNext: 'Looks good. Next: your address',
  redrafting: 'Writing it again…',
  redraft: 'Write it again',
  draftFailed: 'We could not draft your letter. You can write it yourself below, or try again.',

  // Guided chat (compose step)
  // Asks for something that happened, not for a feeling. "Why do you care"
  // invites "because it's important", which is the one answer a letter cannot
  // use.
  guideGreeting: (topic?: string | null, ctx: { openingQuestion?: string | null; billRef?: string | null } = {}) => {
    const lead = `Hi. I’m here to help you put your own experience into this letter. There is no rush, and you can skip anything.\n\n${USEFUL_ANSWER.en}\n\nTo start: `;
    const q = ctx.openingQuestion?.trim();
    if (q) return `${lead}${q}`;
    const tail = ' Where you live, what you have seen, what it would change.';
    if (topic) return `${lead}when it comes to ${topic}, how does it affect you or people you know?${tail}`;
    const ref = shortBillRef(ctx.billRef);
    if (ref) return `${lead}how would ${ref} affect you or people you know?${tail}`;
    return `${lead}how does this issue affect you or people you know?${tail}`;
  },
  chatPlaceholder: 'Share as much or as little as you like…',
  send: 'Reply',
  ratherNotSay: 'Rather not say',
  ratherNotSayInput: 'I’d rather not say.',
  guideReadyHint: 'You read and edit the letter before anything is sent.',
  guideMoreHint: 'Answer one or two more questions, or skip them and write it yourself. The letter uses only what you write here.',
  writeItMyself: 'Skip the questions and write it myself',
  back: 'Back',
  recipientsNote: (n: number) => `This letter goes to ${n === 1 ? 'the official' : `the ${n} officials`} who can act on this issue:`,
  useTheGuide: 'Answer a few questions instead',
  skip: 'Skip',
  followUpHelp: 'Your answers make your letter specific. Skip anything.',

  // Form step
  errName: 'Please enter your name',
  errFullName: 'Please enter your first and last name. Offices in Congress require both.',
  errTitle: 'Please select a title. Offices in Congress require one to accept your letter.',
  errEmail: 'Please enter your email. Offices in Congress require it to accept your letter.',
  errStreet: 'Please enter a valid street address',
  errCity: 'Please enter your city',
  errState: 'Please select a state',
  errZip: 'Please enter your 5-digit ZIP code. ZIP+4 is welcome.',
  prefilled: 'Your info has been filled from your account. Edit if needed.',
  prefilledNoAddress: 'Your name and email are filled from your account. Add your address below.',
  title: 'Title',
  choose: 'Choose',
  yourName: 'Your Name',
  yourNamePlaceholder: 'Your full name',
  email: 'Email',
  emailRequiredNote: 'Offices in Congress require an email to accept your letter and to reply. Shared only with the offices you write to. Never sold.',
  emailFollowUpNote: (org: string, subject = 'this bill') => `${org} will email you when ${subject} moves to its next step. Unsubscribe anytime.`,
  organizerFallback: 'The organization',
  streetAddress: 'Street Address',
  streetPlaceholder: '123 Main St',
  city: 'City',
  state: 'State',
  selectState: 'Select state',
  zip: 'ZIP Code',
  approvedGoesToEach: 'Each official gets this letter with their own greeting. You read each one before it is sent.',
  findMyOfficials: 'Find My Officials and Draft My Letters',
  addressUse: 'We use your address to find your officials. Offices in Congress get it with your letter, so they know you live in their state or district. See our',
  privacyPolicy: 'Privacy Policy',

  // Loading
  findingOfficials: 'Finding your officials...',
  generatingMessages: 'Writing your letters',

  // Review step
  // Says who presses send. "Messages ready" sounded queued, and the first
  // person outside the team to use it only worked out it was his job to send
  // them by clicking and seeing his mail client open.
  messagesReady: (n: number) => `${n} letter${n !== 1 ? 's' : ''} ready`,
  sendEachBelow: 'Each one opens in your own email. You press send from there.',
  // The header line when the cards on screen are a mix, or all ours.
  reviewMix: (ours: number, yours: number) =>
    `Press Send on ${ours} of these and we deliver ${ours === 1 ? 'it' : 'them'}. ${yours === 1 ? 'The other one opens' : `The other ${yours} open`} in your email, and you send ${yours === 1 ? 'it' : 'them'} from there.`,
  reviewAllDelivered: 'Press Send on each one. We deliver it to the office.',
  // Group headings, by who presses send.
  groupDeliveredHeading: 'Press Send and we deliver',
  groupDeliveredHelp: 'Each one goes to the office when you press Send. It cannot be changed after that.',
  groupSelfHeading: 'You send these from your email',
  groupSelfHelp: 'Each one opens in your email. Press send there.',
  walkthrough: (total: number, position: number, name: string) => `${total} to send yourself. ${position} of ${total}: ${name}`,
  walkthroughDone: (total: number) => `${total} of ${total} opened. Press send in your email to finish.`,
  placeholderBlock: 'Replace the line in brackets with your own words before you send.',
  seeTalkingPoints: 'See the points the organization asked to include',
  everythingElseYourVoice: 'The rest comes from what you wrote. Edit anything before you send.',
  aiUnavailable: 'We could not draft your letter just now, so we started each one from your own words.',
  makeItYourOwn: 'Add a sentence or two in your own words before sending. Offices notice letters that are personal.',
  done: 'See What Was Sent',

  // Send card
  stateBadge: 'State',
  // The button after the queue accepted the letter. It is not delivered yet,
  // so it does not say sent.
  sentToCongress: 'On its way to Congress',
  sending: 'Sending',
  sendToCongress: 'Send to Congress',
  deliverSend: 'Send now',
  sendEmail: 'Open in my email',
  openContactForm: 'Open Contact Form',
  visitWebsite: 'Visit Website',
  call: 'Call',
  noContactMethod: 'We have no email or contact form for this office. Call or visit their website.',
  copied: 'Copied',
  copyMessage: 'Copy Letter',
  viewEditMessage: 'Read and edit this letter',
  subject: 'Subject',
  message: 'Letter',
  cwcIdle: 'We deliver this to the office as soon as you press Send. Your name and address go with it.',
  cwcSending: 'Sending your letter.',
  cwcSent: 'On its way. It usually reaches the office within minutes. A letter sent overnight can arrive the next morning. Sign in with this email address to see when it has arrived.',
  cwcAlreadyDelivered: 'We already delivered this letter to the office. There is nothing more to send.',
  cwcAlreadyInProgress: 'We already have this letter and are delivering it. There is nothing more to send.',
  cwcHeld: 'We check some letters before they go to the office. This usually takes less than a day. Sign in with this email address to see where it stands.',
  cwcConfirmEmail: 'Check your email. We sent you a link to confirm your address. We send this letter after you press Confirm. The link works for 7 days.',
  cwcBlocked: 'We could not deliver this letter. You can copy it and send it from your own email.',
  webformIdle: 'We deliver this through the office’s own contact form. Your name and address go with it.',
  webformSending: 'Sending your letter.',
  webformSent: 'We are filing it through the office’s contact form. This can take a few hours. Sign in with this email address to see when it has been filed.',
  webformHeld: 'We check some letters before they go to the office. This usually takes less than a day. Sign in with this email address to see where it stands.',

  // Done step
  sent: 'Sent',
  sentCount: (sent: number, total: number) => `${sent} of ${total} sent or opened in your email`,
  nothingSentYet: 'Nothing sent yet',
  inTheCount: 'Offices tally letters from people in their district by issue. Yours is now in the count.',
  sendWhenReady: 'Nothing was sent. Press Go back to this letter below to send it.',
  finishInEmail: 'Finish in your email',
  onItsWay: 'On its way',
  // One line per official on the done screen.
  doneSent: (name: string) => `Delivered to ${name}’s office.`,
  doneSending: (name: string) => `On its way to ${name}’s office. Sign in with this email address to see when it arrives.`,
  doneLabelled: (name: string, label: string) => `${name}: ${label}.`,
  doneNotDelivered: (name: string, label: string, next: string | null) => `${name}: ${label}.${next ? ` ${next}` : ''}`,
  nextStep: (status: string): string | null => deliveryNextStep(status),
  doneOpened: (name: string) => `${name}: Opened in your email. It is not sent until you press send there.`,
  doneFormOpened: (name: string) => `${name}: Opened the office’s form. Press send there to finish.`,
  doneCopied: (name: string) => `${name}: Copied. Paste it into an email and send it to finish.`,
  doneCalled: (name: string) => `${name}: Called the office.`,
  doneNotSent: (name: string) => `${name}: Not sent yet.`,
  doneGoBack: 'Go back to this letter',
  statusLabel: (status: string): string => deliveryStatusLabel(status),
  readersSoFar: 'How people here have answered so far',
  beFirst: 'Few people have answered yet. Results show once more have.',
  youreWith: (pct: number) => `${pct}% chose the same position as you.`,
  yourPositionSuffix: ' (your position)',

  // Closed campaign (public page + embed)
  closedHeading: 'This issue is closed',
  closedBodyActions: 'You can no longer write about it here.',
  closedBodyStories: 'It is no longer collecting stories.',
  closedOutcomeHeading: 'How it ended',
  closedDecidedHeading: 'This issue has been decided.',
  closedBothSides: 'The two sides',
  closedOutcome: (outcome: string, ballot = false): string =>
    ballot && outcome === 'passed' ? 'Voters approved the measure.'
      : ballot && outcome === 'failed' ? 'Voters rejected the measure.'
      : outcome === 'passed' ? 'The legislation passed.'
      : outcome === 'failed' ? 'The legislation failed.'
      : outcome === 'died_committee' ? 'The bill did not get past its committee.'
      : outcome === 'vetoed' ? 'The legislation was vetoed.'
      : outcome === 'withdrawn' ? 'The legislation was withdrawn.'
      : '',
  closedOnwardHeading: 'Where to go next',
  closedMoreFrom: (org: string) => `Still open from ${org}`,
  closedBrowseIssues: 'See what is being decided now',
};

export type ParticipateCopy = typeof en;

const es: ParticipateCopy = {
  positionTitle: '¿Cuál es su posición?',
  positionHelp: 'Elija una para empezar su carta. Todavía no se envía nada. Usted la lee y la edita primero.',
  supportLabel: 'Apoyo esto',
  supportHelp: 'Empezar una carta que pide a sus funcionarios que lo apoyen.',
  opposeLabel: 'Me opongo a esto',
  opposeHelp: 'Empezar una carta que pide a sus funcionarios que se opongan.',
  stanceSupport: 'A favor',
  stanceOppose: 'En contra',
  stanceUndecided: 'Sin decidir',
  yourPosition: 'Su posición:',
  change: 'Cambiar',

  followUpTitle: 'Un par de preguntas rápidas',
  writing: 'Escribiendo su carta…',
  continue: 'Redactar mi carta',
  whyLabel: '¿Por qué le importa este tema?',
  whyOptional: '(opcional)',
  whyPlaceholder: '¿Cómo le afecta a usted, a su familia o a su comunidad? Con una o dos oraciones basta.',
  oneMoment: 'Un momento…',
  draftMyMessage: 'Redactar mi carta',
  reviewBeforeAnything: 'Usted lee y edita la carta antes de que se envíe nada. Todavía no necesita dar su dirección.',
  yourMessage: 'Su carta',
  yourMessageHint: '(edite lo que quiera, estas son sus palabras)',
  greetingAdded: 'Nosotros agregamos el saludo y el nombre de cada funcionario. Sus palabras nunca se cambian.',
  looksGoodNext: 'Se ve bien. Siguiente: su dirección',
  redrafting: 'Escribiéndola de nuevo…',
  redraft: 'Escribirla de nuevo',
  draftFailed: 'No pudimos redactar su carta. Puede escribirla usted mismo abajo o intentarlo de nuevo.',

  guideGreeting: (topic?: string | null, ctx: { openingQuestion?: string | null; billRef?: string | null } = {}) => {
    const lead = `Hola. Estoy aquí para ayudarle a poner su propia experiencia en esta carta. No hay prisa, y puede saltarse lo que quiera.\n\n${USEFUL_ANSWER.es}\n\nPara empezar: `;
    const q = ctx.openingQuestion?.trim();
    if (q) return `${lead}${q}`;
    const tail = ' Dónde vive, qué ha visto, qué cambiaría.';
    if (topic) return `${lead}en cuanto ${/^el /i.test(topic) ? 'al ' + topic.slice(3) : 'a ' + topic}, ¿cómo le afecta a usted o a personas que conoce?${tail}`;
    const ref = shortBillRef(ctx.billRef);
    if (ref) return `${lead}¿cómo le afectaría ${ref} a usted o a personas que conoce?${tail}`;
    return `${lead}¿cómo le afecta este tema a usted o a personas que conoce?${tail}`;
  },
  chatPlaceholder: 'Comparta tanto o tan poco como quiera…',
  send: 'Responder',
  ratherNotSay: 'Prefiero no decirlo',
  ratherNotSayInput: 'Prefiero no decirlo.',
  guideReadyHint: 'Usted lee y edita la carta antes de que se envíe nada.',
  guideMoreHint: 'Responda una o dos preguntas más, o sáltelas y escríbala usted. La carta usa solo lo que usted escribe aquí.',
  writeItMyself: 'Saltar las preguntas y escribirla yo mismo',
  back: 'Atrás',
  recipientsNote: (n: number) => `Esta carta va ${n === 1 ? 'al funcionario' : `a los ${n} funcionarios`} que pueden actuar sobre este tema:`,
  useTheGuide: 'Responder unas preguntas en su lugar',
  skip: 'Saltar',
  followUpHelp: 'Sus respuestas hacen que su carta sea específica. Sáltese lo que quiera.',

  errName: 'Escriba su nombre',
  errFullName: 'Escriba su nombre y apellido. Las oficinas del Congreso requieren ambos.',
  errTitle: 'Elija un tratamiento. Las oficinas del Congreso lo requieren para aceptar su carta.',
  errEmail: 'Escriba su correo electrónico. Las oficinas del Congreso lo requieren para aceptar su carta.',
  errStreet: 'Escriba una dirección válida',
  errCity: 'Escriba su ciudad',
  errState: 'Elija un estado',
  errZip: 'Escriba su código postal de 5 dígitos. También puede incluir los 4 dígitos extra.',
  prefilled: 'Sus datos se completaron desde su cuenta. Edítelos si hace falta.',
  prefilledNoAddress: 'Su nombre y correo se completaron desde su cuenta. Agregue su dirección abajo.',
  title: 'Tratamiento',
  choose: 'Elegir',
  yourName: 'Su nombre',
  yourNamePlaceholder: 'Su nombre completo',
  email: 'Correo electrónico',
  emailRequiredNote: 'Las oficinas del Congreso requieren un correo para aceptar su carta y responderle. Se comparte solo con las oficinas a las que escribe. Nunca se vende.',
  emailFollowUpNote: (org: string, subject = 'este proyecto de ley') => `${org} le enviará un correo cuando ${subject} avance a su siguiente paso. Puede darse de baja cuando quiera.`,
  organizerFallback: 'La organización',
  streetAddress: 'Dirección',
  streetPlaceholder: 'Calle Principal 123',
  city: 'Ciudad',
  state: 'Estado',
  selectState: 'Seleccione el estado',
  zip: 'Código postal',
  approvedGoesToEach: 'Cada funcionario recibe esta carta con su propio saludo. Usted lee cada una antes de enviarla.',
  findMyOfficials: 'Buscar mis funcionarios y redactar mis cartas',
  addressUse: 'Usamos su dirección para encontrar a sus funcionarios. Las oficinas del Congreso la reciben con su carta, para saber que usted vive en su estado o distrito. Vea nuestra',
  privacyPolicy: 'Política de privacidad',

  findingOfficials: 'Buscando a sus funcionarios...',
  generatingMessages: 'Escribiendo sus cartas',

  messagesReady: (n: number) => `${n} carta${n !== 1 ? 's' : ''} lista${n !== 1 ? 's' : ''}`,
  sendEachBelow: 'Cada una se abre en su propio correo. Usted la envía desde ahí.',
  reviewMix: (ours: number, yours: number) =>
    `Presione Enviar en ${ours} de ${ours === 1 ? 'estas y nosotros la entregamos' : 'estas y nosotros las entregamos'}. ${yours === 1 ? 'La otra se abre en su correo, y usted la envía desde ahí' : `Las otras ${yours} se abren en su correo, y usted las envía desde ahí`}.`,
  reviewAllDelivered: 'Presione Enviar en cada una. Nosotros la entregamos a la oficina.',
  groupDeliveredHeading: 'Presione Enviar y nosotros entregamos',
  groupDeliveredHelp: 'Cada una va a la oficina cuando usted presiona Enviar. Después no se puede cambiar.',
  groupSelfHeading: 'Usted envía estas desde su correo',
  groupSelfHelp: 'Cada una se abre en su correo. Presione enviar ahí.',
  walkthrough: (total: number, position: number, name: string) => `${total} para enviar usted mismo. ${position} de ${total}: ${name}`,
  walkthroughDone: (total: number) => `${total} de ${total} abiertas. Presione enviar en su correo para terminar.`,
  placeholderBlock: 'Reemplace la línea entre corchetes con sus propias palabras antes de enviar.',
  seeTalkingPoints: 'Ver los puntos que la organización pidió incluir',
  everythingElseYourVoice: 'El resto viene de lo que usted escribió. Edite lo que quiera antes de enviar.',
  aiUnavailable: 'No pudimos redactar su carta en este momento, así que iniciamos cada una con sus propias palabras.',
  makeItYourOwn: 'Agregue una o dos oraciones con sus propias palabras antes de enviar. Las oficinas notan las cartas personales.',
  done: 'Ver qué se envió',

  stateBadge: 'Estatal',
  sentToCongress: 'En camino al Congreso',
  sending: 'Enviando',
  sendToCongress: 'Enviar al Congreso',
  deliverSend: 'Enviar ahora',
  sendEmail: 'Abrir en mi correo',
  openContactForm: 'Abrir formulario de contacto',
  visitWebsite: 'Visitar sitio web',
  call: 'Llamar al',
  noContactMethod: 'No tenemos correo ni formulario para esta oficina. Llame o visite su sitio web.',
  copied: 'Copiado',
  copyMessage: 'Copiar carta',
  viewEditMessage: 'Leer y editar esta carta',
  subject: 'Asunto',
  message: 'Carta',
  cwcIdle: 'La entregamos a la oficina en cuanto usted presiona Enviar. Su nombre y dirección van con la carta.',
  cwcSending: 'Enviando su carta.',
  cwcSent: 'En camino. Normalmente llega a la oficina en minutos. Una carta enviada de noche puede llegar a la mañana siguiente. Inicie sesión con este correo para ver cuándo llegó.',
  cwcAlreadyDelivered: 'Ya entregamos esta carta a la oficina. No hay nada más que enviar.',
  cwcAlreadyInProgress: 'Ya tenemos esta carta y la estamos entregando. No hay nada más que enviar.',
  cwcHeld: 'Revisamos algunas cartas antes de que lleguen a la oficina. Normalmente toma menos de un día. Inicie sesión con este correo para ver cómo va.',
  cwcConfirmEmail: 'Revise su correo. Le enviamos un enlace para confirmar su dirección. Enviamos esta carta después de que presione Confirmar. El enlace funciona durante 7 días.',
  cwcBlocked: 'No pudimos entregar esta carta. Puede copiarla y enviarla desde su propio correo.',
  webformIdle: 'La entregamos por el formulario de contacto de la oficina. Su nombre y dirección van con la carta.',
  webformSending: 'Enviando su carta.',
  webformSent: 'La estamos presentando en el formulario de contacto de la oficina. Puede tardar algunas horas. Inicie sesión con este correo para ver cuándo se presentó.',
  webformHeld: 'Revisamos algunas cartas antes de que lleguen a la oficina. Normalmente toma menos de un día. Inicie sesión con este correo para ver cómo va.',

  sent: 'Enviado',
  sentCount: (sent: number, total: number) => `${sent} de ${total} enviadas o abiertas en su correo`,
  nothingSentYet: 'Todavía no se ha enviado nada',
  inTheCount: 'Las oficinas cuentan por tema las cartas de personas de su distrito. La suya ya está en la cuenta.',
  sendWhenReady: 'No se envió nada. Presione Volver a esta carta abajo para enviarla.',
  finishInEmail: 'Termine en su correo',
  onItsWay: 'En camino',
  doneSent: (name: string) => `Entregada a la oficina de ${name}.`,
  doneSending: (name: string) => `En camino a la oficina de ${name}. Inicie sesión con este correo para ver cuándo llega.`,
  doneLabelled: (name: string, label: string) => `${name}: ${label}.`,
  doneNotDelivered: (name: string, label: string, next: string | null) => `${name}: ${label}.${next ? ` ${next}` : ''}`,
  nextStep: (status: string): string | null =>
    /refused/.test(status) ? 'La oficina no pudo confirmar su dirección. Revise el número de la casa y vuelva a escribirles.'
      : /held|review/.test(status) ? 'La estamos revisando primero. No tiene que hacer nada.'
      : /skipped/.test(status) ? 'No pudimos preparar esta carta para entregarla. Vuelva a escribirles y use Abrir en mi correo.'
      : /blocked/.test(status) ? 'Esta carta no se entregó. Puede enviarla usted desde su correo.'
      : 'No pudimos entregar esta carta. Vuelva a escribirles y presione Abrir en mi correo para enviarla usted.',
  doneOpened: (name: string) => `${name}: Abierta en su correo. No se envía hasta que usted presione enviar ahí.`,
  doneFormOpened: (name: string) => `${name}: Se abrió el formulario de la oficina. Presione enviar ahí para terminar.`,
  doneCopied: (name: string) => `${name}: Copiada. Péguela en un correo y envíela para terminar.`,
  doneCalled: (name: string) => `${name}: Usted llamó a la oficina.`,
  doneNotSent: (name: string) => `${name}: Todavía no se ha enviado.`,
  doneGoBack: 'Volver a esta carta',
  statusLabel: (status: string): string =>
    /held|review/.test(status) ? 'En revisión antes de la entrega'
      : status === 'cwc_refused' ? 'No pudimos encontrar su dirección'
      : /skipped/.test(status) ? 'No pudimos enviar esta carta'
      : /blocked/.test(status) ? 'No enviada'
      : 'No entregada',
  readersSoFar: 'Cómo han respondido las personas aquí hasta ahora',
  beFirst: 'Pocas personas han respondido todavía. Los resultados aparecen cuando haya más.',
  youreWith: (pct: number) => `El ${pct}% eligió la misma posición que usted.`,
  yourPositionSuffix: ' (su posición)',

  closedHeading: 'Este tema está cerrado',
  closedBodyActions: 'Ya no se puede escribir sobre él aquí.',
  closedBodyStories: 'Ya no está recibiendo historias.',
  closedOutcomeHeading: 'Cómo terminó',
  closedDecidedHeading: 'Este tema ya se decidió.',
  closedBothSides: 'Los dos lados',
  closedOutcome: (outcome: string, ballot = false): string =>
    ballot && outcome === 'passed' ? 'Los votantes aprobaron la medida.'
      : ballot && outcome === 'failed' ? 'Los votantes rechazaron la medida.'
      : outcome === 'passed' ? 'La legislación fue aprobada.'
      : outcome === 'failed' ? 'La legislación no fue aprobada.'
      : outcome === 'died_committee' ? 'El proyecto no pasó de su comité.'
      : outcome === 'vetoed' ? 'La legislación fue vetada.'
      : outcome === 'withdrawn' ? 'La legislación fue retirada.'
      : '',
  closedOnwardHeading: 'Adónde ir ahora',
  closedMoreFrom: (org: string) => `Campañas abiertas de ${org}`,
  closedBrowseIssues: 'Vea lo que se está decidiendo ahora',
};

export function participateCopy(language: string | null | undefined): ParticipateCopy {
  return language === 'es' ? es : en;
}
