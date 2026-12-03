import type { Metadata } from 'next';
import { parsePeriod } from '@/lib/report-period';
import { OrgReportView } from '@/components/dashboard/OrgReportView';
import { DemoBanner } from '@/components/demo/DemoBanner';
import { DEMO_ORG_USER_ID, DEMO_ORG_NAME } from '@/lib/demo';

export const metadata: Metadata = { title: 'Live demo: organization impact report | My Democracy', robots: { index: false } };

export const dynamic = 'force-dynamic';

/**
 * Public read-only demo of the org-wide funder report, built from the demo
 * org's sample portfolio.
 */
export default async function DemoOrgReportPage({ searchParams }: { searchParams: Promise<{ from?: string | string[]; to?: string | string[] }> }) {
  const sp = await searchParams;
  return (
    <div>
      <div className="max-w-4xl mx-auto px-4 pt-6 no-print">
        <DemoBanner />
      </div>
      <OrgReportView period={parsePeriod(sp.from, sp.to)} orgUserId={DEMO_ORG_USER_ID} fallbackOrgName={DEMO_ORG_NAME} backHref="/demo/dashboard" />
    </div>
  );
}
