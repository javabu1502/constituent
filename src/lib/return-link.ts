/**
 * Helpers for the route back to a person's letters: the sign-in page with
 * their address filled in. Nothing here carries a token. The link only opens
 * the page; the person still asks for a code themselves.
 */

// No whitespace, markup characters, quotes or backslashes anywhere.
const EMAIL_RE = /^[^\s@<>"`\\()]+@[^\s@<>"`\\()]+\.[^\s@<>"`\\()]+$/;

/** Trim and lowercase, the form sign-in stores and compares. */
export function normalizeEmail(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/** A normalised address, or null when it is not shaped like one. */
export function parseEmailParam(value: string | null | undefined): string | null {
  const email = normalizeEmail(value);
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

/** Same-site relative paths only. Backslashes are read as slashes by browsers. */
export function safeRedirectPath(raw: string | null | undefined, fallback = '/dashboard'): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return fallback;
  return raw;
}

/** Sign-in page path with the address prefilled. Pass a base URL for emails. */
export function signInHref(email: string, base = ''): string {
  const clean = parseEmailParam(email);
  const root = base.replace(/\/+$/, '');
  return clean ? `${root}/login?email=${encodeURIComponent(clean)}` : `${root}/login`;
}

/** True only for a signed-out visitor who gave a usable address. */
export function shouldShowReturnLine(signedIn: boolean | null, email: string | null | undefined): boolean {
  return signedIn === false && parseEmailParam(email) !== null;
}

/** Escape a value for a Postgres ILIKE pattern that must match exactly. */
export function ilikeExact(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export const RETURN_LINE = {
  en: { before: 'To see your letters later, ', link: 'sign in', after: ' with this email. We will send you a code.' },
  es: { before: 'Para ver sus cartas más adelante, ', link: 'inicie sesión', after: ' con este correo electrónico. Le enviaremos un código.' },
} as const;
