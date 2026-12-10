import { CWC_COPY } from '@/lib/cwc-client';

/** Copy this component needs that the shared participate copy does not carry
 * yet. Same flat register, both languages. */
export const extraCopy = {
  en: {
    keepAnswersTitle: 'Help improve My Democracy (optional)',
    keepAnswersBody: 'Let My Democracy keep your answers to the guide\'s questions for one month. Only My Democracy staff see them. They are used to check that letters match what people said.',
    checking: CWC_COPY.checking,
    checkingHelp: 'One moment while we check how this office accepts letters.',
    heldButton: 'Not delivered yet. Being checked.',
    confirmButton: 'Check your email to send',
    openedBefore: 'Opened. Now send it from your email.',
    openedEarlier: 'Opened earlier. Send it from your email.',
    sendAgain: 'Open it again',
    shareLetter: (org: string) => `Let ${org} read my letter`,
    lockedNote: CWC_COPY.lockedNote,
    streetWarning: CWC_COPY.streetWarning,
    editAddress: 'Edit my address',
    useAnyway: 'Use this address anyway',
    unresolved: CWC_COPY.unresolvedAddress,
    unresolvedHelp: 'Until we can find your address, your letters to Congress open in your email and you send them yourself.',
    changeAddress: 'Re-enter my address',
    zipFormat: 'Please enter your 5-digit ZIP code. ZIP+4 is welcome.',
    draftFallback: 'We started your letter from your own words instead. Edit anything before you continue.',
    addressUnmatched: 'We could not find that street address, so we could not find your officials. Check the street number and spelling, then try again.',
    unresolvedStateLevel: 'We could not find this street address, so we cannot tell who represents you in your state. Check the street number and spelling. Use the street where you live.',
    lookupFailed: 'We could not look up your officials just now. Try again in a minute.',
    noOfficialsFound: 'We found no officials for this address. Check the street number and ZIP code.',
    rosterFailed: 'We could not load the list of officials for this issue. Try again in a minute.',
    noOfficialsForIssue: 'We found no officials for this issue at your address.',
    lookupFailedCheck: 'We could not look up your officials. Check your street, city and ZIP code and try again.',
    notOnTitle: (n: string) => `Your officials are not on ${n}`,
    notOnBody: (n: string) => `Right now only the members of ${n} are deciding this, and they hear only from people they represent.`,
    broaderLink: 'Write to your own officials about this',
    otherWaysLink: 'See other ways to take part',
    notPickedTitle: 'None of your officials are part of this action',
    notPickedBody: 'This action writes to specific officials, and they hear only from the people they represent. None of them represent your address.',
    notPartyBody: 'This action writes to officials from one party, and they hear only from the people they represent. None of your officials are in that group.',
    notPickedShare: (headline: string) => `"${headline}". See if your officials are part of it.`,
    routedTo: (r: string) =>
      r === 'members' ? 'Your letter goes to your legislators on this committee. It does not go to the committee address.'
      : r === 'unplaced' ? 'We could not place your address, so your letter goes to the committee. Check your address if you want it to reach your own legislators.'
      : r === 'roster_unavailable' ? 'We could not check who is on this committee, so your letter goes to the committee.'
      : 'Your legislators are not on this committee, so your letter goes to the committee.',
    wrongStateTitle: (s: string) => `This one is for people who live in ${s}`,
    wrongStateBody: (s: string) => `It is about a bill in the ${s} legislature. Only ${s} legislators vote on it. You can pass it to someone in ${s}, or find an issue your own officials are deciding.`,
    pollFootnote: (n: number) => `${n.toLocaleString()} ${n !== 1 ? 'people have' : 'person has'} answered. This is not a scientific survey.`,
    shareStance: (h: string) => `I just wrote to my officials about "${h}". You can too:`,
    sharePrompt: 'Share your position. Your name and letter are not shared.',
    wrongStateShare: (s: string, h: string) => `${s} friends: your legislators are deciding "${h}". You can write to them here.`,
  },
  es: {
    keepAnswersTitle: 'Ayude a mejorar My Democracy (opcional)',
    keepAnswersBody: 'Permita que My Democracy guarde sus respuestas a las preguntas de la guía durante un mes. Solo el personal de My Democracy las ve. Se usan para comprobar que las cartas reflejen lo que la gente dijo.',
    checking: 'Verificando las opciones de envío',
    checkingHelp: 'Un momento mientras verificamos cómo esta oficina acepta cartas.',
    heldButton: 'Aún no entregada. En revisión.',
    confirmButton: 'Revise su correo para enviarla',
    openedBefore: 'Abierta. Ahora envíela desde su correo.',
    openedEarlier: 'Abierta antes. Envíela desde su correo.',
    sendAgain: 'Abrirla de nuevo',
    shareLetter: (org: string) => `Permitir que ${org} lea mi carta`,
    lockedNote: 'En camino. Los cambios aquí ya no modifican lo que recibe la oficina.',
    streetWarning: 'Esta dirección parece una residencia estudiantil, un edificio de campus, un apartado postal, o no tiene número de casa. Las oficinas del Congreso solo aceptan cartas que traen un domicilio. Escriba la calle donde vive si puede.',
    editAddress: 'Editar mi dirección',
    useAnyway: 'Usar esta dirección de todos modos',
    unresolved: 'No pudimos encontrar esta dirección. Las oficinas del Congreso solo aceptan cartas que traen un domicilio. Si usa una residencia estudiantil o un apartado postal, escriba la calle donde vive.',
    unresolvedHelp: 'Hasta que podamos encontrar su dirección, sus cartas al Congreso se abren en su correo y usted las envía.',
    changeAddress: 'Volver a escribir mi dirección',
    zipFormat: 'Escriba su código postal de 5 dígitos. ZIP+4 también sirve.',
    draftFallback: 'Iniciamos su carta con sus propias palabras. Edite lo que quiera antes de continuar.',
    addressUnmatched: 'No pudimos encontrar esa dirección, así que no pudimos encontrar a sus funcionarios. Revise el número y la ortografía de la calle, y vuelva a intentarlo.',
    unresolvedStateLevel: 'No pudimos encontrar esta dirección, así que no sabemos quién le representa en su estado. Revise el número y la ortografía de la calle. Use la calle donde vive.',
    lookupFailed: 'No pudimos buscar a sus funcionarios en este momento. Inténtelo de nuevo en un minuto.',
    noOfficialsFound: 'No encontramos funcionarios para esta dirección. Revise el número de la calle y el código postal.',
    rosterFailed: 'No pudimos cargar la lista de funcionarios para este tema. Inténtelo de nuevo en un minuto.',
    noOfficialsForIssue: 'No encontramos funcionarios para este tema en su dirección.',
    lookupFailedCheck: 'No pudimos buscar a sus funcionarios. Revise su calle, ciudad y código postal, e inténtelo de nuevo.',
    notOnTitle: (n: string) => `Sus funcionarios no están en ${n}`,
    notOnBody: (n: string) => `Por ahora solo los miembros de ${n} deciden esto, y solo escuchan a las personas que representan.`,
    broaderLink: 'Escriba a sus propios funcionarios sobre esto',
    otherWaysLink: 'Vea otras formas de participar',
    notPickedTitle: 'Ninguno de sus funcionarios es parte de esta acción',
    notPickedBody: 'Esta acción escribe a funcionarios específicos, y ellos solo escuchan a las personas que representan. Ninguno representa su dirección.',
    notPartyBody: 'Esta acción escribe a funcionarios de un solo partido, y ellos solo escuchan a las personas que representan. Ninguno de sus funcionarios está en ese grupo.',
    notPickedShare: (headline: string) => `"${headline}". Vea si sus funcionarios son parte de esto.`,
    routedTo: (r: string) =>
      r === 'members' ? 'Su carta va a sus legisladores que están en este comité. No va a la dirección del comité.'
      : r === 'unplaced' ? 'No pudimos ubicar su dirección, así que su carta va al comité. Revise su dirección si quiere que llegue a sus propios legisladores.'
      : r === 'roster_unavailable' ? 'No pudimos comprobar quiénes están en este comité, así que su carta va al comité.'
      : 'Sus legisladores no están en este comité, así que su carta va al comité.',
    wrongStateTitle: (s: string) => `Este tema es para personas que viven en ${s}`,
    wrongStateBody: (s: string) => `Trata de un proyecto de ley en la legislatura de ${s}. Solo los legisladores de ${s} votan sobre él. Puede compartirlo con alguien en ${s}, o buscar un tema que decidan sus propios funcionarios.`,
    pollFootnote: (n: number) => `${n.toLocaleString()} ${n !== 1 ? 'personas han respondido' : 'persona ha respondido'}. No es una encuesta científica.`,
    shareStance: (h: string) => `Acabo de escribir a mis funcionarios sobre "${h}". Usted también puede:`,
    sharePrompt: 'Comparta su posición. Su nombre y su carta no se comparten.',
    wrongStateShare: (s: string, h: string) => `Amigos de ${s}: sus legisladores están decidiendo "${h}". Puede escribirles aquí.`,
  },
} as const;

/** The string-valued entries of the extra copy, whichever language. Widened to
 *  string so either language's object fits. */
export type ExtraStrings = { [K in keyof (typeof extraCopy)['en'] as (typeof extraCopy)['en'][K] extends string ? K : never]: string };
