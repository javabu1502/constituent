import Link from 'next/link';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy | My Democracy',
  description: 'How My Democracy handles your data. What we store when you send a message, how we use it, and how to request deletion. We never sell your data.',
};

// The day the organization letter change takes effect. Change this at merge.
const EFFECTIVE_DATE = 'December 5, 2026';
// Month shown at the top of the page.
const LAST_UPDATED = 'December 2026';

export default function PrivacyPage() {
  return (
    <div className="py-12 px-4">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white mb-2">
          Privacy Policy
        </h1>
        <p className="text-gray-500 dark:text-gray-400 mb-10">
          Last updated: {LAST_UPDATED}
        </p>

        <div className="prose prose-gray dark:prose-invert max-w-none">
          {/* How We Find Your Officials */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </span>
              How We Find Your Officials
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>
                <strong className="text-gray-900 dark:text-white">You enter your address.</strong> This
                is the only way we can figure out which congressional district and state
                legislative districts you live in.
              </p>
              <p>
                <strong className="text-gray-900 dark:text-white">We send it to the US Census Bureau.</strong> Their
                free geocoding API determines your districts. This is the same data the
                government uses.
              </p>
              <p>
                <strong className="text-gray-900 dark:text-white">We match districts to legislators.</strong> Using
                public data from the{' '}
                <a href="https://github.com/unitedstates/congress-legislators" className="text-purple-600 hover:underline" target="_blank" rel="noopener noreferrer">
                  congress-legislators
                </a>{' '}
                project and{' '}
                <a href="https://openstates.org" className="text-purple-600 hover:underline" target="_blank" rel="noopener noreferrer">
                  Open States
                </a>, we find your federal and state representatives.
              </p>
              <p className="bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-700 rounded-lg p-4 text-blue-800 dark:text-blue-300">
                <strong>Without an account:</strong> your address is used to find your officials
                and is not stored with your profile. If you send a message to a congressional
                office through this site, your name, street address, email, and message are
                kept in our delivery records so the office can confirm you are a constituent
                and so we can retry or review the delivery. The street address, email, and
                phone are removed from those records 30 days after the delivery is settled.{' '}
                <strong>With an account:</strong> your address is stored
                securely in your profile so you can access your dashboard and matched
                officials. You can update or delete it anytime.
              </p>
            </div>
          </section>

          {/* What the AI Sees */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </span>
              What the AI Sees
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>When we generate your personalized email or phone script, official bios, or bill summaries, the AI receives:</p>
              <ul className="list-disc list-inside space-y-2 ml-4">
                <li><strong className="text-gray-900 dark:text-white">Your name</strong>: so it can personalize the message</li>
                <li><strong className="text-gray-900 dark:text-white">Your city and state</strong>: so it can say &quot;as your constituent from Reno, Nevada&quot;</li>
                <li><strong className="text-gray-900 dark:text-white">The issue you care about</strong>: what you wrote in your own words</li>
                <li><strong className="text-gray-900 dark:text-white">Your official&apos;s info</strong>: name, party, position, so it can tailor the message</li>
              </ul>
              <p className="bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-700 rounded-lg p-4 text-blue-800 dark:text-blue-300">
                <strong>The AI does NOT see your full street address</strong> or any
                other personal information beyond what&apos;s needed to write the message.
              </p>
              <p>
                Before a message goes to a congressional office through this site, an automated
                screen reads the message text to check for threats, impersonation, and spam. The
                screen runs on the same AI provider under the same terms. Messages it cannot clear
                are read by a My Democracy administrator before they are sent or declined. We keep
                a short excerpt and the decision for each screened message.
              </p>
            </div>
          </section>

          {/* What We Store When You Send a Message */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4" />
                </svg>
              </span>
              What We Store When You Send a Message
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>
                When you use My Democracy to contact your elected officials, we record some
                information about the send. <strong className="text-gray-900 dark:text-white">What we keep depends on whether you have an account.</strong>
              </p>
              <p className="font-medium text-gray-900 dark:text-white">For every send (with or without an account), we record:</p>
              <ul className="list-disc list-inside space-y-1 ml-4">
                <li>Your <strong className="text-gray-900 dark:text-white">name</strong>, <strong className="text-gray-900 dark:text-white">city, state, and legislative district</strong></li>
                <li>The <strong className="text-gray-900 dark:text-white">name, party, and chamber</strong> of the legislator(s) you contacted</li>
                <li>The <strong className="text-gray-900 dark:text-white">issue area</strong> you selected</li>
                <li>The <strong className="text-gray-900 dark:text-white">date and time</strong>, and the <strong className="text-gray-900 dark:text-white">delivery method and status</strong></li>
                <li>Your <strong className="text-gray-900 dark:text-white">email address</strong>, when you give us one. A congressional office requires it to accept a message, and an organization&rsquo;s campaign asks for it so it can tell you when the bill moves.</li>
              </ul>
              <p>
                We use this to show aggregate issue trends and to keep basic records of activity on the platform.
              </p>
              <p className="font-medium text-gray-900 dark:text-white">Only if you have an account, we additionally store:</p>
              <ul className="list-disc list-inside space-y-1 ml-4">
                <li>The <strong className="text-gray-900 dark:text-white">full text</strong> of each message, so you can read your own message history in your dashboard</li>
                <li>That your email is <strong className="text-gray-900 dark:text-white">linked to your account</strong>, so your message history is yours to read</li>
              </ul>
              <p className="bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-700 rounded-lg p-4 text-blue-800 dark:text-blue-300">
                <strong>If you send a message without an account, we do not store the text of what you wrote with the trend information.</strong> The one exception is a message you send to a congressional office through this site, which is kept in our delivery records as described above. The other exception is a letter you send through an organization&rsquo;s campaign when you leave the box ticked that lets the organization read it. We keep that letter so the organization can read it. A third exception is the box on the send screen marked &ldquo;Help improve My Democracy&rdquo;. If you tick it, we keep your answers to the guide&rsquo;s questions and the letter written from them for one month, then delete them. Only My Democracy staff see them, and they are used to check that letters match what people said. The box starts unticked. It is not offered on an organization&rsquo;s campaign or for a story.
              </p>
              <p className="bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-700 rounded-lg p-4 text-green-800 dark:text-green-300">
                <strong>We never sell your messages or personal information, and we never give them to advertisers.</strong> When you send a message to an official through this site, we deliver your name, address, email, and message to that office, because that is what you asked us to do. Nothing goes to any office you did not choose.
                {' '}If you took part through an organization&rsquo;s campaign, that organization can see that you took part: your name, your city and state, which official you wrote to, and whether it arrived. <strong className="text-gray-900 dark:text-white">The organization can also read the letter you send through its campaign, unless you untick the box that lets it.</strong> The box is on the step where you enter your details, and it starts ticked. The organization can download the letters that are shared with it. It also uses them for an AI summary that includes short quotes. Letters sent before {EFFECTIVE_DATE} are not shown to organizations.
              </p>
            </div>
          </section>

          {/* What We Store When You Create an Account */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
              </span>
              What We Store When You Create an Account
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>
                When you create an account, we store the following to power your personalized dashboard:
              </p>
              <ul className="list-disc list-inside space-y-1 ml-4">
                <li>Your <strong className="text-gray-900 dark:text-white">name</strong> and <strong className="text-gray-900 dark:text-white">email address</strong></li>
                <li>Your <strong className="text-gray-900 dark:text-white">street address, city, state, and ZIP code</strong></li>
                <li>Your <strong className="text-gray-900 dark:text-white">matched representatives</strong>: federal, state, and local officials</li>
                <li><strong className="text-gray-900 dark:text-white">Dashboard data</strong>: cached voting records, campaign finance, lobbying activity, committee assignments, and bill tracking preferences</li>
              </ul>
              <p>
                You can update your account data at any time from your dashboard. To delete your account and
                everything associated with it, email us and we will do it within 30 days (see &quot;Data Retention
                &amp; Deletion&quot; below).
              </p>
            </div>
          </section>

          {/* Other Information We Store */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                </svg>
              </span>
              Other Information We Store
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>Depending on which features you use, we may also store:</p>
              <ul className="list-disc list-inside space-y-2 ml-4">
                <li>
                  <strong className="text-gray-900 dark:text-white">Campaign participation</strong>: if you create or join an advocacy campaign, we store the campaign details and the name, city, and state you supply, along with how many messages were sent.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">Storytelling campaigns</strong>: if you share a personal story with a storytelling campaign, we save it to that campaign&apos;s private dashboard when you press Submit (see the &quot;Storytelling Campaigns&quot; section below). You can withdraw a saved story later from your dashboard, or with the withdraw link you receive when you submit.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">Message-quality ratings</strong>: if you give a draft a thumbs up or down, we record that rating with the issue, tone, and official&apos;s party, but <strong className="text-gray-900 dark:text-white">not</strong> the message text or your identity. It is stored against a one-way hash so we can improve drafting quality.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">Notification preferences</strong>: if you opt in to the weekly digest or follow-up reminders, we store your email and those preferences so we can send them. You can unsubscribe at any time.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">AI usage logs</strong>: see &quot;To prevent abuse and control costs&quot; below: a timestamped record of AI-generation events, tied to your account or a hashed IP, purged after 30 days.
                </li>
              </ul>
            </div>
          </section>

          {/* Storytelling Campaigns */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z" />
                </svg>
              </span>
              Storytelling Campaigns
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>
                Some organizations run <strong className="text-gray-900 dark:text-white">storytelling campaigns</strong> that
                invite you to share a personal story. The purpose is to share your story with that organization. When you
                press Submit, we save it to that campaign&apos;s private dashboard so the organization can read it and, if you
                allowed it, use it. Nothing is saved before you press Submit. What we save depends on the choices you make:
              </p>
              <ul className="list-disc list-inside space-y-2 ml-4">
                <li>
                  <strong className="text-gray-900 dark:text-white">Your story text</strong>, as you chose to have it
                  attributed. If you choose <strong>anonymous</strong>, an AI pass removes names, employers, specific places,
                  and other identifying details. You see and can edit that version before it is saved. If the pass cannot
                  run, nothing is saved. Anonymous stories carry <strong className="text-gray-900 dark:text-white">no name,
                  contact, or location</strong>. If you are signed in, the story is linked to your account so you can edit or
                  withdraw it; the organization never sees that link.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">Your name</strong> (full, first-name-only, or none)
                  exactly as you chose; your <strong className="text-gray-900 dark:text-white">city, state, and the names of
                  your elected officials</strong> only if you check the box to share them; and a{' '}
                  <strong className="text-gray-900 dark:text-white">contact email</strong> only if you type one and allow
                  follow-up. Your street address is used once to confirm you are a constituent and is never shared or stored.
                </li>
                <li>
                  The <strong className="text-gray-900 dark:text-white">uses you allowed</strong> (for example sharing with
                  legislators, publishing, press, or reports) and the date you consented. The organization sees this list and
                  records each use of your story against it. You can see that log on your dashboard. If the organization
                  wants a use you did not allow, it must ask you by email, and it may not proceed unless you say yes. We
                  record all of this; we cannot enforce how the organization uses a story after it downloads it.
                </li>
                <li>
                  For guests, a <strong className="text-gray-900 dark:text-white">one-way hashed IP address</strong> for
                  abuse tracing, and an edited or withdrawn timestamp if you change the story later.
                </li>
              </ul>
              <p>
                <strong className="text-gray-900 dark:text-white">The AI sees your story.</strong> The interview, the draft,
                any edits you request, the anonymization pass, and the organization&apos;s summaries are generated by our AI
                provider (Anthropic) from the text you wrote. Anthropic does not train on this data. The organization can
                generate an AI summary of its campaign&apos;s stories with short verbatim quotes; quotes never carry names,
                are marked when they come from an anonymous story, and appear in printable reports only from storytellers
                who allowed use in reports. A withdrawn story drops out of those summaries the next time they refresh, and
                we refresh them when a story changes.
              </p>
              <p>
                <strong className="text-gray-900 dark:text-white">Who can see it:</strong> the organization running that
                specific campaign and you. Saved stories are not public and are not shared with any other campaign. The
                organization can download its campaign&apos;s stories as a spreadsheet, which carries only the details you
                allowed. A short, name-free topic title and a running count of stories are kept for the campaign page even
                after a story is withdrawn.
              </p>
              <p>
                <strong className="text-gray-900 dark:text-white">You are in control:</strong> you can withdraw a story at
                any time from your dashboard, or with the withdraw link shown when you submit if you do not have an account.
                Withdrawing removes it from the organization&apos;s dashboard, its export, and its summaries. Anything the
                organization already used before then may not be recallable. Stories are kept until you withdraw them or
                your account is deleted. You may also email us to delete all of your data (see &quot;Data Retention &amp;
                Deletion&quot;). You must be 18 or older, or a parent or guardian sharing your family&apos;s experience, to
                submit a story.
              </p>
            </div>
          </section>

          {/* How We Use Your Data */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
              </span>
              How We Use Your Data
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <ul className="space-y-3">
                <li>
                  <strong className="text-gray-900 dark:text-white">To deliver your message:</strong> your name, city, state, and message are included in correspondence sent to your elected officials, as you direct.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">To show your message history:</strong> if you create an account, you can view every message you&apos;ve sent.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">To track issue trends:</strong> we use anonymized, aggregated data (such as how many messages were sent about &quot;Health&quot; or &quot;Education&quot;) to show what issues constituents care about. This data is never tied to your identity.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">To improve the platform:</strong> we may review anonymized message patterns to improve AI message generation.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">To prevent abuse and control costs:</strong> we log AI-generation events (which feature was used and when) to enforce daily limits and protect against automated abuse. We log the same way when a message is delivered to a congressional office on your behalf, recording the office and the time, so that no one person can flood an office under our name. For signed-in users this is tied to your account. For visitors without an account we record a <strong className="text-gray-900 dark:text-white">one-way hash</strong>, of your IP address for generation and of your email address for a congressional delivery. We never store the raw address of either kind for this purpose, and the hash cannot be read back. These logs are automatically purged after 30 days.
                </li>
              </ul>
              <p className="bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-700 rounded-lg p-4 text-blue-800 dark:text-blue-300">
                <strong>We do NOT use your data for advertising, marketing, or profiling.</strong>
              </p>
            </div>
          </section>

          {/* Third-Party Services */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 01-9 9m9-9a9 9 0 00-9-9m9 9H3m9 9a9 9 0 01-9-9m9 9c1.657 0 3-4.03 3-9s-1.343-9-3-9m0 18c-1.657 0-3-4.03-3-9s1.343-9 3-9m-9 9a9 9 0 019-9" />
                </svg>
              </span>
              Third-Party Services
            </h2>
            <div className="space-y-4 text-gray-600 dark:text-gray-300 pl-10">
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">US Census Bureau API</p>
                <p className="text-sm">Address lookup and district matching. A free US government service.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Anthropic Claude API</p>
                <p className="text-sm">
                  Our AI provider for drafting messages, follow-ups, and public comments, the
                  guided-interview chat, research assistance, official bios, and bill summaries.
                  When you use one of these features, the text you provide (your name, city/state,
                  the issue, and the official&apos;s public details) is sent to Anthropic to generate
                  the response. Under Anthropic&apos;s{' '}
                  <a href="https://www.anthropic.com/legal/commercial-terms" className="text-purple-600 dark:text-purple-400 hover:underline" target="_blank" rel="noopener noreferrer">
                    Commercial Terms
                  </a>, Anthropic{' '}
                  <strong className="text-gray-900 dark:text-white">may not train its models on data submitted through the API</strong>.
                  Anthropic deletes API inputs and outputs within 30 days. There is one exception
                  we want you to know about: if Anthropic&apos;s automated safety systems flag a
                  message as violating their usage policy, they keep it for up to two years and a
                  person there may read it. Messages we send to Congress pass through an automated
                  safety screen first, so a message that screen questions is also the kind their
                  systems may flag. Your full street address is never sent.
                </p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Supabase</p>
                <p className="text-sm">Database and authentication provider. Stores account data, messages, and dashboard data with encryption at rest and in transit.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Open States</p>
                <p className="text-sm">Open source civic data for state legislator information.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Congress.gov API</p>
                <p className="text-sm">Official congressional data for bill tracking, voting records, and committee information.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">FEC API</p>
                <p className="text-sm">Federal Election Commission data for campaign finance information.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Senate LDA Reports</p>
                <p className="text-sm">Lobbying Disclosure Act data for lobbying activity disclosures.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">LegiScan</p>
                <p className="text-sm">State and federal legislation tracking data.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Google News RSS</p>
                <p className="text-sm">Public news feeds for per-representative news aggregation.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Google Civic Information API</p>
                <p className="text-sm">Local official and election information lookup.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Vercel</p>
                <p className="text-sm">Website hosting and cookie-free analytics. Vercel Analytics records page views and a few product events, such as that a message was sent and by which method, without personal identifiers.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">U.S. House and Senate Communicating With Congress systems</p>
                <p className="text-sm">When you choose &quot;Send to Congress&quot;, your name, address, email, and message are delivered to the office you picked through the official congressional intake systems, from a fixed outbound address we lease for that purpose. Each office then handles the message under its own rules.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Cloudflare Turnstile</p>
                <p className="text-sm">Bot protection on AI features. Cloudflare receives your IP address and browser signals to decide whether you are a person.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Google Maps Places</p>
                <p className="text-sm">Address autocomplete. The text you type into the address box is sent to Google to suggest matches.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">Resend</p>
                <p className="text-sm">Email delivery for account notices, campaign updates you opted into, and story permission requests. Resend receives the recipient address and the email content.</p>
              </div>
              <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-rule dark:border-gray-700">
                <p className="font-semibold text-gray-900 dark:text-white">GitHub Actions</p>
                <p className="text-sm">Runs the worker that files messages on a few senators&apos; contact forms when those offices do not accept the congressional intake system. It reads the queued message and your contact details for that one submission.</p>
              </div>
            </div>
          </section>

          {/* Our Commitment */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
              </span>
              Our Commitment
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>
                We have added user accounts, personalized dashboards, and expanded
                civic data features. This policy reflects those additions and will
                continue to be updated as the platform evolves.
              </p>
              <p className="bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-700 rounded-lg p-4 text-purple-800 dark:text-purple-300 font-semibold">
                We will never sell your data. Ever.
              </p>
            </div>
          </section>

          {/* How AI Tailors Your Message */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </span>
              How AI Tailors Your Message
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>
                My Democracy uses AI (powered by Anthropic&apos;s Claude) to draft personalized messages.
                The AI uses the legislator&apos;s name, party, state, chamber, and committee assignments
                (from the public{' '}
                <a href="https://github.com/unitedstates/congress-legislators" className="text-purple-600 dark:text-purple-400 hover:underline" target="_blank" rel="noopener noreferrer">
                  congress-legislators
                </a>{' '}
                GitHub repository), plus the issue area and details you provide.
              </p>
              <p>
                For <strong className="text-gray-900 dark:text-white">official bios</strong>, the AI uses publicly available data (name, party, state, committees, legislative history) to generate biographical narratives. For <strong className="text-gray-900 dark:text-white">bill summaries</strong>, the AI summarizes publicly available bill text. No personal user data is used for bios or summaries.
              </p>
              <p>
                You always review and can edit messages before sending.
              </p>
              <p>
                <Link href="/about/ai-tailoring" className="text-purple-600 dark:text-purple-400 hover:underline font-medium">
                  Learn more about how AI tailors your message &rarr;
                </Link>
              </p>
            </div>
          </section>

          {/* Data Retention & Deletion */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                </svg>
              </span>
              Data Retention &amp; Deletion
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>
                <strong className="text-gray-900 dark:text-white">Account data</strong> (profile, address, matched representatives, dashboard preferences) is retained as long as your account is active.
              </p>
              <p>
                <strong className="text-gray-900 dark:text-white">Message history</strong> (the full text of your messages) is retained only for account holders, so you can view it in your dashboard. For sends without an account, no message text is stored, only the aggregate trend information described above. The exceptions are the two described in the section on sending a message.
              </p>
              <p>
                <strong className="text-gray-900 dark:text-white">Cached representative data</strong> (voting records, campaign finance, lobbying, committees) is refreshed periodically from public sources and is not personal data.
              </p>
              <p>
                You may request deletion of all your personal data at any time by emailing{' '}
                <a href="mailto:Jared@mydemocracy.app" className="text-purple-600 dark:text-purple-400 hover:underline">
                  Jared@mydemocracy.app
                </a>.
                We will delete your account and all associated personal information within 30 days of your request.
              </p>
            </div>
          </section>

          {/* Security */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                </svg>
              </span>
              Security
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>
                Your data is stored using{' '}
                <a href="https://supabase.com" className="text-purple-600 dark:text-purple-400 hover:underline" target="_blank" rel="noopener noreferrer">
                  Supabase
                </a>, a trusted cloud database provider with encryption at rest and in transit.
                We take a defense-in-depth approach:
              </p>
              <ul className="list-disc list-inside space-y-2 ml-4">
                <li>
                  <strong className="text-gray-900 dark:text-white">Row-level security</strong>: database access policies ensure each account can only read and write its own data.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">Encrypted connections</strong>: the site is served over HTTPS with HSTS, and browser-hardening headers (clickjacking, MIME-sniffing, and referrer protections) are applied to every response.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">Abuse protection</strong>: CAPTCHA bot-detection, rate limiting, and per-account (or per-IP) daily usage limits guard our AI features against automated misuse.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">Data minimization</strong>: we never store raw IP addresses for usage tracking, only one-way hashes, and the AI is never given your full street address.
                </li>
                <li>
                  <strong className="text-gray-900 dark:text-white">Least privilege</strong>: access to your data is restricted to essential platform operations only.
                </li>
              </ul>
              <p>
                <strong className="text-gray-900 dark:text-white">Where your data is stored</strong>: your data and our backups are stored in
                the United States. The database, sign-in, and file storage run in Supabase&rsquo;s
                US East region in Columbus, Ohio. The site itself runs on Vercel in Northern
                Virginia. We do not store or copy your data outside the United States.
              </p>
            </div>
          </section>

          {/* Contact */}
          <section className="mb-10">
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <span className="w-8 h-8 bg-purple-100 dark:bg-purple-900 rounded-lg flex items-center justify-center flex-shrink-0">
                <svg className="w-4 h-4 text-purple-600 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </span>
              Contact
            </h2>
            <div className="space-y-3 text-gray-600 dark:text-gray-300 pl-10">
              <p>
                Questions about this policy? Concerns about your privacy?
              </p>
              <p>
                Email us at{' '}
                <a href="mailto:Jared@mydemocracy.app" className="text-purple-600 dark:text-purple-400 hover:underline">
                  Jared@mydemocracy.app
                </a>
              </p>
            </div>
          </section>
        </div>

        {/* Back to Home */}
        <div className="mt-12 pt-8 border-t border-rule dark:border-gray-700">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 font-medium transition-colors"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
