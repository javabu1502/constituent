import { looksSpanish } from '@/lib/interview-handoff';
import { participateCopy } from '@/lib/copy/participate';

/** Name, title and email checks for the details step. Returns the error to show, or null. */
export function identityError(
  f: { userName: string; userPrefix: string; userEmail: string },
  cwcRequired: boolean,
  lang: 'en' | 'es' = 'en',
): string | null {
  const t = participateCopy(lang);
  if (!f.userName.trim()) return t.errName;
  if (cwcRequired && f.userName.trim().split(/\s+/).length < 2) return t.errFullName;
  if (cwcRequired && !f.userPrefix) return t.errTitle;
  if (cwcRequired && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.userEmail.trim())) return t.errEmail;
  return null;
}

/** The language the person wrote the interview in; English when there was no interview. */
export function transcriptLanguage(transcript: { role: string; content: string }[] | null | undefined): 'en' | 'es' {
  const text = (transcript ?? []).filter((m) => m.role === 'user').map((m) => m.content).join(' ');
  return looksSpanish(text) ? 'es' : 'en';
}
