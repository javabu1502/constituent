import { STAGE_GOAL_LABELS, type StageGoal } from '@/lib/stages';
import { LOWER_CHAMBER_TITLE, lowerChamberName } from '@/lib/chambers';

/**
 * What a letter from this campaign says, and which parts belong to whom.
 *
 * An organisation sets a headline, an ask and talking points, and what leaves
 * the building is a letter they have never seen. They assume the whole letter
 * is theirs, then find a greeting and a district line they did not write and
 * cannot change, and read it as the product putting words in their mouth.
 *
 * The greeting, the standing line and the signature are ours because an
 * office triages on them and the federal chambers reject mail without them.
 * The substance is the constituent's because an office can tell the
 * difference between a letter a person wrote and one an organisation wrote
 * for them.
 *
 * The sample sentences come from the same pools src/lib/envelope.ts writes
 * from, and are built with the same inputs, so a bill reference or a thank-you
 * action reads here the way it will read in the letter.
 */

export type PartSource = 'fixed' | 'org' | 'default' | 'constituent';

export interface LetterPart {
  label: string;
  source: PartSource;
  /** A real example of this part, not a placeholder. */
  sample: string;
  /** Why it is this way, in the organiser's terms. */
  note: string;
}

export const PART_SOURCE_LABELS: Record<PartSource, string> = {
  fixed: 'Same in every letter',
  org: 'From your campaign',
  // Tagging a line we generated as the organisation's own is the one mistake
  // this panel cannot make, since whose words these are is the whole question.
  default: 'Written by My Democracy until you write your own',
  constituent: 'The supporter writes this',
};

export type SampleChamber = 'upper' | 'lower' | null;

/**
 * Which chamber the sample letter is written to, from what the campaign
 * knows. A floor action names its chamber; otherwise the bill's own prefix
 * does ("AB 156" is an Assembly bill, "SB 264" a Senate bill, "H.R. 1" a
 * House bill). Unknown stays null, and the sample then uses a neutral
 * example rather than guessing a person.
 */
export function sampleChamber(opts: { billRef?: string | null; stageGoal?: string | null }): SampleChamber {
  if (opts.stageGoal === 'floor_senate') return 'upper';
  if (opts.stageGoal === 'floor_house') return 'lower';
  const ref = (opts.billRef ?? '').trim().toUpperCase().replace(/[.\s]/g, '');
  if (/^(SB|SJR|SCR|SR|S\d)/.test(ref)) return 'upper';
  if (/^(AB|AJR|ACR|AR|HB|HJR|HCR|HR|H\d)/.test(ref)) return 'lower';
  return null;
}

/**
 * The greeting the sample shows. It is an example of the form, not a person:
 * a state campaign gets a state title, a federal one a federal title, and the
 * name is always a placeholder. It used to be "Dear Senator Rosen," on every
 * campaign, a real U.S. Senator at the top of a Nevada Assembly bill.
 */
export function sampleSalutation(opts: {
  level?: string | null;
  billState?: string | null;
  billRef?: string | null;
  stageGoal?: string | null;
}): string {
  const level = opts.level ?? 'federal';
  const chamber = sampleChamber(opts);
  if (level === 'local') return 'Dear Councilmember [Last name],';
  if (level === 'state') {
    const st = (opts.billState ?? '').toUpperCase();
    if (chamber === 'upper') return 'Dear Senator [Last name],';
    if (chamber === 'lower') return `Dear ${LOWER_CHAMBER_TITLE[st] ?? 'Representative'} [Last name],`;
    return 'Dear [Title] [Last name],';
  }
  return chamber === 'lower' ? 'Dear Representative [Last name],' : 'Dear Senator [Last name],';
}

/** "Assembly District 24" or "Senate District 8", matching the greeting. */
export function sampleDistrictLine(opts: {
  billState?: string | null;
  billRef?: string | null;
  stageGoal?: string | null;
}): string {
  const chamber = sampleChamber(opts);
  if (chamber === 'upper') return 'I am a constituent in Senate District 8.';
  if (chamber === 'lower') return `I am a constituent in ${opts.billState ? lowerChamberName(opts.billState) : 'State House'} District 24.`;
  return 'I am a constituent in your district.';
}

export function letterAnatomy(opts: {
  /** The two-letter state of a state campaign, for the title of its lower chamber. */
  billState?: string | null;
  billRef?: string | null;
  ask?: string | null;
  headline?: string | null;
  stageGoal?: string | null;
  direction?: string | null;
  committeeName?: string | null;
  /** 'federal' | 'state' | 'local' */
  level?: string | null;
  /** The talking points, as the organisation wrote them. */
  talkingPoints?: string[] | null;
  /** 'fit' when a letter may leave out points that do not match what the supporter wrote. */
  coverage?: 'all' | 'fit' | null;
}): LetterPart[] {
  const goal = (opts.stageGoal ?? '') as StageGoal;
  const goalLabel = STAGE_GOAL_LABELS[goal];
  const bill = (opts.billRef ?? '').trim();
  // envelope.ts line 263: the opener's topic is the bill reference, never the
  // headline. Passing the headline produced "your vote speaks for me on AB 156
  // passed, thank your legislators", which is not a sentence the app can send.
  const topic = bill || 'this issue';
  const oppose = opts.direction === 'oppose';
  const thanking = goal === 'thank_you';
  const level = opts.level ?? 'federal';

  const parts: LetterPart[] = [];

  parts.push({
    label: 'Greeting',
    source: 'fixed',
    sample: sampleSalutation({ level, billState: opts.billState, billRef: opts.billRef, stageGoal: opts.stageGoal }),
    note: 'The office the supporter was matched to, with the title it uses.',
  });

  // Only state letters carry it: federal chambers verify constituency against
  // the seat themselves and ask that the address stay out of the body.
  if (level === 'state') {
    parts.push({
      label: 'Standing',
      source: 'fixed',
      sample: sampleDistrictLine({ billState: opts.billState, billRef: opts.billRef, stageGoal: opts.stageGoal }),
      note: 'The district comes from the supporter’s address. Offices check it before anything else, so it is not editable.',
    });
  }

  parts.push({
    label: 'Opening',
    source: 'constituent',
    sample: opts.committeeName
      ? `You sit on the ${opts.committeeName}, which is where ${bill || 'this bill'} is now.`
      : thanking
        ? `Thank you for your support on ${topic}. As your constituent, I wanted you to hear directly that it matters.`
        : `I am writing to you as your constituent because your vote speaks for me on ${topic}.`,
    note: opts.committeeName
      ? 'Committee and floor openings say why this office is the right one to write to. That wording is fixed.'
      : 'Different wording for each supporter, so a hundred letters do not arrive identical.',
  });

  parts.push({
    label: 'Their reason',
    source: 'constituent',
    sample:
      'We pay more for child care than for our mortgage, and my wife turned down a promotion because the new hours had no care options.',
    note: 'The supporter’s own words. Nothing here is changed after they approve it.',
  });

  // core-draft.ts: each point goes in exactly as written, next to the
  // supporter's related reason ("fit" keeps only the points that match).
  const points = (opts.talkingPoints ?? []).map((p) => p.trim()).filter(Boolean);
  if (points.length > 0) {
    parts.push({
      label: 'Your points',
      source: 'org',
      sample: points.join('\n'),
      note:
        opts.coverage === 'fit'
          ? 'Exactly as you wrote them. A letter carries only the points that match what the supporter wrote.'
          : 'Exactly as you wrote them, in every letter, next to the supporter’s own reasons.',
    });
  }

  // envelope.ts line 311: on a committee action the committee closing wins
  // over the organisation's ask, so showing their sentence here would promise
  // a line the letter does not carry.
  const ownAsk = (opts.ask ?? '').trim();
  if (opts.committeeName) {
    parts.push({
      label: 'The ask',
      source: 'fixed',
      sample: `I respectfully ask you to vote ${oppose ? 'no' : 'yes'} when it comes before your committee.`,
      note: 'A committee action closes on the committee vote. Your ask still shapes what the supporter writes above this.',
    });
  } else {
    parts.push({
      label: 'The ask',
      source: ownAsk ? 'org' : 'default',
      sample:
        ownAsk ||
        (thanking
          ? 'Thank you again for your leadership, and please keep championing this.'
          : bill
            ? goal === 'cosponsor'
              ? `I respectfully ask you to cosponsor ${bill}.`
              : `I respectfully ask you to ${oppose ? 'vote against' : 'vote for'} ${bill}.`
            : `I respectfully ask you to ${oppose ? 'oppose' : 'support'} this.`),
      note: ownAsk
        ? 'Your wording, in every letter this action sends.'
        : `Taken from the action's goal${goalLabel ? ` (${goalLabel.toLowerCase()})` : ''}. Set an ask to use your own sentence.`,
    });
  }

  parts.push({
    label: 'Signature',
    source: 'fixed',
    sample: 'Sincerely,\nPat Doe\nReno, NV 89506',
    note:
      level === 'federal'
        ? 'The supporter’s name. On federal mail the address is sent to the office separately from the letter.'
        : 'The supporter’s name and the address they entered.',
  });

  return parts;
}

export interface DeliveryRoute {
  label: string;
  detail: string;
}

/**
 * How a finished letter reaches the office, in the order the router tries.
 * Mirrors chooseDeliveryChannel in src/lib/cwc/delivery-router.ts.
 */
export function deliveryRoutes(level?: string | null): DeliveryRoute[] {
  if (level === 'state' || level === 'local') {
    return [
      {
        label: 'Email to the office',
        detail: 'Sent to the address the chamber publishes for that member, under the supporter’s name.',
      },
      {
        label: 'Contact form',
        detail: 'Used where a member publishes a form instead of an address.',
      },
    ];
  }
  return [
    {
      label: 'Direct to the office',
      detail:
        'Letters go straight into the mail system House and Senate offices use for constituent mail. Almost every office accepts them this way.',
    },
    {
      label: 'The office’s own contact form',
      detail: 'Used for the few Senate offices that only take mail through their own form.',
    },
    {
      label: 'Email',
      detail: 'Used where an office has neither of the above.',
    },
  ];
}
