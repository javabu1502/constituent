import type { Metadata } from 'next';
import { viewConfirmation } from '@/lib/send-confirmation';
import { ConfirmSendPanel } from './ConfirmSendPanel';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Confirm your letter', robots: { index: false, follow: false } };

/**
 * The link in the confirmation email lands here. Opening it changes nothing:
 * mail systems open links on their own, so the letter goes only when the
 * person presses the button.
 */
export default async function ConfirmSendPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const view = await viewConfirmation(token);
  return (
    <div className="max-w-lg mx-auto px-4 py-16">
      <ConfirmSendPanel token={token} initial={view} />
    </div>
  );
}
