import type { Metadata } from 'next';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { HomeTrends } from '@/components/trends/HomeTrends';
import { US_STATES } from '@/lib/constants';
import { StatePicker } from '@/components/ui/StatePicker';
import { createAdminClient } from '@/lib/supabase';

/**
 * The root layout deliberately sets no canonical, because every page without
 * its own would have inherited it and claimed to be a duplicate of this one.
 * So the home page declares its own.
 */
export const metadata: Metadata = {
  alternates: { canonical: '/' },
};

const organizationJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'My Democracy',
  url: 'https://www.mydemocracy.app',
  logo: 'https://www.mydemocracy.app/icon.svg',
  description:
    'Find out who represents you, see what they\'re voting on, and send them a message in minutes.',
  sameAs: ['https://x.com/mydemocracyapp'],
};

const faqItems = [
  {
    question: 'How do I contact my representative?',
    answer:
      'Enter your home address on our Contact page and we\'ll find your federal and state representatives. Then choose an issue and say why it matters to you. You get a draft you can edit and send by email, or use as a script for a phone call.',
  },
  {
    question: 'Is My Democracy free?',
    answer:
      'Yes. My Democracy is free, and you do not need an account to look up your officials or send them a message.',
  },
  {
    question: 'How does My Democracy work?',
    answer:
      'Enter your address to find your elected officials at every level of government. Pick the issue you care about and say why it matters to you. You get a draft letter for each official, which you edit and send by email or phone.',
  },
];

const faqJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqItems.map((item) => ({
    '@type': 'Question',
    name: item.question,
    acceptedAnswer: {
      '@type': 'Answer',
      text: item.answer,
    },
  })),
};

export default async function HomePage() {
  // Fetch aggregate stats for social proof
  let totalMessages = 0;
  let statesActive = 0;
  let totalCampaigns = 0;
  try {
    const admin = createAdminClient();
    // Demo/sandbox campaigns (slug prefix "demo-") never count toward public
    // social proof — same rule as /api/trends.
    const { data: demoCampaigns } = await admin.from('campaigns').select('id').like('slug', 'demo-%');
    const demoIds = (demoCampaigns ?? []).map((c) => c.id as string);
    const demoFilter = demoIds.length ? `campaign_id.is.null,campaign_id.not.in.(${demoIds.join(',')})` : null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const excludeDemo = <T,>(q: T): T => (demoFilter ? (q as any).or(demoFilter) : q);

    const [msgResult, stateResult, campResult] = await Promise.all([
      excludeDemo(admin.from('messages').select('*', { count: 'exact', head: true })),
      excludeDemo(admin.from('messages').select('advocate_state')),
      admin.from('campaigns').select('*', { count: 'exact', head: true }).eq('status', 'active').eq('is_official', true),
    ]);
    totalMessages = msgResult.count ?? 0;
    const uniqueStates = new Set((stateResult.data ?? []).map(r => r.advocate_state).filter(Boolean));
    statesActive = uniqueStates.size;
    totalCampaigns = campResult.count ?? 0;
  } catch {
    // Stats are non-critical — show zeros if fetch fails
  }
  return (
    <div className="flex flex-col min-h-screen">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(organizationJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />

      {/* Hero Section */}
      <section className="py-16 sm:py-24 px-4 bg-background dark:bg-gray-900 border-b border-gray-900 dark:border-gray-700">
        <div className="max-w-4xl mx-auto text-center">
          <h1 className="text-4xl sm:text-5xl md:text-6xl font-bold text-gray-900 dark:text-white mb-6 leading-tight">
            {/* Changed 2026-12-02 at Jared's request, from "Your voice
                matters. Make it heard." (kept on 2026-09-18). */}
            Write to the people
            <br />
            <span className="text-purple-600 dark:text-purple-400">who represent you.</span>
          </h1>
          <p className="text-lg sm:text-xl text-gray-600 dark:text-gray-300 mb-10 max-w-2xl mx-auto leading-relaxed">
            See the big questions your representatives are deciding,
            hear both sides, and tell them where you stand.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link href="/contact">
              <Button size="lg" className="text-lg px-8 py-4">
                Write to Your Officials
              </Button>
            </Link>
            <Link href="/issues">
              <Button variant="secondary" size="lg" className="text-lg px-8 py-4">
                Weigh In on the Issues
              </Button>
            </Link>
          </div>

          {/* Social proof stats */}
          {totalMessages >= 100 && (
            <div className="flex items-center justify-center gap-8 sm:gap-12 mt-10 pt-8 border-t border-purple-200 dark:border-gray-700">
              <div className="text-center">
                <div className="text-2xl sm:text-3xl font-bold text-purple-700 dark:text-purple-300">
                  {totalMessages.toLocaleString()}
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Messages Sent</div>
              </div>
              <div className="text-center">
                <div className="text-2xl sm:text-3xl font-bold text-purple-700 dark:text-purple-300">
                  {statesActive}
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">States Active</div>
              </div>
              {totalCampaigns > 0 && (
                <div className="text-center">
                  <div className="text-2xl sm:text-3xl font-bold text-purple-700 dark:text-purple-300">
                    {totalCampaigns}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Open Issues</div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* How It Works */}
      <section className="py-12 px-4 bg-surface dark:bg-gray-900">
        <div className="max-w-4xl mx-auto">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white text-center mb-8">How It Works</h2>
          <div className="grid sm:grid-cols-3 gap-6">
            <div className="text-center">
              <div className="w-12 h-12 bg-purple-100 dark:bg-purple-900 rounded-full flex items-center justify-center mx-auto mb-3">
                <span className="text-lg font-bold text-purple-600 dark:text-purple-400">1</span>
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-white mb-1">Enter your address</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                We find your elected officials at every level of government.
              </p>
            </div>
            <div className="text-center">
              <div className="w-12 h-12 bg-purple-100 dark:bg-purple-900 rounded-full flex items-center justify-center mx-auto mb-3">
                <span className="text-lg font-bold text-purple-600 dark:text-purple-400">2</span>
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-white mb-1">Pick your issue</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Pick the issue, add why you care, and get a distinct letter for each official.
              </p>
            </div>
            <div className="text-center">
              <div className="w-12 h-12 bg-purple-100 dark:bg-purple-900 rounded-full flex items-center justify-center mx-auto mb-3">
                <span className="text-lg font-bold text-purple-600 dark:text-purple-400">3</span>
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-white mb-1">Review and send</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Edit if you want, then send your message via email or phone. Takes under 5 minutes.
              </p>
            </div>
          </div>
          <div className="text-center mt-8">
            <Link
              href="/contact"
              className="inline-block px-6 py-3 bg-purple-600 hover:bg-purple-700 text-white font-medium rounded-lg transition-colors"
            >
              Get Started
            </Link>
          </div>
        </div>
      </section>

      {/* Trending Issues */}
      <HomeTrends />

      {/* Explore Your State */}
      <section className="py-12 px-4 bg-gray-50 dark:bg-gray-800">
        <div className="max-w-4xl mx-auto">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2">Explore Your State</h2>
          <p className="text-gray-500 dark:text-gray-400 text-sm mb-6">
            Voting rules, election dates, and representatives for every state.
          </p>
          <StatePicker />
          {/* Hidden links for SEO crawlers */}
          <div className="sr-only">
            {US_STATES.map((s) => (
              <a key={s.code} href={`/states/${s.name.toLowerCase().replace(/\s+/g, '-')}`}>
                {s.name}
              </a>
            ))}
          </div>
        </div>
      </section>

      {/* The "Your Complete Civic Dashboard" section stood here: five cards
          for voting records, campaign finance, lobbying, bill tracking and
          news. Removed 2026-11-12 because the page had grown busy and those
          are all things to read about an official, which is not what anyone
          comes here to do. Every page it linked to is still live and reached
          from the nav and the footer. */}

      {/* For advocacy organizations */}
      {/*
        Campaign creation has always been gated to organization accounts: an
        individual who clicks through gets an explainer, not the form. This
        section used to invite everyone to "Start a Campaign" anyway, which
        walked constituents into that wall. It now says who campaigns are for
        before the click, and gives individuals the thing that is actually
        theirs to do.
      */}
      <section className="py-16 sm:py-20 px-4 bg-gray-900 dark:bg-gray-800 text-white on-ink">
        <div className="max-w-4xl mx-auto">
          <p className="label mb-3">For advocacy organizations</p>
          <h2 className="text-4xl sm:text-5xl font-extrabold tracking-tighter leading-[0.98] mb-5 max-w-[18ch]">
            Run a campaign without form letters.
          </h2>
          <p className="text-lg leading-relaxed text-gray-200 mb-8 max-w-[60ch]">
            Nonprofits, advocacy groups and civic organizations create a campaign page and share one link. Every
            supporter writes their own letter, in their own words, to their own representatives. You see where they
            live, by legislative district.
          </p>

          <div className="grid sm:grid-cols-3 gap-6 mb-10">
            <div>
              <p className="label mb-2">One link</p>
              <p className="text-sm leading-relaxed text-gray-200">
                Share it anywhere, or embed the form on your own site.
              </p>
            </div>
            <div>
              <p className="label mb-2">Real letters</p>
              <p className="text-sm leading-relaxed text-gray-200">
                Each one personal and routed to that person&apos;s own officials, in the words they chose.
              </p>
            </div>
            <div>
              <p className="label mb-2">Your districts</p>
              <p className="text-sm leading-relaxed text-gray-200">
                See which Senate and Assembly districts your supporters are in.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <Link
              href="/for-organizations#apply"
              className="label-lg px-6 py-3.5 bg-purple-600 hover:bg-purple-500 text-white text-center transition-colors"
            >
              Apply for an org account
            </Link>
            <Link
              href="/for-organizations"
              className="label-lg px-6 py-3.5 border border-white/40 hover:bg-white/10 text-white text-center transition-colors"
            >
              Browse campaigns
            </Link>
          </div>

          <p className="mt-8 pt-6 border-t border-white/20 text-sm text-gray-300">
            Not with an organization? Weighing in on an issue or{' '}
            <Link href="/contact" className="underline underline-offset-2 hover:no-underline">
              writing to your own officials
            </Link>{' '}
            takes about two minutes, and needs no account.
          </p>
        </div>
      </section>

      {/* Learn & Take Action */}
      <section className="py-16 sm:py-20 px-4 bg-surface dark:bg-gray-900">
        <div className="max-w-4xl mx-auto">
          <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white text-center mb-4">
            Learn &amp; Take Action
          </h2>
          <p className="text-gray-500 dark:text-gray-400 text-center mb-12 max-w-xl mx-auto">
            Short guides on contacting officials, following bills, and voting
          </p>

          <div className="grid sm:grid-cols-2 gap-6">
            <Link href="/guides/write-effective-letter-to-congress" className="bg-surface dark:bg-gray-700 rounded-2xl p-6 border border-gray-200 dark:border-gray-600 hover:border-purple-300 dark:hover:border-purple-600 transition-colors">
              <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900 rounded-xl flex items-center justify-center mb-4">
                <svg className="w-5 h-5 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                </svg>
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-white mb-1">
                Write an Effective Letter
              </h3>
              <p className="text-gray-600 dark:text-gray-300 text-sm leading-relaxed">
                Tips for writing messages that get noticed by your officials.
              </p>
            </Link>

            <Link href="/guides/how-a-bill-becomes-law" className="bg-surface dark:bg-gray-700 rounded-2xl p-6 border border-gray-200 dark:border-gray-600 hover:border-purple-300 dark:hover:border-purple-600 transition-colors">
              <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900 rounded-xl flex items-center justify-center mb-4">
                <svg className="w-5 h-5 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-white mb-1">
                How a Bill Becomes Law
              </h3>
              <p className="text-gray-600 dark:text-gray-300 text-sm leading-relaxed">
                Understand the legislative process from introduction to signing.
              </p>
            </Link>

            <Link href="/guides/tell-your-story" className="bg-surface dark:bg-gray-700 rounded-2xl p-6 border border-gray-200 dark:border-gray-600 hover:border-purple-300 dark:hover:border-purple-600 transition-colors">
              <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900 rounded-xl flex items-center justify-center mb-4">
                <svg className="w-5 h-5 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                </svg>
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-white mb-1">
                Tell Your Story
              </h3>
              <p className="text-gray-600 dark:text-gray-300 text-sm leading-relaxed">
                Personal stories are what move legislators to act.
              </p>
            </Link>

            <Link href="/guides/how-to-run-a-successful-campaign" className="bg-surface dark:bg-gray-700 rounded-2xl p-6 border border-gray-200 dark:border-gray-600 hover:border-purple-300 dark:hover:border-purple-600 transition-colors">
              <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900 rounded-xl flex items-center justify-center mb-4">
                <svg className="w-5 h-5 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z" />
                </svg>
              </div>
              <h3 className="font-semibold text-gray-900 dark:text-white mb-1">
                Run a Successful Campaign
              </h3>
              <p className="text-gray-600 dark:text-gray-300 text-sm leading-relaxed">
                Rally others around your issue with a shareable campaign.
              </p>
            </Link>
          </div>

          <div className="text-center mt-8">
            <Link
              href="/guides"
              className="inline-flex items-center gap-1 text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 font-medium transition-colors"
            >
              View All Guides
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
              </svg>
            </Link>
          </div>
        </div>
      </section>

      {/* Support band */}
      <section className="py-12 px-4 bg-amber-50 dark:bg-amber-900/10 border-y border-amber-100 dark:border-amber-900/30">
        <div className="max-w-2xl mx-auto text-center">
          <div className="w-12 h-12 bg-amber-100 dark:bg-amber-900/40 rounded-full flex items-center justify-center mx-auto mb-5">
            <svg className="w-6 h-6 text-amber-600 dark:text-amber-400" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M3.172 5.172a4 4 0 015.656 0L10 6.343l1.172-1.171a4 4 0 115.656 5.656L10 17.657l-6.828-6.829a4 4 0 010-5.656z" />
            </svg>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mb-3">
            Funded by the people who use it
          </h2>
          <p className="text-gray-600 dark:text-gray-300 mb-6 leading-relaxed">
            My Democracy takes no ads and never sells your data. Donations from people like you
            are what keep these tools free for everyone.
          </p>
          <a
            href="https://buymeacoffee.com/mydemocracy"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-6 py-3 bg-amber-500 hover:bg-amber-600 text-white font-semibold rounded-lg transition-colors"
          >
            <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M3.172 5.172a4 4 0 015.656 0L10 6.343l1.172-1.171a4 4 0 115.656 5.656L10 17.657l-6.828-6.829a4 4 0 010-5.656z" />
            </svg>
            Support My Democracy
          </a>
        </div>
      </section>

      {/* Privacy Section */}
      <section className="py-16 sm:py-20 px-4 bg-gray-50 dark:bg-gray-800">
        <div className="max-w-2xl mx-auto text-center">
          <div className="w-12 h-12 bg-purple-100 dark:bg-purple-900 rounded-full flex items-center justify-center mx-auto mb-6">
            <svg className="w-6 h-6 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
            Your privacy
          </h2>
          <p className="text-gray-600 dark:text-gray-300 leading-relaxed mb-4">
            Your data is never sold. Your address is used to find your
            officials. When you send a message to a congressional office
            through this site, your address goes to that office, and we
            remove it from our delivery records 30 days after the delivery
            is settled. With an account, your address is saved so your
            dashboard can show your officials. You can delete your data
            anytime.
          </p>
          <Link
            href="/privacy"
            className="inline-flex items-center gap-1 text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 font-medium transition-colors"
          >
            Learn more about how we protect your data
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
            </svg>
          </Link>
        </div>
      </section>

      {/* FAQ Section */}
      <section className="py-16 sm:py-20 px-4 bg-surface dark:bg-gray-900">
        <div className="max-w-3xl mx-auto">
          <h2 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white text-center mb-10">
            Frequently Asked Questions
          </h2>
          <div className="space-y-6">
            {faqItems.map((item) => (
              <div
                key={item.question}
                className="bg-surface dark:bg-gray-700 rounded-2xl p-6 border border-gray-200 dark:border-gray-600"
              >
                <h3 className="font-semibold text-gray-900 dark:text-white mb-2">
                  {item.question}
                </h3>
                <p className="text-gray-600 dark:text-gray-300 text-sm leading-relaxed">
                  {item.answer}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-16 sm:py-20 px-4 bg-purple-600">
        <div className="max-w-3xl mx-auto text-center">
          <h2 className="text-2xl sm:text-3xl font-bold text-white mb-4">
            Write to your officials
          </h2>
          <p className="text-purple-100 mb-8 text-lg">
            It takes about two minutes and needs no account.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Link href="/contact">
              <Button
                variant="secondary"
                size="lg"
                className="bg-white text-purple-600 hover:bg-purple-50 border-white text-lg px-8"
              >
                Get Started
              </Button>
            </Link>
            <Link href="/signup">
              <Button
                variant="secondary"
                size="lg"
                className="bg-transparent text-white hover:bg-purple-700 border-white text-lg px-8 border"
              >
                Create Account
              </Button>
            </Link>
          </div>
        </div>
      </section>

    </div>
  );
}
