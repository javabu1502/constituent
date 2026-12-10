import {
  letterAnatomy,
  deliveryRoutes,
  PART_SOURCE_LABELS,
  type PartSource,
} from '@/lib/letter-anatomy';

const SOURCE_STYLE: Record<PartSource, string> = {
  fixed: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
  org: 'bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300',
  default: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  constituent: 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300',
};

/**
 * The letter an action sends, part by part, shown while the action is being
 * written so the organiser sees what their ask and points turn into.
 *
 * Individual letters stay private, so the shape is shown instead. Pure: the
 * caller resolves the committee name, because the committee lists are read
 * from disk and this renders inside the client form.
 */
export function LetterAnatomyPanel({
  campaign,
  parentBillRef,
}: {
  campaign: {
    headline?: string | null;
    ask?: string | null;
    stage_goal?: string | null;
    bill_ref?: string | null;
    bill_level?: string | null;
    bill_state?: string | null;
    target_level?: string | null;
    direction?: string | null;
    committee_name?: string | null;
    talking_points?: string[] | null;
    coverage?: 'all' | 'fit' | null;
  };
  parentBillRef?: string | null;
}) {
  const level = campaign.target_level || campaign.bill_level || 'federal';
  const parts = letterAnatomy({
    billRef: campaign.bill_ref || parentBillRef || null,
    ask: campaign.ask ?? null,
    headline: campaign.headline ?? null,
    stageGoal: campaign.stage_goal ?? null,
    direction: campaign.direction ?? null,
    committeeName: campaign.committee_name ?? null,
    level,
    billState: campaign.bill_state ?? null,
    talkingPoints: campaign.talking_points ?? null,
    coverage: campaign.coverage ?? null,
  });
  const routes = deliveryRoutes(level);

  return (
    <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-5">
      <h3 className="text-base font-semibold text-gray-900 dark:text-white">A sample letter</h3>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
        Supporters write their own, so the wording varies.
      </p>

      <div className="mt-4 space-y-3">
        {parts.map((p) => (
          <div
            key={p.label}
            className="rounded-lg border border-rule dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-4"
          >
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="text-sm font-semibold text-gray-900 dark:text-white">{p.label}</span>
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${SOURCE_STYLE[p.source]}`}>
                {PART_SOURCE_LABELS[p.source]}
              </span>
            </div>
            <p className="text-sm text-gray-900 dark:text-gray-100 whitespace-pre-line leading-relaxed">{p.sample}</p>
            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400 leading-relaxed">{p.note}</p>
          </div>
        ))}
      </div>

      <div className="mt-5 pt-4 border-t border-rule dark:border-gray-700">
        <h4 className="text-sm font-semibold text-gray-900 dark:text-white">How letters are sent</h4>
        <ul className="mt-2 space-y-2.5">
          {routes.map((r) => (
            <li key={r.label} className="text-sm">
              <span className="font-medium text-gray-900 dark:text-white">{r.label}.</span>{' '}
              <span className="text-gray-600 dark:text-gray-400">{r.detail}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
