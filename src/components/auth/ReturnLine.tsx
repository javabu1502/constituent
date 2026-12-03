import Link from 'next/link';
import { RETURN_LINE, shouldShowReturnLine, signInHref } from '@/lib/return-link';

/**
 * One line on a done screen. Shown only to a signed-out visitor who gave an
 * email; `signedIn` is null until the session check has finished.
 */
export function ReturnLine({
  signedIn,
  email,
  lang = 'en',
  className = '',
}: {
  signedIn: boolean | null;
  email: string | null | undefined;
  lang?: 'en' | 'es';
  className?: string;
}) {
  if (!shouldShowReturnLine(signedIn, email)) return null;
  const c = RETURN_LINE[lang];
  return (
    <p className={className || 'text-xs text-gray-500 dark:text-gray-400 text-center mb-4'}>
      {c.before}
      <Link href={signInHref(email as string)} className="text-purple-600 dark:text-purple-400 hover:underline font-medium">
        {c.link}
      </Link>
      {c.after}
    </p>
  );
}
