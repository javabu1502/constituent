import type { Metadata } from 'next';
import { AdvocacyView } from '@/components/dashboard/AdvocacyView';
import { DemoBanner } from '@/components/demo/DemoBanner';
import { DEMO_ORG_USER_ID } from '@/lib/demo';

export const metadata: Metadata = { title: 'Live demo: advocacy | My Democracy', robots: { index: false } };

export const dynamic = 'force-dynamic';

/** Public read-only demo of the Advocacy page, scoped to the demo organization's sample campaigns. */
export default function DemoAdvocacyPage() {
  return (
    <div>
      <div className="max-w-5xl mx-auto px-4 pt-6">
        <DemoBanner />
      </div>
      <AdvocacyView orgUserId={DEMO_ORG_USER_ID} isDemo />
    </div>
  );
}
