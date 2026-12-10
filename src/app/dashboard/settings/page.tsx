import { resolveOrgContext } from '@/lib/org-context';
import type { Metadata } from 'next';
import { realOrgUrl } from '@/lib/campaign-branding';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase';
import { OrgSettingsForm } from '@/components/dashboard/OrgSettingsForm';

export const metadata: Metadata = {
  title: 'Settings | My Democracy',
  description: 'Manage your organization name, logo, and branding.',
};

export default async function OrgSettingsPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const admin = createAdminClient();
  // A teammate manages their organization's settings. This read the
  // signed-in person's own profile, so a teammate (whose own profile is a
  // personal one) was turned away from the page.
  const orgCtx = await resolveOrgContext(user.id);
  const { data: profile } = await admin
    .from('profiles')
    .select('account_type, org_name, org_url, org_about, org_logo_url, brand_color')
    .eq('user_id', orgCtx.orgUserId)
    .single();

  // Constituent accounts have no org identity to manage.
  if (profile?.account_type !== 'organization') {
    redirect('/dashboard');
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-8">
      <div className="mb-6">
        <Link href="/dashboard" className="text-sm text-purple-600 dark:text-purple-400 hover:underline">
          &larr; Campaigns
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white mt-2">Settings</h1>
        <p className="text-gray-600 dark:text-gray-400 mt-1">
          Your name, logo and color appear on every campaign.
        </p>
      </div>

      <div className="bg-surface dark:bg-gray-800 rounded-2xl border border-rule dark:border-gray-700 p-6 sm:p-8">
        <OrgSettingsForm
          initial={{
            org_name: profile.org_name ?? null,
            // A reserved example domain is a seeded placeholder, never the
            // organisation's real site, so the field shows empty and the
            // greyed hint instead.
            org_url: realOrgUrl(profile.org_url as string | null),
            org_about: profile.org_about ?? null,
            org_logo_url: profile.org_logo_url ?? null,
            brand_color: profile.brand_color ?? null,
          }}
        />
      </div>
    </div>
  );
}
