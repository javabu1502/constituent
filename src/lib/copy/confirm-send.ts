/** Copy for /confirm-send/[token]. Flat sentences, no em dashes. */

type Lang = 'en' | 'es';

const COPY = {
  en: {
    readyTitle: 'Confirm your letter',
    readyBody: 'Press the button to confirm your email address. We send your letter to these offices after you confirm.',
    button: 'Confirm and send',
    sending: 'Sending',
    failed: 'Something went wrong. Please press the button again.',
    confirmedTitle: 'Thank you. Your email is confirmed.',
    signInNote: 'Sign in with this email address to see when each letter arrives.',
    expiredTitle: 'This link has expired',
    expiredBody: 'Links work for 7 days. Your letter was not sent. You can write it again.',
    notFoundTitle: 'We could not find this link',
    notFoundBody: 'Check that you opened the whole link from the email. Nothing was sent.',
    writeAgain: 'Write to your officials',
  },
  es: {
    readyTitle: 'Confirme su carta',
    readyBody: 'Presione el botón para confirmar su correo electrónico. Enviamos su carta a estas oficinas después de que confirme.',
    button: 'Confirmar y enviar',
    sending: 'Enviando',
    failed: 'Algo salió mal. Presione el botón otra vez.',
    confirmedTitle: 'Gracias. Su correo electrónico está confirmado.',
    signInNote: 'Inicie sesión con este correo electrónico para ver cuándo llega cada carta.',
    expiredTitle: 'Este enlace ya no funciona',
    expiredBody: 'Los enlaces funcionan durante 7 días. Su carta no se envió. Puede escribirla otra vez.',
    notFoundTitle: 'No encontramos este enlace',
    notFoundBody: 'Revise que abrió el enlace completo del correo. No se envió nada.',
    writeAgain: 'Escribir a sus funcionarios',
  },
} as const;

export function confirmCopy(lang: Lang) {
  return COPY[lang === 'es' ? 'es' : 'en'];
}

/** One plain line for what happened to a released letter. */
export function outcomeLine(outcome: string | null, lang: Lang): string {
  const es = lang === 'es';
  if (outcome === 'queued') return es ? 'Su carta va en camino.' : 'Your letter is on its way.';
  if (outcome === 'held') {
    return es
      ? 'Revisamos algunas cartas antes de enviarlas. Esto suele tardar menos de un día.'
      : 'We check some letters before they go to the office. This usually takes less than a day.';
  }
  if (outcome === 'already_delivered' || outcome === 'already_in_progress') {
    return es ? 'La oficina ya tiene una carta suya sobre esto.' : 'The office already has a letter from you about this.';
  }
  if (outcome === null) return es ? 'Esperando.' : 'Waiting.';
  return es ? 'No pudimos enviar esta carta.' : 'We could not send this letter.';
}
