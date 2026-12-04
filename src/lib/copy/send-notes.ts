/**
 * The notes a person reads on a send card when something did not go the
 * usual way, and the one-line notes about how an office is reached. English
 * is the source; Spanish follows the same flat register. The English text
 * is what the CWC and delivery code printed before there was a Spanish.
 */

export type NotesLanguage = 'en' | 'es';

const en = {
  fallbackPrefix: 'We could not deliver this letter.',
  openInEmail: 'Press Open in my email below to send it yourself.',
  cooldownTail: 'Offices count one letter per person each week, so a second one now would not add anything.',
  // The server's own sentence is English and names a day. In Spanish the
  // note is ours and carries no day.
  cooldownWhole: (serverSentence: string) => serverSentence,
  captcha: 'We could not confirm you are a person. Reload the page and try again, or press Open in my email below to send it yourself.',
  subject: 'The subject line needs at least six characters. Edit the letter and try again, or press Open in my email below to send it yourself.',
  tooMany: 'Too many sends in a short time. Wait a minute and try again, or press Open in my email below to send it yourself.',
  notFederal: 'We could not deliver this to Congress because it is not a federal matter. Your letter is below to send yourself.',
  noLastName: 'Congressional offices require a first and last name. Go back, add your last name, and try again. Or use the email option below.',
  // How an office is reached.
  stafferNote: (first: string) => `Members of Congress don't publish direct email addresses. Their staff receive constituent messages, log each one, and report the tallies to the member. Your message goes to ${first} so it is counted.`,
  captchaEmail: 'Automated form delivery unavailable. Using email instead',
  captchaForm: 'Automated form delivery unavailable. Please fill it in manually',
  copyIntoForm: 'Copy your message and paste into the contact form',
  lookForForm: 'Look for a contact form on the website',
  noMethod: 'No email or contact form available for this official',
};

export type SendNotes = typeof en;

const es: SendNotes = {
  fallbackPrefix: 'No pudimos entregar esta carta.',
  openInEmail: 'Presione Abrir en mi correo abajo para enviarla usted mismo.',
  cooldownTail: 'Las oficinas cuentan una carta por persona cada semana, así que otra ahora no sumaría nada.',
  cooldownWhole: () => 'Ya escribió a este funcionario hace poco. Las oficinas cuentan una carta por persona cada semana, así que otra ahora no sumaría nada.',
  captcha: 'No pudimos confirmar que usted es una persona. Vuelva a cargar la página e inténtelo de nuevo, o presione Abrir en mi correo abajo para enviarla usted mismo.',
  subject: 'El asunto necesita al menos seis caracteres. Edite la carta e inténtelo de nuevo, o presione Abrir en mi correo abajo para enviarla usted mismo.',
  tooMany: 'Hubo demasiados envíos en poco tiempo. Espere un minuto e inténtelo de nuevo, o presione Abrir en mi correo abajo para enviarla usted mismo.',
  notFederal: 'No pudimos entregar esto al Congreso porque no es un asunto federal. Su carta está abajo para que la envíe usted mismo.',
  noLastName: 'Las oficinas del Congreso requieren nombre y apellido. Regrese, agregue su apellido e inténtelo de nuevo. O use la opción de correo abajo.',
  stafferNote: (first: string) => `Los miembros del Congreso no publican su correo directo. Su personal recibe los mensajes de los electores, los registra y le informa al miembro cuántos llegaron. Su mensaje va a ${first} para que se cuente.`,
  captchaEmail: 'La entrega automática por formulario no está disponible. Se usa el correo',
  captchaForm: 'La entrega automática por formulario no está disponible. Llénelo a mano',
  copyIntoForm: 'Copie su mensaje y péguelo en el formulario de contacto',
  lookForForm: 'Busque un formulario de contacto en el sitio web',
  noMethod: 'No hay correo ni formulario de contacto para este funcionario',
};

export function sendNotes(lang: string | null | undefined): SendNotes {
  return lang === 'es' ? es : en;
}
