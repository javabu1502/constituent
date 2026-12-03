/**
 * The definitions behind the numbers on a report. Each sentence states what
 * `summarizeRows` in campaign-counts.ts counts. Change them together.
 */
export function HowWeCount({ limited = false, stories = false }: { limited?: boolean; stories?: boolean }) {
  const items: Array<[string, string]> = [
    [
      'Letters sent',
      'Letters My Democracy delivered or is delivering, plus letters the person opened in their own email. Calls, copied text and office forms opened are listed separately. Drafts, failed deliveries and My Democracy’s own test sends are not counted.',
    ],
    [
      'People who took part',
      'People with a saved letter, call, copied text or opened office form, or a recorded participation. Each person is counted once, matched by email address or, with none, by name and place.',
    ],
  ];
  if (stories) items.push(['Stories shared', 'Stories that are currently shared. Withdrawn stories are not counted.']);
  if (limited) {
    items.push([
      'Period',
      'Letters, participations and stories are placed on the day they were created, from midnight to midnight US Pacific time. Both the first and last day are included.',
    ]);
  }
  return (
    <section aria-labelledby="how-we-count">
      <h2 id="how-we-count" className="text-base font-semibold mb-3">How we count</h2>
      <dl className="space-y-2 text-sm">
        {items.map(([term, text]) => (
          <div key={term}>
            <dt className="font-medium">{term}</dt>
            <dd className="text-gray-600 dark:text-gray-400 mt-0.5">{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
