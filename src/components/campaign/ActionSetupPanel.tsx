import { getCommittee } from '@/lib/committees';
import { getStateCommittee } from '@/lib/state-committees';
import { STAGE_GOAL_LABELS, type StageGoal } from '@/lib/stages';
import { parseTalkingPoints } from '@/lib/talking-points';
import { buildAskInstruction } from '@/lib/campaign-ask';
import { recipientsMode } from '@/lib/committee-recipients';
import { recipientRule } from '@/lib/recipient-rule';
import { CommitteeAddressRule } from '@/components/campaign/CommitteeAddressRule';

export interface ActionTargetFilter {
  type?: string;
  committee_id?: string;
  state?: string;
  party?: string;
  level?: string;
  chamber?: string;
  officials?: { id: string; name?: string }[];
  recipients?: { name?: string; email?: string }[];
  recipients_mode?: string;
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-1">
      {children}
    </p>
  );
}

/**
 * What one step is, on its own page.
 *
 * A step is a campaign, so it already had analytics. What it never had was
 * a statement of itself: which ask, in whose words, to whom. An organiser
 * coming back to a closed step a month later could see 118 messages and not
 * what those 118 people were asked to say.
 *
 * Who it reaches matters most. target_filter is the rule that keeps a
 * committee step off non-committee members, and the consequence of getting
 * it wrong is mail an office will not accept. It should be readable without
 * opening the edit form.
 */
export function ActionSetupPanel({
  campaign,
  parentBillRef,
  slug,
  readOnly = false,
}: {
  /** The action's slug, for changing its committee address rule. */
  slug?: string;
  /** The demo shows the rule without letting anyone change it. */
  readOnly?: boolean;
  campaign: {
    headline?: string | null;
    ask?: string | null;
    stage_goal?: string | null;
    message_template?: string | null;
    target_filter?: ActionTargetFilter | null;
    target_level?: string | null;
    bill_state?: string | null;
    bill_ref?: string | null;
    direction?: string | null;
  };
  parentBillRef?: string | null;
}) {
  const goal = (campaign.stage_goal ?? '') as StageGoal;
  const goalLabel = STAGE_GOAL_LABELS[goal] ?? 'Other action';
  const points = campaign.message_template ? parseTalkingPoints(campaign.message_template) : [];
  const billRef = campaign.bill_ref || parentBillRef || null;

  // When the organisation did not write an ask, show the sentence the action
  // implies, so the page never has an empty field where the request belongs.
  const ownAsk = (campaign.ask ?? '').trim();
  const derived = buildAskInstruction({
    billRef,
    stageGoal: goal,
    stance: campaign.direction === 'oppose' ? 'oppose' : 'support',
  });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-8">
      <div className="lg:col-span-2 bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-6">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-4">This action</h2>

        <Label>What it asks for</Label>
        <p className="text-[15px] text-gray-900 dark:text-white mb-4">{goalLabel}</p>

        <Label>Headline</Label>
        <p className="text-[15px] text-gray-900 dark:text-white mb-4">{campaign.headline}</p>

        <Label>The request in each letter</Label>
        {ownAsk ? (
          <p className="text-[15px] text-gray-900 dark:text-white mb-4">{ownAsk}</p>
        ) : (
          <p className="text-[15px] text-gray-500 dark:text-gray-400 mb-4">
            {derived
              ? `You did not write a request, so letters follow this action's goal: ${goalLabel.toLowerCase()}${billRef ? ` (${billRef})` : ''}.`
              : 'You did not write a request, so letters follow this action\'s goal.'}
          </p>
        )}

        {points.length > 0 && (
          <>
            <Label>Your points</Label>
            <ul className="space-y-1.5">
              {points.map((pt, i) => (
                <li key={i} className="flex gap-2.5 text-sm text-gray-700 dark:text-gray-300">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-purple-400 dark:bg-purple-500" />
                  <span className="leading-relaxed">{pt}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <WhoGetsLettersCard campaign={campaign} hasParent slug={slug} readOnly={readOnly} />
    </div>
  );
}

/**
 * Who gets the letters, and what happens to a supporter none of whose
 * officials match. Shown on an action's page and on the main campaign's.
 */
export function WhoGetsLettersCard({
  campaign,
  hasParent,
  slug,
  readOnly = false,
  caption,
}: {
  campaign: {
    target_filter?: ActionTargetFilter | null;
    target_level?: string | null;
    bill_state?: string | null;
  };
  /** True for an action under a campaign. */
  hasParent: boolean;
  slug?: string;
  readOnly?: boolean;
  /** One line under the heading, for saying which letters the card is about. */
  caption?: string;
}) {
  const tf = campaign.target_filter ?? null;
  const addresses = (tf?.recipients ?? []).filter((r) => r?.email);
  const committee =
    tf?.type === 'committee' && tf.committee_id
      ? tf.state
        ? getStateCommittee(tf.state, tf.committee_id)
        : getCommittee(tf.committee_id)
      : null;
  const rule = recipientRule({
    target_level: campaign.target_level,
    bill_state: campaign.bill_state,
    target_filter: tf,
    committeeName: committee?.name ?? null,
    hasParent,
    hasAddress: addresses.length > 0,
  });
  const names = tf?.type === 'officials' ? (tf.officials ?? []).map((o) => o.name).filter(Boolean) : [];

  return (
    <div className="bg-surface dark:bg-gray-800 rounded-xl border border-rule dark:border-gray-700 p-6">
      <h2 className={`text-base font-semibold text-gray-900 dark:text-white ${caption ? 'mb-1' : 'mb-4'}`}>Who gets the letters</h2>
      {caption && <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">{caption}</p>}
      <div className="rounded-lg border border-rule dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-4">
        <p className="text-sm font-semibold text-gray-900 dark:text-white mb-1.5">{rule.title}</p>
        {names.length > 0 && (
          <p className="text-sm text-gray-700 dark:text-gray-300 mb-1.5">{names.join(', ')}</p>
        )}
        <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">{rule.body}</p>
        {rule.others && (
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400 leading-relaxed">{rule.others}</p>
        )}
      </div>
      {addresses.length > 0 && (
        <div className="mt-3 rounded-lg border border-rule dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-4">
          <p className="text-sm font-semibold text-gray-900 dark:text-white mb-1.5">
            {addresses.map((r) => r.name || r.email).join(', ')}
          </p>
          {tf?.type === 'committee' && slug ? (
            <CommitteeAddressRule slug={slug} initial={recipientsMode(tf)} readOnly={readOnly} />
          ) : (
            <p className="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">Every letter also goes to this address.</p>
          )}
        </div>
      )}
    </div>
  );
}
