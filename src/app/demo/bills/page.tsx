import type { Metadata } from 'next';
import { BillsView } from '@/components/dashboard/BillsView';
import { DemoBanner } from '@/components/demo/DemoBanner';
import { DEMO_ORG_USER_ID } from '@/lib/demo';

export const metadata: Metadata = { title: 'Live demo: bills | My Democracy', robots: { index: false } };

export const dynamic = 'force-dynamic';

/** Public read-only demo of the Bills page, scoped to the demo organization's sample campaigns. Not linked yet. */
export default function DemoBillsPage() {
  return (
    <div>
      <div className="max-w-5xl mx-auto px-4 pt-6">
        <DemoBanner />
      </div>
      <BillsView orgUserId={DEMO_ORG_USER_ID} isDemo />
    </div>
  );
}
