/**
 * Interface copy for the campaign page and the small shared pieces a visitor
 * passes through on the way to the done screen: the bill tracker, the talking
 * points, the sign-on form, the share row, the donate nudge, the address
 * fields. English is the source; Spanish follows the same flat, formal
 * register as the participate copy. Add a key to both blocks; the type keeps
 * them in step.
 *
 * What an organization or an official source wrote (headlines, descriptions,
 * talking points, bill titles, the letter itself) is never in here.
 */

export type PageLanguage = 'en' | 'es';

const en = {
  // Campaign page
  logoAlt: (org: string | null | undefined) => (org ? `${org} logo` : 'Organization logo'),
  levelState: 'state',
  levelLocal: 'local',
  measure: 'Measure',
  bill: 'Bill',
  localBackground: 'What is being proposed, and who decides',
  billFallbackLabel: 'The bill:',
  billFallbackLink: 'View bill',
  personHasShared: (n: number) => `${n === 1 ? 'person has' : 'people have'} shared their story`,
  peopleWord: (n: number): string => (n === 1 ? 'person' : 'people'),
  lettersWord: (n: number): string => (n === 1 ? 'letter to an official' : 'letters to officials'),
  progressStories: (n: number) => `${n} ${n === 1 ? 'person has' : 'people have'} shared their story so far`,
  progressLetters: (n: number) => `${n} ${n === 1 ? 'person has' : 'people have'} written so far`,
  progressPeople: (n: number) => `${n} ${n === 1 ? 'person has' : 'people have'} taken part so far`,
  readTheLetter: 'Read the letter',
  signedCount: (n: number) => `${n} ${n === 1 ? 'person has' : 'people have'} signed.`,
  signTheLetter: 'Sign the letter',
  dateLocale: 'en-US',
  caseFor: 'The case for',
  caseAgainst: 'The case against',
  embedActions: (n: number): string => `${n} ${n === 1 ? 'action' : 'actions'} taken`,
  embedPowered: 'Powered by My Democracy',

  // A campaign made of actions: the list of things a visitor can do
  actionsTitle: 'Ways to take part',
  actionsNone: 'There is nothing to do here yet. Check back soon.',
  kindLetter: 'Write to your officials',
  kindStory: 'Share your story',
  kindSignon: 'Sign the letter',

  // Bill journey
  journeyTitle: (ref: string | null | undefined) => `Where ${ref ?? 'the bill'} stands`,
  journeyPassed: 'Passed',
  journeyHere: '← the bill is here',
  journeyTakeAction: (headline: string) => `${headline}: take action`,
  stepCosponsor: 'Building support among lawmakers',
  stepCommittee: 'A small committee decides if it moves forward',
  stepHouseState: 'The full state House or Assembly votes',
  stepHouse: 'The full House votes',
  stepSenate: 'The full Senate votes',
  stepPassed: 'It passed',
  stepDefault: 'Taking action',
  nowCosponsor: 'Right now, supporters are asking lawmakers to publicly back the bill. The more names on it, the better its chances.',
  nowCommittee: 'Right now, a small group of lawmakers is deciding whether this bill moves forward. If your representative is one of them, your voice counts extra.',
  nowHouse: 'Next, every member votes on the bill. That includes yours.',
  nowSenate: 'Right now, the bill needs one last vote in the Senate. Every senator gets a say, including yours.',
  nowPassed: 'The bill passed. You can thank your officials below.',
  nowDefault: 'You can write to your officials below.',

  // Talking points
  pointsTitleOrg: (org: string) => `Points ${org} asked people to raise`,
  pointsTitle: 'Points the organization asked people to raise',
  pointsSubtitle: 'Your letter includes these points and your own reasons. You edit it before sending.',
  pointsSubtitleFit: 'Your letter draws on these points where they fit, along with your own reasons. You edit it before sending.',
  pointsSubtitleChoice: 'What this organization is asking people to raise.',

  // Sign-on
  chooseSignTitle: 'Add your name',
  chooseSignBlurb: 'Sign the letter as it is written.',
  chooseWriteTitle: 'Write your own',
  chooseWriteBlurb: 'Start from the talking points and write your own.',
  signAddName: 'Add your name',
  signFullName: 'Full name',
  signEmail: 'Email',
  signStreet: 'Street address',
  signCity: 'City',
  signState: 'State',
  signZip: 'ZIP',
  signShowName: 'Show my name on this page. Your address is never shown here.',
  signAdding: 'Adding your name...',
  signSubmit: 'Add my name to the letter',
  signFailed: 'We could not add your name just now.',
  signDoneTitle: 'Your name is on the letter.',
  signOrgFallback: 'The organization',
  signOrgFallbackLower: 'the organization',
  signDoneResolved: (org: string) => `${org} will send it to the legislators who represent you.`,
  signDoneUnresolved: (org: string) => `We could not tell who represents you from that address, so ${org} will check it before the letter is sent.`,
  signConsent: (who: string) => `Your name and address go to your lawmakers with this letter, and to ${who}.`,
  signConsentOrgFallback: 'the organization running this letter',

  // Participate flow, where it still spoke English
  findIssueForState: 'Find an issue for your state',
  wrongAddress: 'I entered the wrong address',
  tryDifferentAddress: 'Try a different address',
  noTargetShare: (headline: string, committee: string) => `"${headline}" is in front of ${committee} right now. If your rep is on the committee, they need to hear from you.`,

  // Share row
  sharePromptDefault: 'Spread the word',
  shareEmail: 'Email',
  shareCopyLink: 'Copy link',
  shareCopied: 'Copied',
  shareNative: 'Share…',
  copyLinkButton: 'Copy link',
  copiedButton: 'Copied',

  // Donate nudge
  nudgeText: 'My Democracy is funded by the people who use it. You can donate here.',
  nudgeDonate: 'Donate',
  nudgeLater: 'Maybe later',
  nudgeDismiss: 'Dismiss',

  // Senator whose office does not take CWC letters
  adoptionIntro: (lastName: string) => `Senator ${lastName}'s office does not accept letters delivered by sites like this one. This letter opens in your email instead.`,
  adoptionCheckbox: 'Add my name to a request asking this office to accept them.',
  adoptionSigned: 'Your name was added to the request when you sent your letter.',
  adoptionUnsigned: 'If this box is checked, we give the office your name as one of the people who asked. Your letter is not changed.',

  // Address fields
  addrOptionalManual: 'Optional - add your address to find your officials',
  addrOptional: 'Optional: add your address to find your officials',
  addrStreet: 'Street Address',
  addrStreetPh: '123 Main St',
  addrCity: 'City',
  addrCityPh: 'Springfield',
  addrState: 'State',
  addrStatePh: 'Select state',
  addrZip: 'ZIP Code',
  addrZipPh: '62704',
  addrUseSearch: 'Use address search instead',
  addrSearchPh: 'Start typing your address...',
  addrManual: 'Enter address manually',
};

export type CampaignPageCopy = typeof en;

const es: CampaignPageCopy = {
  logoAlt: (org) => (org ? `Logotipo de ${org}` : 'Logotipo de la organización'),
  levelState: 'Su estado',
  levelLocal: 'Local',
  measure: 'Medida',
  bill: 'Proyecto',
  localBackground: 'Qué se propone y quién decide',
  billFallbackLabel: 'El proyecto de ley:',
  billFallbackLink: 'Ver el proyecto de ley',
  personHasShared: (n) => `${n === 1 ? 'persona ha compartido' : 'personas han compartido'} su historia`,
  peopleWord: (n) => (n === 1 ? 'persona' : 'personas'),
  lettersWord: (n) => (n === 1 ? 'carta a un funcionario' : 'cartas a funcionarios'),
  progressStories: (n) => `${n} ${n === 1 ? 'persona ha compartido' : 'personas han compartido'} su historia hasta ahora`,
  progressLetters: (n) => `${n} ${n === 1 ? 'persona ha escrito' : 'personas han escrito'} hasta ahora`,
  progressPeople: (n) => `${n} ${n === 1 ? 'persona ha participado' : 'personas han participado'} hasta ahora`,
  readTheLetter: 'Lea la carta',
  signedCount: (n) => `${n} ${n === 1 ? 'persona ha firmado' : 'personas han firmado'}.`,
  signTheLetter: 'Firme la carta',
  dateLocale: 'es-US',
  caseFor: 'Argumentos a favor',
  caseAgainst: 'Argumentos en contra',
  embedActions: (n) => `${n} ${n === 1 ? 'acción realizada' : 'acciones realizadas'}`,
  embedPowered: 'Con tecnología de My Democracy',

  actionsTitle: 'Formas de participar',
  actionsNone: 'Todavía no hay nada que hacer aquí. Vuelva pronto.',
  kindLetter: 'Escriba a sus funcionarios',
  kindStory: 'Comparta su historia',
  kindSignon: 'Firme la carta',
  journeyTitle: (ref) => `En qué etapa está ${ref ?? 'el proyecto de ley'}`,
  journeyPassed: 'Aprobado',
  journeyHere: '← el proyecto está aquí',
  journeyTakeAction: (headline) => `${headline}: actúe`,
  stepCosponsor: 'Se busca el apoyo de los legisladores',
  stepCommittee: 'Un comité pequeño decide si avanza',
  stepHouseState: 'La Cámara o la Asamblea estatal en pleno vota',
  stepHouse: 'La Cámara de Representantes en pleno vota',
  stepSenate: 'El Senado en pleno vota',
  stepPassed: 'Fue aprobado',
  stepDefault: 'Se está actuando',
  nowCosponsor: 'Ahora mismo, quienes lo apoyan piden a los legisladores que respalden el proyecto en público. Cuantos más nombres tenga, mejores son sus posibilidades.',
  nowCommittee: 'Ahora mismo, un grupo pequeño de legisladores decide si este proyecto avanza. Si su representante es uno de ellos, su voz cuenta más.',
  nowHouse: 'Lo siguiente es que cada miembro vote sobre el proyecto. Eso incluye a su representante.',
  nowSenate: 'Ahora mismo, el proyecto necesita una última votación en el Senado. Cada senador opina, incluido el suyo.',
  nowPassed: 'El proyecto fue aprobado. Más abajo puede dar las gracias a sus funcionarios.',
  nowDefault: 'Más abajo puede escribir a sus funcionarios.',

  pointsTitleOrg: (org) => `Puntos que ${org} pidió que se planteen`,
  pointsTitle: 'Puntos que la organización pidió que se planteen',
  pointsSubtitle: 'Su carta incluye estos puntos y sus propias razones. Usted la edita antes de enviarla.',
  pointsSubtitleFit: 'Su carta se basa en estos puntos cuando encajan, junto con sus propias razones. Usted la edita antes de enviarla.',
  pointsSubtitleChoice: 'Lo que esta organización pide que se plantee.',

  chooseSignTitle: 'Agregue su nombre',
  chooseSignBlurb: 'Firme la carta tal como está escrita.',
  chooseWriteTitle: 'Escriba la suya',
  chooseWriteBlurb: 'Empiece con los puntos de la organización y escriba su propia carta.',
  signAddName: 'Agregue su nombre',
  signFullName: 'Nombre completo',
  signEmail: 'Correo electrónico',
  signStreet: 'Dirección',
  signCity: 'Ciudad',
  signState: 'Estado',
  signZip: 'Código postal',
  signShowName: 'Mostrar mi nombre en esta página. Su dirección nunca se muestra aquí.',
  signAdding: 'Agregando su nombre...',
  signSubmit: 'Agregar mi nombre a la carta',
  signFailed: 'No pudimos agregar su nombre en este momento.',
  signDoneTitle: 'Su nombre está en la carta.',
  signOrgFallback: 'La organización',
  signOrgFallbackLower: 'la organización',
  signDoneResolved: (org) => `${org} la enviará a los legisladores que le representan.`,
  signDoneUnresolved: (org) => `No pudimos saber quién le representa con esa dirección, así que ${org} la revisará antes de enviar la carta.`,
  signConsent: (who) => `Su nombre y dirección van a sus legisladores con esta carta, y a ${who}.`,
  signConsentOrgFallback: 'la organización que envía esta carta',

  findIssueForState: 'Buscar un tema para su estado',
  wrongAddress: 'Escribí la dirección equivocada',
  tryDifferentAddress: 'Probar con otra dirección',
  noTargetShare: (headline, committee) => `"${headline}" está ahora ante ${committee}. Si su representante está en el comité, necesita saber de usted.`,

  sharePromptDefault: 'Corra la voz',
  shareEmail: 'Correo',
  shareCopyLink: 'Copiar enlace',
  shareCopied: 'Copiado',
  shareNative: 'Compartir…',
  copyLinkButton: 'Copiar enlace',
  copiedButton: 'Copiado',

  nudgeText: 'My Democracy se financia con aportes de las personas que la usan. Puede donar aquí.',
  nudgeDonate: 'Donar',
  nudgeLater: 'Quizás más tarde',
  nudgeDismiss: 'Cerrar',

  adoptionIntro: (lastName) => `La oficina de Sen. ${lastName} no acepta cartas entregadas por sitios como este. Esta carta se abre en su correo.`,
  adoptionCheckbox: 'Agregar mi nombre a una solicitud para que esta oficina las acepte.',
  adoptionSigned: 'Su nombre se agregó a la solicitud cuando usted envió su carta.',
  adoptionUnsigned: 'Si esta casilla está marcada, damos a la oficina su nombre como uno de quienes lo pidieron. Su carta no cambia.',

  addrOptionalManual: 'Opcional: agregue su dirección para encontrar a sus funcionarios',
  addrOptional: 'Opcional: agregue su dirección para encontrar a sus funcionarios',
  addrStreet: 'Dirección',
  addrStreetPh: 'Calle Principal 123',
  addrCity: 'Ciudad',
  addrCityPh: 'Springfield',
  addrState: 'Estado',
  addrStatePh: 'Seleccione el estado',
  addrZip: 'Código postal',
  addrZipPh: '62704',
  addrUseSearch: 'Usar la búsqueda de dirección',
  addrSearchPh: 'Empiece a escribir su dirección...',
  addrManual: 'Escribir la dirección a mano',
};

export function campaignPageCopy(language: string | null | undefined): CampaignPageCopy {
  return language === 'es' ? es : en;
}
