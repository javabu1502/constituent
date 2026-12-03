/**
 * Participant-facing copy for the campaign participation flow, in the
 * campaign's language. English is the source; Spanish follows the same
 * flat, declarative register. Add a key here and to both blocks; the type
 * keeps the two in step.
 */
import { deliveryStatusLabel } from '@/lib/delivery-status';

export type CampaignLanguage = 'en' | 'es';

const en = {
  // Stance step
  positionTitle: 'What’s your position?',
  positionHelp: 'Both sides are laid out above. Your message will carry your position. My Democracy does not take a side.',
  supportLabel: 'I support this',
  supportHelp: 'Your message will express clear support and ask your officials to support it too.',
  opposeLabel: 'I oppose this',
  opposeHelp: 'Your message will express clear opposition and ask your officials to oppose it.',
  stanceSupport: 'Support',
  stanceOppose: 'Oppose',
  stanceUndecided: 'Still deciding',
  yourPosition: 'Your position:',
  change: 'Change',

  // Compose step
  followUpTitle: 'A couple quick questions',
  writing: 'Writing your message…',
  continue: 'Continue',
  whyLabel: 'Why does this matter to you?',
  whyOptional: '(optional)',
  whyPlaceholder: 'How does this affect you, your family, your community? A sentence or two is plenty.',
  oneMoment: 'One moment…',
  draftMyMessage: 'Draft my message',
  reviewBeforeAnything: 'You will see and edit the message before anything else happens. No address needed yet.',
  yourMessage: 'Your message',
  yourMessageHint: '(edit anything, these are your words)',
  greetingAdded: 'We add the greeting and each official’s name automatically. Your words above are never changed.',
  looksGoodNext: 'Looks good. Next: your address',
  redrafting: 'Redrafting…',
  redraft: 'Redraft',
  draftFailed: 'We could not draft your message. You can write it yourself below, or try again.',

  // Guided chat (compose step)
  // Asks for something that happened, not for a feeling. "Why do you care"
  // invites "because it's important", which is the one answer a letter cannot
  // use.
  guideGreeting: () => 'Hi. I’m here to help you put your own experience into this message. There is no rush, and you can skip anything.\n\nTo start: how does this issue affect you or people you know? Where you live, what you have seen, what it would change.',
  chatPlaceholder: 'Share as much or as little as you like…',
  send: 'Send',
  ratherNotSay: 'Rather not say',
  ratherNotSayInput: 'I’d rather not say.',
  guideReadyHint: 'You will see and edit the message before anything else happens.',
  guideMoreHint: 'A little more first. The message is built only from what you write here.',
  writeItMyself: 'Skip the questions and write it myself',
  back: 'Back',
  recipientsNote: (n: number) => `Congressional offices accept messages only from their own constituents, and each level of government handles different issues. This message goes to ${n === 1 ? 'the official' : `the ${n} officials`} who can act on yours:`,
  useTheGuide: 'Answer a few questions instead',
  skip: 'Skip',
  followUpHelp: 'Your answers make your letter specific. Skip anything.',

  // Form step
  errName: 'Please enter your name',
  errFullName: 'Please enter your first and last name. Congressional offices require both.',
  errTitle: 'Please select a title. Congressional offices require one to accept your message.',
  errEmail: 'Please enter your email. Congressional offices require it to accept your message.',
  errStreet: 'Please enter a valid street address',
  errCity: 'Please enter your city',
  errState: 'Please select a state',
  errZip: 'Please enter your 5-digit ZIP code. ZIP+4 is welcome.',
  prefilled: 'Your info has been filled from your account. Edit if needed.',
  title: 'Title',
  choose: 'Choose',
  yourName: 'Your Name',
  yourNamePlaceholder: 'Your full name',
  email: 'Email',
  emailRequiredNote: 'Congressional offices require an email address to accept and reply to your message. Never shared or sold.',
  emailFollowUpNote: (org: string, subject = 'this bill') => `${org} will email you when ${subject} moves to its next step. Unsubscribe anytime.`,
  organizerFallback: 'The campaign organizer',
  streetAddress: 'Street Address',
  streetPlaceholder: '123 Main St',
  city: 'City',
  state: 'State',
  selectState: 'Select state',
  zip: 'ZIP Code',
  approvedGoesToEach: 'Your approved message goes to each official with their own greeting and ask. You’ll review everything before sending.',
  findMyOfficials: 'Find My Officials',
  addressUse: 'Your address is used to find your officials and, for congressional offices, is sent with your message so they can confirm you are a constituent. See our',
  privacyPolicy: 'Privacy Policy',

  // Loading
  findingOfficials: 'Finding your officials...',
  generatingMessages: 'Writing your messages',

  // Review step
  // Says who presses send. "Messages ready" sounded queued, and the first
  // person outside the team to use it only worked out it was his job to send
  // them by clicking and seeing his mail client open.
  messagesReady: (n: number) => `${n} message${n !== 1 ? 's' : ''} ready for you to send`,
  sendEachBelow: 'Each one opens in your own email. You press send from there.',
  // The header line when the cards on screen are a mix, or all ours.
  reviewMix: (ours: number, yours: number) =>
    `We deliver ${ours} of these. ${yours === 1 ? 'The other one opens' : `The other ${yours} open`} in your email for you to send.`,
  reviewAllDelivered: 'Press Send on each one. We deliver it to the office.',
  // Group headings, by who presses send.
  groupDeliveredHeading: 'We deliver these',
  groupDeliveredHelp: 'We send these to the office for you.',
  groupSelfHeading: 'You send these from your email',
  groupSelfHelp: 'These open in your email app. Press send there.',
  walkthrough: (total: number, position: number, name: string) => `${total} to send yourself. ${position} of ${total}: ${name}`,
  walkthroughDone: (total: number) => `${total} of ${total} opened. Press send in your email to finish.`,
  placeholderBlock: 'Replace the line in brackets with your own words before you send.',
  seeTalkingPoints: 'See the talking points your messages will include',
  everythingElseYourVoice: 'Everything else is written for your voice. Edit anything before you send.',
  aiUnavailable: 'We could not draft your message just now, so we started each one from your own words.',
  makeItYourOwn: 'Please make it your own before sending. Personal words carry the most weight with officials.',
  done: 'Done',

  // Send card
  stateBadge: 'State',
  sentToCongress: 'Sent to Congress',
  sending: 'Sending',
  sendToCongress: 'Send to Congress',
  deliverSend: 'Send',
  sendEmail: 'Open in my email',
  openContactForm: 'Open Contact Form',
  visitWebsite: 'Visit Website',
  call: 'Call',
  noContactMethod: 'No contact method available',
  copied: 'Copied',
  copyMessage: 'Copy Message',
  viewEditMessage: 'View & edit message',
  subject: 'Subject',
  message: 'Message',
  cwcIdle: 'Goes straight to the office from this site. No email app needed. Your name and address are sent with it, so the text needs no signature.',
  cwcSending: 'Sending your message.',
  cwcSent: 'Sent. It usually reaches the office within minutes. A message sent overnight can arrive the next morning.',
  cwcHeld: 'Received. A reviewer checks it before it goes to the office, usually within a day.',
  cwcBlocked: 'This message could not be sent through this site.',
  webformIdle: 'My Democracy submits your message through this office’s own contact form for you. No email app needed. Your name and address go with it.',
  webformSending: 'Sending your message.',
  webformSent: 'Received. My Democracy will file it in the office’s contact form within about an hour.',
  webformHeld: 'Received. A reviewer checks it before it goes to the office, usually within a day.',

  // Done step
  sent: 'Sent',
  sentCount: (sent: number, total: number) => `${sent} of ${total} sent`,
  nothingSentYet: 'Nothing sent yet',
  inTheCount: 'Offices tally constituent messages by issue. Yours is now in the count.',
  sendWhenReady: 'You can go back and send your message whenever you are ready.',
  finishInEmail: 'Finish in your email',
  // One line per official on the done screen.
  doneSent: (name: string) => `Sent to ${name}’s office.`,
  doneSending: (name: string) => `Sending to ${name}’s office.`,
  doneLabelled: (name: string, label: string) => `${name}: ${label}.`,
  doneOpened: (name: string) => `${name}: Opened in your email. Press send there to finish.`,
  doneFormOpened: (name: string) => `${name}: Opened the office form. Submit it there to finish.`,
  doneCopied: (name: string) => `${name}: Copied. Paste it into an email and send it to finish.`,
  doneCalled: (name: string) => `${name}: Called the office.`,
  doneNotSent: (name: string) => `${name}: Not sent yet.`,
  doneGoBack: 'Go back to this message',
  statusLabel: (status: string): string => deliveryStatusLabel(status),
  readersSoFar: 'How My Democracy readers have landed so far',
  beFirst: 'Be one of the first to weigh in. Results appear once more readers have.',
  youreWith: (pct: number) => `You’re with the ${pct}%.`,
  yourPositionSuffix: ' (your position)',

  // Closed campaign (public page + embed)
  closedHeading: 'This campaign is closed',
  closedBodyActions: 'It is no longer collecting messages.',
  closedBodyStories: 'It is no longer collecting stories.',
  closedOutcomeHeading: 'How it ended',
  closedDecidedHeading: 'This question has been decided.',
  closedBothSides: 'The two sides',
  closedOutcome: (outcome: string, ballot = false): string =>
    ballot && outcome === 'passed' ? 'Voters approved the measure.'
      : ballot && outcome === 'failed' ? 'Voters rejected the measure.'
      : outcome === 'passed' ? 'The legislation passed.'
      : outcome === 'failed' ? 'The legislation failed.'
      : outcome === 'died_committee' ? 'The legislation died in committee.'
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
  positionHelp: 'Arriba se presentan los dos lados. Su mensaje llevará su posición. My Democracy no toma partido.',
  supportLabel: 'Apoyo esto',
  supportHelp: 'Su mensaje expresará un apoyo claro y pedirá a sus funcionarios que también lo apoyen.',
  opposeLabel: 'Me opongo a esto',
  opposeHelp: 'Su mensaje expresará una oposición clara y pedirá a sus funcionarios que se opongan.',
  stanceSupport: 'A favor',
  stanceOppose: 'En contra',
  stanceUndecided: 'Sin decidir',
  yourPosition: 'Su posición:',
  change: 'Cambiar',

  followUpTitle: 'Un par de preguntas rápidas',
  writing: 'Escribiendo su mensaje…',
  continue: 'Continuar',
  whyLabel: '¿Por qué le importa este tema?',
  whyOptional: '(opcional)',
  whyPlaceholder: '¿Cómo le afecta a usted, a su familia o a su comunidad? Con una o dos oraciones basta.',
  oneMoment: 'Un momento…',
  draftMyMessage: 'Redactar mi mensaje',
  reviewBeforeAnything: 'Verá y podrá editar el mensaje antes de cualquier otra cosa. Todavía no necesita dar su dirección.',
  yourMessage: 'Su mensaje',
  yourMessageHint: '(edite lo que quiera, estas son sus palabras)',
  greetingAdded: 'Nosotros agregamos el saludo y el nombre de cada funcionario. Sus palabras nunca se cambian.',
  looksGoodNext: 'Se ve bien. Siguiente: su dirección',
  redrafting: 'Redactando de nuevo…',
  redraft: 'Redactar de nuevo',
  draftFailed: 'No pudimos redactar su mensaje. Puede escribirlo usted mismo abajo o intentarlo de nuevo.',

  guideGreeting: () => 'Hola. Estoy aquí para ayudarle a poner su propia experiencia en este mensaje. No hay prisa, y puede saltarse lo que quiera.\n\nPara empezar: ¿cómo le afecta este tema a usted o a personas que conoce? Dónde vive, qué ha visto, qué cambiaría.',
  chatPlaceholder: 'Comparta tanto o tan poco como quiera…',
  send: 'Enviar',
  ratherNotSay: 'Prefiero no decirlo',
  ratherNotSayInput: 'Prefiero no decirlo.',
  guideReadyHint: 'Verá y podrá editar el mensaje antes de cualquier otra cosa.',
  guideMoreHint: 'Un poco más primero. El mensaje se construye solo con lo que usted escribe aquí.',
  writeItMyself: 'Saltar las preguntas y escribirlo yo mismo',
  back: 'Atrás',
  recipientsNote: (n: number) => `Las oficinas del Congreso aceptan mensajes solo de sus propios electores, y cada nivel de gobierno se ocupa de asuntos distintos. Este mensaje va ${n === 1 ? 'al funcionario' : `a los ${n} funcionarios`} que pueden actuar sobre el suyo:`,
  useTheGuide: 'Responder unas preguntas en su lugar',
  skip: 'Saltar',
  followUpHelp: 'Sus respuestas hacen que su carta sea específica. Sáltese lo que quiera.',

  errName: 'Escriba su nombre',
  errFullName: 'Escriba su nombre y apellido. Las oficinas del Congreso requieren ambos.',
  errTitle: 'Elija un título. Las oficinas del Congreso requieren uno para aceptar su mensaje.',
  errEmail: 'Escriba su correo electrónico. Las oficinas del Congreso lo requieren para aceptar su mensaje.',
  errStreet: 'Escriba una dirección válida',
  errCity: 'Escriba su ciudad',
  errState: 'Elija un estado',
  errZip: 'Escriba su código postal de 5 dígitos. También puede incluir los 4 dígitos extra.',
  prefilled: 'Sus datos se completaron desde su cuenta. Edítelos si hace falta.',
  title: 'Título',
  choose: 'Elegir',
  yourName: 'Su nombre',
  yourNamePlaceholder: 'Su nombre completo',
  email: 'Correo electrónico',
  emailRequiredNote: 'Las oficinas del Congreso requieren un correo electrónico para aceptar y responder su mensaje. Nunca se comparte ni se vende.',
  emailFollowUpNote: (org: string, subject = 'este proyecto de ley') => `${org} le enviará un correo cuando ${subject} avance a su siguiente paso. Puede darse de baja cuando quiera.`,
  organizerFallback: 'La organización de la campaña',
  streetAddress: 'Dirección',
  streetPlaceholder: 'Calle Principal 123',
  city: 'Ciudad',
  state: 'Estado',
  selectState: 'Seleccione el estado',
  zip: 'Código postal',
  approvedGoesToEach: 'Su mensaje aprobado se envía a cada funcionario con su propio saludo y petición. Revisará todo antes de enviarlo.',
  findMyOfficials: 'Buscar mis funcionarios',
  addressUse: 'Su dirección se usa para encontrar a sus funcionarios y, en el caso de las oficinas del Congreso, se envía con su mensaje para que confirmen que usted es un constituyente. Vea nuestra',
  privacyPolicy: 'Política de privacidad',

  findingOfficials: 'Buscando a sus funcionarios...',
  generatingMessages: 'Escribiendo sus mensajes',

  messagesReady: (n: number) => `${n} mensaje${n !== 1 ? 's' : ''} listo${n !== 1 ? 's' : ''} para que usted lo${n !== 1 ? 's' : ''} envíe`,
  sendEachBelow: 'Cada uno se abre en su propio correo. Usted lo envía desde ahí.',
  reviewMix: (ours: number, yours: number) =>
    `Nosotros entregamos ${ours} de estos. ${yours === 1 ? 'El otro se abre en su correo para que usted lo envíe' : `Los otros ${yours} se abren en su correo para que usted los envíe`}.`,
  reviewAllDelivered: 'Presione Enviar en cada uno. Nosotros lo entregamos a la oficina.',
  groupDeliveredHeading: 'Nosotros entregamos estos',
  groupDeliveredHelp: 'Los enviamos a la oficina por usted.',
  groupSelfHeading: 'Usted envía estos desde su correo',
  groupSelfHelp: 'Se abren en su aplicación de correo. Presione enviar ahí.',
  walkthrough: (total: number, position: number, name: string) => `${total} para enviar usted mismo. ${position} de ${total}: ${name}`,
  walkthroughDone: (total: number) => `${total} de ${total} abiertos. Presione enviar en su correo para terminar.`,
  placeholderBlock: 'Reemplace la línea entre corchetes con sus propias palabras antes de enviar.',
  seeTalkingPoints: 'Ver los puntos clave que incluirán sus mensajes',
  everythingElseYourVoice: 'Todo lo demás está escrito con su voz. Edite lo que quiera antes de enviar.',
  aiUnavailable: 'No pudimos redactar su mensaje en este momento, así que iniciamos cada uno con sus propias palabras.',
  makeItYourOwn: 'Hágalo suyo antes de enviarlo. Las palabras personales son las que más pesan para los funcionarios.',
  done: 'Listo',

  stateBadge: 'Estatal',
  sentToCongress: 'Enviado al Congreso',
  sending: 'Enviando',
  sendToCongress: 'Enviar al Congreso',
  deliverSend: 'Enviar',
  sendEmail: 'Abrir en mi correo',
  openContactForm: 'Abrir formulario de contacto',
  visitWebsite: 'Visitar sitio web',
  call: 'Llamar al',
  noContactMethod: 'No hay un método de contacto disponible',
  copied: 'Copiado',
  copyMessage: 'Copiar mensaje',
  viewEditMessage: 'Ver y editar mensaje',
  subject: 'Asunto',
  message: 'Mensaje',
  cwcIdle: 'Va directo a la oficina desde este sitio. No necesita una aplicación de correo. Su nombre y dirección se envían con el mensaje, así que el texto no necesita firma.',
  cwcSending: 'Enviando su mensaje.',
  cwcSent: 'Enviado. Normalmente llega a la oficina en minutos. Un mensaje enviado de noche puede llegar a la mañana siguiente.',
  cwcHeld: 'Recibido. Una persona lo revisa antes de que llegue a la oficina, normalmente dentro de un día.',
  cwcBlocked: 'Este mensaje no se pudo enviar por este sitio.',
  webformIdle: 'My Democracy envía su mensaje por el formulario de contacto de esta oficina por usted. No necesita una aplicación de correo. Su nombre y dirección van con el mensaje.',
  webformSending: 'Enviando su mensaje.',
  webformSent: 'Recibido. My Democracy lo registrará en el formulario de contacto de la oficina en aproximadamente una hora.',
  webformHeld: 'Recibido. Una persona lo revisa antes de que llegue a la oficina, normalmente dentro de un día.',

  sent: 'Enviado',
  sentCount: (sent: number, total: number) => `${sent} de ${total} enviados`,
  nothingSentYet: 'Todavía no se ha enviado nada',
  inTheCount: 'Las oficinas cuentan los mensajes de constituyentes por tema. El suyo ya está en la cuenta.',
  sendWhenReady: 'Puede volver y enviar su mensaje cuando esté listo.',
  finishInEmail: 'Termine en su correo',
  doneSent: (name: string) => `Enviado a la oficina de ${name}.`,
  doneSending: (name: string) => `Enviando a la oficina de ${name}.`,
  doneLabelled: (name: string, label: string) => `${name}: ${label}.`,
  doneOpened: (name: string) => `${name}: Abierto en su correo. Presione enviar ahí para terminar.`,
  doneFormOpened: (name: string) => `${name}: Se abrió el formulario de la oficina. Envíelo ahí para terminar.`,
  doneCopied: (name: string) => `${name}: Copiado. Péguelo en un correo y envíelo para terminar.`,
  doneCalled: (name: string) => `${name}: Llamó a la oficina.`,
  doneNotSent: (name: string) => `${name}: Todavía no se ha enviado.`,
  doneGoBack: 'Volver a este mensaje',
  statusLabel: (status: string): string =>
    /held|review/.test(status) ? 'En revisión'
      : status === 'cwc_refused' ? 'No se pudo verificar la dirección'
      : /skipped/.test(status) ? 'No pudimos enviar esto'
      : /blocked/.test(status) ? 'No enviado'
      : 'No entregado',
  readersSoFar: 'Cómo se han posicionado los lectores de My Democracy hasta ahora',
  beFirst: 'Sea de los primeros en opinar. Los resultados aparecen cuando más lectores hayan participado.',
  youreWith: (pct: number) => `Usted está con el ${pct}%.`,
  yourPositionSuffix: ' (su posición)',

  closedHeading: 'Esta campaña está cerrada',
  closedBodyActions: 'Ya no está recibiendo mensajes.',
  closedBodyStories: 'Ya no está recibiendo historias.',
  closedOutcomeHeading: 'Cómo terminó',
  closedDecidedHeading: 'Esta pregunta ya se decidió.',
  closedBothSides: 'Los dos lados',
  closedOutcome: (outcome: string, ballot = false): string =>
    ballot && outcome === 'passed' ? 'Los votantes aprobaron la medida.'
      : ballot && outcome === 'failed' ? 'Los votantes rechazaron la medida.'
      : outcome === 'passed' ? 'La legislación fue aprobada.'
      : outcome === 'failed' ? 'La legislación no fue aprobada.'
      : outcome === 'died_committee' ? 'La legislación se quedó en el comité.'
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
