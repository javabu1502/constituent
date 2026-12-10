import Link from 'next/link';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'How Your Letter Is Written | My Democracy',
  description: 'How My Democracy uses AI to turn your answers into a letter to your officials, what it is allowed to write, and what happens to what you tell it.',
};

const h2 = 'text-xl font-semibold text-gray-900 dark:text-white mb-4';
const body = 'space-y-4 text-gray-600 dark:text-gray-300';
const list = 'list-disc list-outside space-y-2 ml-6';
const link = 'text-purple-600 dark:text-purple-400 hover:underline';

export default function AITailoringPage() {
  return (
    <div className="py-12 px-4">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white mb-4">
          How Your Letter Is Written
        </h1>
        <p className="text-lg text-gray-600 dark:text-gray-300 mb-10">
          My Democracy uses AI to turn what you say into a letter. This page explains what the AI
          does with your words and what it is not allowed to do.
        </p>

        <div className="max-w-none">
          <section className="mb-10">
            <h2 className={h2}>It starts with your words</h2>
            <div className={body}>
              <p>
                A guide asks you a few short questions about the issue, what you want your
                officials to do, and how the issue affects you. It asks four questions at most,
                and you can skip any of them.
              </p>
              <p>
                The guide does not ask for your income, your health, your immigration status,
                a child&apos;s name, or your street address.
              </p>
            </div>
          </section>

          <section className="mb-10">
            <h2 className={h2}>What the AI writes</h2>
            <div className={body}>
              <p>
                The AI writes one letter from your answers. Your own statements stay in your own
                words. The AI follows these rules:
              </p>
              <ul className={list}>
                <li>It does not add numbers, names, dates, quotes, or events you did not give.</li>
                <li>
                  It states your position the way you stated it. If you did not give a position,
                  the letter does not state one.
                </li>
                <li>It does not name a bill unless you or the campaign named it.</li>
                <li>It does not guess what an official thinks.</li>
              </ul>
              <p>
                Each draft is checked after it is written. A number that is not in your answers
                or the campaign&apos;s material is taken out.
              </p>
            </div>
          </section>

          <section className="mb-10">
            <h2 className={h2}>How each official gets their own letter</h2>
            <div className={body}>
              <p>
                The same letter goes to each official you choose. Each copy gets its own greeting
                and a line saying you are their constituent. That wording is fixed, and the AI
                does not write it.
              </p>
              <p>
                In some cases the AI is also given an official&apos;s name, title, party, state,
                committee assignments, and recent public votes. One example is when you ask for a
                change to one official&apos;s letter. The AI may use that information to choose
                which of your own points to put first, or to mention a public vote the official
                cast. It does not add a party&apos;s views to your letter.
              </p>
            </div>
          </section>

          <section className="mb-10">
            <h2 className={h2}>Letters for an organization&apos;s campaign</h2>
            <div className={body}>
              <p>
                When you write through an organization&apos;s campaign, the organization&apos;s
                talking points go into your letter exactly as the organization wrote them. The
                letter does not present them as your own experience.
              </p>
              <p>
                If an official already sponsors the bill, their copy thanks them. Other officials
                are asked for their support.
              </p>
            </div>
          </section>

          <section className="mb-10">
            <h2 className={h2}>Writing in Spanish</h2>
            <div className={body}>
              <p>
                You can answer the guide in Spanish. Your officials receive the letter in English
                with your original Spanish words attached. You see a Spanish copy to review.
              </p>
            </div>
          </section>

          <section className="mb-10">
            <h2 className={h2}>You review every letter</h2>
            <div className={body}>
              <p>
                Nothing is sent until you have read it. You can edit any letter yourself or ask
                for a change.
              </p>
            </div>
          </section>

          <section className="mb-10">
            <h2 className={h2}>What happens to what you tell the guide</h2>
            <div className={body}>
              <p>
                The AI is Claude, made by Anthropic. Your answers, your name, and your city and
                state are sent to Anthropic to write the letter. Your full street address is
                never sent.
              </p>
              <p>
                Anthropic may not train its models on what you write here, and it deletes it
                within 30 days. If its safety systems flag a message, Anthropic keeps that
                message for up to two years.
              </p>
              <p>
                On the main website, we do not keep your answers to the guide unless you tick the
                box on the send screen that lets us keep them for one month. The privacy policy
                covers what we keep from the letters you send.
              </p>
              <p>
                <Link href="/privacy" className={`${link} font-medium`}>
                  Read the full privacy policy &rarr;
                </Link>
              </p>
            </div>
          </section>
        </div>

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
