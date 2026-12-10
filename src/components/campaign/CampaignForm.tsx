'use client';

import { useState, useEffect, useRef } from 'react';
import { MAX_ASK_LENGTH } from '@/lib/campaign-ask';
import { chamberName, isUnicameral } from '@/lib/legislative-process';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { trackEvent } from '@/lib/analytics';
import { Button } from '@/components/ui/Button';
import { parseTalkingPoints, MAX_REQUIRED_POINTS, templateToPointBoxes, pointBoxesToTemplate } from '@/lib/talking-points';
import { othersNote } from '@/lib/recipient-rule';
import { addActionHref } from '@/lib/add-action-href';
import { TalkingPointBoxes } from '@/components/campaign/TalkingPointBoxes';
import { recipientsModePayload, COMMITTEE_ADDRESS_RULES } from '@/lib/committee-recipients';
import { LetterAnatomyPanel } from '@/components/campaign/LetterAnatomyPanel';
import { LOCAL_ROSTER_STATES } from '@/lib/local-coverage';
import { IssuePicker } from '@/components/ui/IssuePicker';
import { US_STATES } from '@/lib/constants';
import { detectBillReferences } from '@/lib/bills';
import { MAX_EXTRA_RECIPIENTS, extraRecipientsPayload, validateExtraRecipients } from '@/lib/extra-recipients';
import { billLevelAllowed as isBillLevelAllowed, billLevelAfterTargetChange } from '@/lib/campaign-targets';
import { LETTER_BODY_MIN, LETTER_BODY_MAX } from '@/lib/letter-body';
import { STORY_USAGE_OPTIONS } from '@/lib/story-usage';
import { OPENING_QUESTION_MAX, shortBillRef } from '@/lib/opening-question';
import { TargetPicker, type TargetMode, type TargetOfficial, type TargetParty } from '@/components/campaign/TargetPicker';
import { SupporterEmailPreview } from '@/components/campaign/SupporterEmailPreview';

type BillLevel = '' | 'federal' | 'state';
interface ResolvedBill {
  level: 'federal' | 'state';
  state?: string;
  ref: string;
  title: string;
  url: string;
}

export interface CampaignEditInitial {
  campaignType: 'advocacy' | 'storytelling' | 'signon' | 'topic';
  /** Sign-on only: the letter people sign. */
  letterBody?: string;
  /** True for an action: the campaign owns its level, bill and position. */
  isChild?: boolean;
  language?: 'en' | 'es';
  headline: string;
  description: string;
  issueArea: string;
  issueCategory: string;
  targetLevel: 'federal' | 'state' | 'both' | 'local';
  direction: 'support' | 'oppose' | '';
  messageTemplate: string;
  ask?: string;
  redirectUrl?: string;
  extraRecipients?: Array<{ name: string; title: string; email: string }>;
  recipientsMode?: 'always' | 'when_no_member';
  storyQuestions?: { id: string; text: string }[];
  talkingPointsCoverage?: 'all' | 'fit';
  socialToolkit?: boolean;
  socialTag?: string;
  storyPrompt: string;
  /** The organization's own first guide question (letter campaigns only). */
  openingQuestion?: string;
  usageStatement: string;
  usageTags: string[];
  resolvedBill: ResolvedBill | null;
  /** An action: true when its bill is not its campaign's. */
  ownBill?: boolean;
}

/** What a state calls its lower chamber, in full: Assembly, House of Delegates, House. */
function lowerChamberLabel(state: string): string {
  if (!state) return 'House';
  const name = chamberName(state, 'lower');
  return name === 'Delegates' ? 'House of Delegates' : name === 'House of Representatives' ? 'House' : name;
}

export function CampaignForm({
  initialType,
  edit,
  parentBill = null,
  parentDirection = null,
}: {
  initialType?: 'advocacy' | 'storytelling' | 'signon' | 'topic';
  /** The campaign's bill, "AB 156, Title", shown when adding an action. */
  parentBill?: string | null;
  /** The campaign's position, which an action about its own bill starts from. */
  parentDirection?: 'support' | 'oppose' | null;
  edit?: { slug: string; initial: CampaignEditInitial };
} = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [headline, setHeadline] = useState(edit?.initial.headline ?? (searchParams.get('ask') || ''));
  const [description, setDescription] = useState(edit?.initial.description ?? '');
  const [language, setLanguage] = useState<'en' | 'es'>(edit?.initial.language ?? 'en');
  const [issueArea, setIssueArea] = useState(edit?.initial.issueArea ?? (searchParams.get('issue') || ''));
  const [issueCategory, setIssueCategory] = useState(edit?.initial.issueCategory ?? (searchParams.get('category') || ''));
  // A step writes to the same officials as the campaign it belongs to, so the
  // link carries the parent's target and the picker below stays hidden.
  // Asking again per step invited two steps of one campaign to disagree about
  // who they were even for.
  const parentTarget = ((): 'federal' | 'state' | 'both' | 'local' | '' => {
    const raw = searchParams.get('target') || '';
    return raw === 'federal' || raw === 'state' || raw === 'both' || raw === 'local' ? raw : '';
  })();
  const [targetLevel, setTargetLevel] = useState<'federal' | 'state' | 'both' | 'local'>(
    edit?.initial.targetLevel ?? (parentTarget || 'federal'),
  );

  // Narrow targeting: everyone at the level (default), specific officials,
  // or a party slice. Fixed at creation; committee actions use the committee
  // picker instead.
  const [targetMode, setTargetMode] = useState<TargetMode>('all');
  const [targetOfficials, setTargetOfficials] = useState<TargetOfficial[]>([]);
  const [targetParty, setTargetParty] = useState<TargetParty>({ party: 'D', chamber: 'both', level: 'federal' });
  const [direction, setDirection] = useState<'support' | 'oppose' | ''>(edit?.initial.direction ?? (searchParams.get('parent') ? parentDirection ?? '' : ''));
  // One box per talking point. Stored as before: the points joined by newlines.
  const boxesFrom = (template: string) => {
    const boxes = templateToPointBoxes(template);
    return boxes.length > 0 ? boxes : [''];
  };
  const [pointBoxes, setPointBoxes] = useState<string[]>(() => boxesFrom(edit?.initial.messageTemplate ?? ''));
  const messageTemplate = pointBoxesToTemplate(pointBoxes);
  const setMessageTemplate = (template: string) => setPointBoxes(boxesFrom(template));
  // The one sentence saying what the official should DO. Empty falls back to
  // the sentence stage_goal implies, which is what every campaign did before.
  const [ask, setAsk] = useState(edit?.initial.ask ?? '');
  // Where a supporter lands after acting, so the org's own analytics record
  // the conversion. Host is checked against their org_url server-side.
  const [redirectUrl, setRedirectUrl] = useState(edit?.initial.redirectUrl ?? '');
  // Storytelling only. Up to 3, asked after the story, every one skippable.
  // Kept only so an old campaign's questions are not wiped by an edit. The form no longer sets any.
  const storyQuestions: { id: string; text: string }[] = edit?.initial.storyQuestions ?? [];
  const [talkingPointsCoverage, setTalkingPointsCoverage] = useState<'all' | 'fit'>(edit?.initial.talkingPointsCoverage ?? 'all');
  const talkingPointCount = parseTalkingPoints(messageTemplate).length;
  const [socialToolkit, setSocialToolkit] = useState(edit?.initial.socialToolkit ?? false);
  const [socialTag, setSocialTag] = useState(edit?.initial.socialTag ?? '');

  // Campaign type is fixed by the entry point (?type=advocacy|storytelling);
  // each type has its own track below. Advocacy campaigns are always public.
  // Fixed by the entry point. Prefer the server-provided prop (reliable on SSR);
  // fall back to the URL param so the component still works if used standalone.
  const [campaignType] = useState<'advocacy' | 'storytelling' | 'signon' | 'topic'>(
    edit?.initial.campaignType ?? initialType ?? (searchParams.get('type') === 'storytelling' ? 'storytelling' : searchParams.get('type') === 'signon' ? 'signon' : searchParams.get('type') === 'topic' ? 'topic' : 'advocacy')
  );
  // A sign-on letter: supporters sign one letter as written. The owner sends
  // it to each office with its signers attached.
  const isSignon = campaignType === 'signon';
  const [letterBody, setLetterBody] = useState(edit?.initial.letterBody ?? '');
  // A campaign that holds actions: name, description, position, bill and
  // language. Everything about letters and stories belongs to its actions.
  const isTopic = campaignType === 'topic';

  // The divider is explicit rather than `first:`. The overview rail below is
  // rendered before section 1, so section 1 was not the first child of the
  // form and `first:border-0 first:pt-0` quietly stopped applying. That drew
  // a rule immediately under the rail, which read as the rail having a
  // stray underline.
  const SectionHeading = ({ n, title, divider = true }: { n: number; title: string; divider?: boolean }) => (
    <h2
      className={`flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white ${
        divider ? 'pt-6 border-t border-gray-100 dark:border-gray-700' : ''
      }`}
    >
      <span className="w-6 h-6 rounded-full bg-purple-600 text-white text-xs font-bold flex items-center justify-center">{n}</span>
      {title}
    </h2>
  );

  // Stage mode: arriving via "Add a stage" on a parent campaign
  // (?parent=<id>&parent_name=<headline>&goal=<stage_goal>). The stage becomes
  // its own campaign linked to the parent; committee stages pick the committee
  // so messages only go to its members.
  const parentCampaignId = searchParams.get('parent') || '';
  const parentName = searchParams.get('parent_name') || '';
  // An action takes the campaign's bill, language, position and issue. The
  // form asks about none of them.
  const isAction = !!parentCampaignId && !edit;
  // A sign-on action keeps its campaign's level and bill, new or edited.
  const signonInherits = isSignon && (isAction || !!edit?.initial.isChild);
  // A letter or sign-on action takes its campaign's bill unless it is given
  // one of its own. A story collection has no bill.
  const actionBillMode = !isTopic && campaignType !== 'storytelling' && (isAction || (isSignon && !!edit?.initial.isChild));
  const [differentBill, setDifferentBill] = useState(edit?.initial.ownBill ?? false);
  // With no campaign bill the picker is simply there, and optional.
  const pickerOpen = !actionBillMode || !parentBill || differentBill;
  const sectionTitles =
    isTopic
      ? ['The campaign']
      : isSignon
      ? [isAction ? 'What this action asks' : 'The campaign', 'The letter']
      : campaignType === 'storytelling'
      ? [isAction ? 'What this action asks' : 'The campaign', 'How stories are collected']
      : [isAction ? 'What this action asks' : 'What the campaign is about', 'Who gets the letters', 'What the letters say'];
  // 2-letter code when the parent is a state-bill campaign: the committee
  // picker then offers that state legislature's committees instead of Congress.
  const stageState = (searchParams.get('state') || '').toUpperCase().slice(0, 2);
  // The campaign has no action every supporter can use yet, so this letter
  // action has to be that one. See general-action.ts.
  const firstLetterAction =
    !edit && !!searchParams.get('parent') && searchParams.get('general') === '0' && (initialType ?? 'advocacy') === 'advocacy';
  // A new campaign goes straight on to its first action, so an organization
  // that only collects stories never has to find the "Add an action" button.
  const [firstAction, setFirstAction] = useState<'letter' | 'story' | 'signon' | 'later'>('letter');
  // A new campaign with no bill says who it writes to. With a bill, the bill decides.
  const [topicState, setTopicState] = useState('');
  const topicCreate = isTopic && !edit;
  const topicLevel: 'federal' | 'state' = targetLevel === 'state' ? 'state' : 'federal';
  const [stageGoal, setStageGoal] = useState<string>(
    firstLetterAction && searchParams.get('goal') === 'committee' ? '' : searchParams.get('goal') || '',
  );
  // A committee action writes to the supporter's legislators on the committee,
  // and its added address follows the rule chosen below.
  const committeeAction = !!parentCampaignId && stageGoal === 'committee';
  const supportersReachable = Number(searchParams.get('supporters') || '0') || 0;
  const parentSlug = searchParams.get('parent_slug') || '';
  // A letter action takes the campaign's position. When the campaign has none,
  // the action asks for one.
  const needsOwnDirection = !!parentCampaignId && campaignType === 'advocacy' && searchParams.get('needs_direction') === '1';
  const [notifySupporters, setNotifySupporters] = useState(true);
  // Preselected by the live-bill-status "Add this stage" suggestion.
  const [targetCommittee, setTargetCommittee] = useState(searchParams.get('committee') || '');
  const [committees, setCommittees] = useState<{ id: string; name: string; chamber: string }[]>([]);

  // Branding is NOT collected here — campaigns automatically carry the org's
  // identity from /dashboard/settings, and orgs wanting the flow on their own
  // site use the embed widget.

  // Storytelling fields
  const [storyPrompt, setStoryPrompt] = useState(edit?.initial.storyPrompt ?? '');
  const [openingQ, setOpeningQ] = useState(edit?.initial.openingQuestion ?? '');
  const [usageStatement, setUsageStatement] = useState(edit?.initial.usageStatement ?? '');
  const [usageTags, setUsageTags] = useState<string[]>(edit?.initial.usageTags ?? []);

  // Optional related bill
  // On a new campaign the bill search takes its level from "Who does this
  // campaign write to?", so it starts where that question starts.
  const [billLevel, setBillLevel] = useState<BillLevel>(edit?.initial.resolvedBill?.level ?? (initialType === 'topic' && !edit ? 'federal' : ''));

  const [resolvedBill, setResolvedBill] = useState<ResolvedBill | null>(edit?.initial.resolvedBill ?? null);
  // Does this campaign reach Congress? Only then does the issue area carry a
  // Library of Congress topic through CWC; otherwise it is display only.
  const needsLocTopic = isSignon ? false : isTopic ? billLevel === 'federal' && (!!edit || !!resolvedBill) : targetLevel === 'federal' || targetLevel === 'both' || billLevel === 'federal';

  // A campaign made of actions can link a bill at either level; its letter
  // actions pick who they write to.
  const billLevelAllowed = (level: BillLevel): boolean => isTopic || actionBillMode || isBillLevelAllowed(targetLevel, level);

  /** Changing who we write to drops a bill that no longer belongs to them. */
  const chooseTargetLevel = (level: 'federal' | 'state' | 'both' | 'local') => {
    setTargetLevel(level);
    if (billLevelAfterTargetChange(level, billLevel) !== billLevel) {
      setBillLevel('');
      setBillQuery('');
      resetBill();
    }
  };
  const [billState, setBillState] = useState(edit?.initial.resolvedBill?.state ?? '');
  /** A new campaign's level and state, set once and handed to the bill search. Changing either clears a bill already picked. */
  const chooseTopicLevel = (level: 'federal' | 'state', stateCode: string) => {
    setTargetLevel(level);
    setTopicState(level === 'state' ? stateCode : '');
    setBillLevel(level);
    setBillState(level === 'state' ? stateCode : '');
    setBillQuery('');
    setBillCandidates(null);
    resetBill();
  };
  // Local campaigns carry their state in bill_state, the way the Reno
  // rezoning case does. Only states we hold rosters for are offered: picking
  // local anywhere else ends the flow with nobody to write to.
  // Addresses the organization names itself: a committee inbox, a
  // commission's comment address, a clerk who takes testimony. None of the
  // 2,699 state committees or 49 federal ones on file carry an email, and an
  // organization running a campaign about one already knows the address.
  // A new committee action sends to its member first; every existing campaign keeps 'always'.
  const [recipientsModeSel, setRecipientsModeSel] = useState<'always' | 'when_no_member'>(edit?.initial.recipientsMode ?? 'when_no_member');
  const [extraRecipients, setExtraRecipients] = useState<Array<{ name: string; title: string; email: string }>>(edit?.initial.extraRecipients ?? []);
  const [localState, setLocalState] = useState(
    edit?.initial.resolvedBill?.state ?? (LOCAL_ROSTER_STATES.length === 1 ? LOCAL_ROSTER_STATES[0] : ''),
  );
  const [billQuery, setBillQuery] = useState(edit?.initial.resolvedBill?.ref ?? '');
  // What the default first question would be for this campaign, as the placeholder.
  const openingRef = shortBillRef(resolvedBill?.ref ?? (parentBill ? parentBill.split(',')[0] : null));
  const openingQuestionPlaceholder = openingRef
    ? `How would ${openingRef} affect you or people you know?`
    : 'How would free school breakfast change things for your family?';

  const [billStatus, setBillStatus] = useState<'idle' | 'resolving' | 'notfound' | 'error'>('idle');

  // An action about its own bill writes to that bill's legislature: Congress
  // for a federal bill, that state's legislature for a state bill. Its
  // committees and its list of officials follow.
  const ownBillActive = actionBillMode && pickerOpen && !!resolvedBill;
  const ownLevel: 'federal' | 'state' | undefined = ownBillActive ? resolvedBill!.level : undefined;
  const ownBillState = ownLevel === 'state' ? resolvedBill!.state : undefined;
  const actionTarget = ownLevel ?? targetLevel;
  const committeeState = ownBillActive ? (ownBillState ?? '') : stageState;
  const ownLevelKey = ownLevel ? `${ownLevel}:${ownBillState ?? ''}` : '';
  // The bill the sample letter names: the action's own, else its campaign's.
  const sampleBillRef = ownBillActive
    ? resolvedBill!.ref
    : actionBillMode
      ? (parentBill ? parentBill.split(',')[0].trim() : null)
      : resolvedBill?.ref ?? null;
  // An action about its own bill has its own position, which starts as the campaign's.
  // A sign-on letter says where it stands in its own words, so it is asked
  // only once a bill is linked, and only to record how that bill ended.
  const showOwnStand = actionBillMode && pickerOpen && (!isSignon || !!resolvedBill);
  const resetToCampaignBill = () => {
    setDifferentBill(false);
    setBillLevel('');
    setBillState('');
    setBillQuery('');
    setResolvedBill(null);
    setBillStatus('idle');
    clearFieldError('actionBill');
    setDirection(parentDirection ?? '');
  };

  // The list is the committees of the legislature this action writes to: its
  // own bill's, or its campaign's.
  useEffect(() => {
    if (stageGoal !== 'committee') return;
    let current = true;
    setCommittees([]);
    fetch(`/api/committees${committeeState ? `?state=${committeeState}` : ''}`)
      .then((r) => r.json())
      .then((d) => {
        if (!current) return;
        const list = (d.committees || []).filter((c: { chamber: string }) => c.chamber !== 'joint');
        setCommittees(list);
        // A committee from the other legislature is no longer a choice.
        setTargetCommittee((picked) => (picked && !list.some((c: { id: string }) => c.id === picked) ? '' : picked));
      })
      .catch(() => {});
    return () => { current = false; };
  }, [stageGoal, committeeState]);

  // A different level of government means a different list of officials.
  useEffect(() => {
    if (!actionBillMode) return;
    setTargetMode('all');
    setTargetOfficials([]);
    if (ownLevel) setTargetParty((p) => ({ ...p, level: ownLevel, state: undefined }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownLevelKey]);

  // Suggestion from headline/description text
  const [suggestion, setSuggestion] = useState<
    { detectedRaw: string; ref: string; level: 'federal' | 'state'; title?: string; url?: string; state?: string; needsState?: boolean } | null
  >(null);
  const [dismissedRefs, setDismissedRefs] = useState<Set<string>>(new Set());
  const resolveCache = useRef<Map<string, ResolvedBill | null>>(new Map());

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Submission navigates straight to the campaign hub; guards double-saves of
  // the draft while the redirect is in flight.
  const [submitted, setSubmitted] = useState(false);

  // Validation errors live next to the field they describe, not in one box at
  // the top of a long form.
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const clearFieldError = (field: string) =>
    setFieldErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  const FieldError = ({ field }: { field: string }) =>
    fieldErrors[field] ? (
      <p className="text-sm text-red-600 dark:text-red-400 mt-1">{fieldErrors[field]}</p>
    ) : null;

  const renderStand = (label: React.ReactNode, help: string) => (
    <div data-field="direction">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {label}
        </label>
        <div className="grid grid-cols-3 gap-3">
          {([['support', 'Support'], ['oppose', 'Oppose'], ['', 'Neutral']] as const).map(([d, lbl]) => (
            <button
              key={d || 'neutral'}
              type="button"
              aria-pressed={direction === d}
              onClick={() => { setDirection(d); clearFieldError('direction'); }}
              className={`px-4 py-3 rounded-xl border-2 text-left transition-colors ${
                direction === d
                  ? d === 'support'
                    ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/20'
                    : d === 'oppose'
                      ? 'border-rose-500 bg-rose-50 dark:bg-rose-900/20'
                      : 'border-purple-500 bg-purple-50 dark:bg-purple-900/20'
                  : 'border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500'
              }`}
            >
              <span className="block text-base font-semibold text-gray-900 dark:text-white">{lbl}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
          {help}
        </p>
      </div>
  );

  // Draft persistence — a refresh or crash shouldn't cost the org its work.
  // Stage mode is skipped: those forms carry URL context (parent, goal,
  // committee) that a stale draft would fight with.
  const draftKey = `campaign-draft:${campaignType}`;
  const skipDraft = !!parentCampaignId || !!edit;
  const [draftRestored, setDraftRestored] = useState(false);
  useEffect(() => {
    if (skipDraft) return;
    try {
      const raw = localStorage.getItem(draftKey);
      if (!raw) return;
      const d = JSON.parse(raw);
      // URL prefills (?ask, ?issue) win over the stored draft.
      if (d.headline && !searchParams.get('ask')) setHeadline(d.headline);
      if (d.description) setDescription(d.description);
      if (d.issueArea && !searchParams.get('issue')) {
        setIssueArea(d.issueArea);
        setIssueCategory(d.issueCategory || '');
      }
      if (d.targetLevel) setTargetLevel(d.targetLevel);
      if (d.direction) setDirection(d.direction);
      if (d.messageTemplate) setMessageTemplate(d.messageTemplate);
      if (d.letterBody) setLetterBody(d.letterBody);
      if (d.storyPrompt) setStoryPrompt(d.storyPrompt);
      if (d.usageStatement) setUsageStatement(d.usageStatement);
      if (Array.isArray(d.usageTags) && d.usageTags.length > 0) setUsageTags(d.usageTags);
      if (d.billLevel) setBillLevel(d.billLevel);
      if (d.billState) setBillState(d.billState);
      if (d.billQuery) setBillQuery(d.billQuery);
      if (d.resolvedBill) setResolvedBill(d.resolvedBill);
      setDraftRestored(true);
    } catch {
      // corrupt draft — ignore it
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (skipDraft || submitted) return;
    const timer = setTimeout(() => {
      const hasContent =
        headline.trim() || description.trim() || messageTemplate.trim() || storyPrompt.trim() || letterBody.trim();
      if (!hasContent) return;
      try {
        localStorage.setItem(
          draftKey,
          JSON.stringify({
            headline, description, issueArea, issueCategory, targetLevel, direction,
            messageTemplate, letterBody, storyPrompt, usageStatement, usageTags,
            billLevel, billState, billQuery, resolvedBill,
          })
        );
      } catch {
        // storage full/unavailable — drafts are best-effort
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [
    skipDraft, submitted, draftKey, headline, description, issueArea, issueCategory, targetLevel,
    direction, messageTemplate, letterBody, storyPrompt, usageStatement, usageTags,
    billLevel, billState, billQuery, resolvedBill,
  ]);
  const discardDraft = () => {
    try { localStorage.removeItem(draftKey); } catch { /* best-effort */ }
    setHeadline(searchParams.get('ask') || '');
    setDescription('');
    setIssueArea(searchParams.get('issue') || '');
    setIssueCategory(searchParams.get('category') || '');
    setTargetLevel('federal');
    setDirection('');
    setMessageTemplate('');
    setTalkingPointsCoverage('all');
    setSocialToolkit(false);
    setSocialTag('');
    setStoryPrompt('');
    setUsageStatement('');
    setUsageTags([]);
    setLanguage('en');
    setTargetMode('all');
    setTargetOfficials([]);
    setTargetParty({ party: 'D', chamber: 'both', level: 'federal' });
    setBillLevel('');
    setBillState('');
    setBillQuery('');
    setResolvedBill(null);
    setBillStatus('idle');
    setSuggestion(null);
    setFieldErrors({});
    setError(null);
    setDraftRestored(false);
  };

  // Reset any prior resolution when the bill inputs change
  const resetBill = () => {
    setResolvedBill(null);
    setBillStatus('idle');
  };

  // State bills are picked from a short list, so nobody has to know whether
  // the state says HB or AB. A number or a few words, one chamber or both.
  const [billChamber, setBillChamber] = useState<'' | 'lower' | 'upper'>('');
  const [billCandidates, setBillCandidates] = useState<{ ref: string; title: string; chamber: 'lower' | 'upper' | null }[] | null>(null);
  const searchStateBills = async () => {
    const query = billQuery.trim();
    if (!query) return;
    if (!billState) { setBillStatus('error'); return; }
    setBillStatus('resolving');
    setResolvedBill(null);
    setBillCandidates(null);
    try {
      const res = await fetch('/api/bills/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level: 'state', state: billState, query, list: true, chamber: billChamber || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.candidates)) { setBillStatus('error'); return; }
      setBillCandidates(data.candidates);
      setBillStatus(data.candidates.length === 0 ? 'notfound' : 'idle');
    } catch {
      setBillStatus('error');
    }
  };

  const resolveBill = async (override?: unknown) => {
    const query = (typeof override === 'string' ? override : billQuery).trim();
    if (!billLevel || !query) return;
    if (billLevel === 'state' && !billState) {
      setBillStatus('error');
      return;
    }
    setBillStatus('resolving');
    setResolvedBill(null);
    try {
      const res = await fetch('/api/bills/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          level: billLevel,
          state: billLevel === 'state' ? billState : undefined,
          query,
        }),
      });
      const data = await res.json();
      if (res.ok && data.found) {
        setResolvedBill({
          level: billLevel,
          state: data.state,
          ref: data.ref,
          title: data.title,
          url: data.url,
        });
        setBillStatus('idle');
      } else {
        setBillStatus('notfound');
      }
    } catch {
      setBillStatus('error');
    }
  };

  // Suggest a bill detected in the headline/description (debounced, cached).
  // Suggestion only — never sets a bill without an explicit "Use this" click.
  useEffect(() => {
    if (resolvedBill) { setSuggestion(null); return; }
    const refs = detectBillReferences(`${headline} ${description}`);
    if (refs.length === 0) { setSuggestion(null); return; }
    const ref = refs[0];
    if (dismissedRefs.has(ref.raw)) { setSuggestion(null); return; }

    const timer = setTimeout(async () => {
      // State bills can't be resolved without a chosen state
      if (ref.level === 'state' && !billState) {
        setSuggestion({ detectedRaw: ref.raw, ref: ref.raw, level: 'state', needsState: true });
        return;
      }
      const cacheKey = ref.level === 'state' ? `state:${billState}:${ref.raw}` : `fed:${ref.raw}`;
      let resolved = resolveCache.current.get(cacheKey);
      if (resolved === undefined) {
        try {
          const res = await fetch('/api/bills/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              level: ref.level,
              state: ref.level === 'state' ? billState : undefined,
              query: ref.raw,
            }),
          });
          const data = await res.json();
          resolved = res.ok && data.found
            ? { level: ref.level, state: data.state, ref: data.ref, title: data.title, url: data.url }
            : null;
        } catch {
          resolved = null;
        }
        resolveCache.current.set(cacheKey, resolved);
      }
      setSuggestion(
        resolved
          ? { detectedRaw: ref.raw, ref: resolved.ref, level: resolved.level, title: resolved.title, url: resolved.url, state: resolved.state }
          : null
      );
    }, 600);

    return () => clearTimeout(timer);
  }, [headline, description, billState, resolvedBill, dismissedRefs]);

  const useSuggestion = () => {
    if (!suggestion?.url || !suggestion.title) return;
    setBillLevel(suggestion.level);
    if (suggestion.level === 'state' && suggestion.state) setBillState(suggestion.state);
    setBillQuery(suggestion.ref);
    setResolvedBill({
      level: suggestion.level,
      state: suggestion.state,
      ref: suggestion.ref,
      title: suggestion.title,
      url: suggestion.url,
    });
    setBillStatus('idle');
    setSuggestion(null);
  };

  const dismissSuggestion = () => {
    if (suggestion) setDismissedRefs((prev) => new Set(prev).add(suggestion.detectedRaw));
    setSuggestion(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Collect every problem at once, in the form's visual order, so one
    // submit shows everything that needs fixing.
    const errs: Record<string, string> = {};
    if (topicCreate && topicLevel === 'state' && !topicState) {
      errs.topicState = 'Pick the state this campaign writes to.';
    }
    if (campaignType === 'advocacy' && parentCampaignId && !stageGoal) {
      errs.stageGoal = 'Choose what this action is trying to achieve';
    }
    if (campaignType === 'advocacy' && stageGoal === 'committee' && !targetCommittee) {
      errs.targetCommittee = 'Pick the committee this action targets';
    }
    if (campaignType === 'advocacy') Object.assign(errs, validateExtraRecipients(extraRecipients));
    if (!headline.trim() || headline.trim().length < 3) {
      errs.headline = 'Headline must be at least 3 characters';
    }
    if (!description.trim() || description.trim().length < 10) {
      errs.description = 'Description must be at least 10 characters';
    }
    if (isTopic) {
      if (needsLocTopic && !issueArea.trim()) {
        errs.issueArea = 'Choose a topic. Offices in Congress sort mail by topic.';
      }
    } else if (campaignType === 'advocacy') {
      // Only a message bound for Congress needs it. CWC's schema demands at
      // least one Library of Congress topic, and without an issue area we
      // guess from the headline: across the campaigns on the site today that
      // guess changes the topic on 54 of 86 federal campaigns and lands on
      // the generic "Government Operations and Politics" for 36 of them,
      // which is how a health bill reaches the wrong staffer. State
      // campaigns carry no such code, so there it is only a label.
      if (billLevel && !billLevelAllowed(billLevel)) {
        errs.targetLevel = targetLevel === 'federal' ? 'This campaign writes to Congress, so it can only link a bill in Congress.' : 'This campaign writes to state legislators, so it can only link a state bill.';
      }
      if (actionBillMode && parentBill && differentBill && !resolvedBill) {
        errs.actionBill = 'Look up the bill for this action, or use the campaign\u2019s bill.';
      }
      if (needsLocTopic && !issueArea.trim() && !parentCampaignId) {
        errs.issueArea = 'Choose a topic. Offices in Congress sort mail by topic.';
      }
      // Stages inherit the parent's position — only standalone campaigns pick.
      if (!direction && (!parentCampaignId || needsOwnDirection) && !(ownBillActive && showOwnStand)) {
        errs.direction = 'Choose whether this campaign asks people to support or oppose';
      }
    } else if (isSignon) {
      if (!signonInherits && billLevel && !billLevelAllowed(billLevel)) {
        errs.targetLevel = targetLevel === 'federal' ? 'This letter goes to Congress, so it can only link a bill in Congress.' : 'This letter goes to state legislators, so it can only link a state bill.';
      }
      if (actionBillMode && parentBill && differentBill && !resolvedBill) {
        errs.actionBill = 'Look up the bill for this action, or use the campaign\u2019s bill.';
      }
      if (letterBody.trim().length < LETTER_BODY_MIN) {
        errs.letterBody = 'Write the letter people will sign';
      }
    } else if (campaignType === 'storytelling') {
      if (usageTags.length < 1) {
        errs.usageTags = 'Select at least one way you’d like to use these stories';
      }
    }
    setFieldErrors(errs);
    const firstError = Object.keys(errs)[0];
    if (firstError) {
      setTimeout(() => {
        document.querySelector(`[data-field="${firstError}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 0);
      return;
    }

    setIsSubmitting(true);

    try {
      // Branding is applied server-side from the org's profile settings.
      const sharedBody = {
        campaign_type: campaignType,
        language,
        headline: headline.trim(),
        description: description.trim(),
        issue_area: issueCategory || issueArea,
        issue_subtopic: issueCategory ? issueArea : null,
      };
      // Narrow targeting (create only; committee actions carry their own).
      const targetingBody =
        stageGoal === 'committee'
          ? {}
          : targetMode === 'officials' && targetOfficials.length > 0
            ? { target_officials: targetOfficials }
            : targetMode === 'party'
              ? { target_party: targetParty }
              : {};
      const topicBill = resolvedBill
        ? {
            bill_level: resolvedBill.level,
            bill_state: resolvedBill.level === 'state' ? resolvedBill.state : undefined,
            bill_ref: resolvedBill.ref,
            bill_title: resolvedBill.title,
            bill_url: resolvedBill.url,
          }
        : {};
      const body = isTopic
        ? {
            ...sharedBody,
            ...(direction ? { direction } : {}),
            ...topicBill,
            // With no bill, the organization says who the campaign writes to.
            ...(!resolvedBill
              ? { target_level: targetLevel === 'state' ? 'state' : 'federal', ...(targetLevel === 'state' && topicState ? { bill_state: topicState } : {}) }
              : {}),
          }
        : isSignon
        ? {
            ...sharedBody,
            letter_body: letterBody.trim(),
            target_level: actionTarget,
            ...(targetLevel === 'local' && localState ? { bill_state: localState } : {}),
            ...topicBill,
            ...(ownBillActive ? { direction: direction || null } : {}),
            ...(parentCampaignId ? { parent_campaign_id: parentCampaignId } : {}),
          }
        : campaignType === 'advocacy'
        ? {
            ...sharedBody,
            target_level: actionTarget,
            ...(targetLevel === 'local' && localState ? { bill_state: localState } : {}),
            // On its own bill an action may take no position: null says so.
            direction: ownBillActive ? direction || null : direction || undefined,
            message_template: messageTemplate.trim() || null,
            ask: ask.trim() || null,
            opening_question: openingQ.trim() || null,
            talking_points_coverage: talkingPointsCoverage,
            social_toolkit: socialToolkit && !!messageTemplate.trim(),
            social_tag: socialTag.trim() || null,
            ...(edit ? {} : targetingBody),
            // The same list the edit form sends, so an address can be set
            // when the campaign is created and not only afterwards.
            extra_recipients: extraRecipientsPayload(extraRecipients),
            ...recipientsModePayload({
              committeeAction: committeeAction,
              addressCount: extraRecipientsPayload(extraRecipients).length,
              mode: recipientsModeSel,
            }),
            ...(parentCampaignId
              ? {
                  parent_campaign_id: parentCampaignId,
                  stage_goal: stageGoal || 'custom',
                  notify_supporters: notifySupporters,
                  ...(stageGoal === 'committee' && targetCommittee
                    ? { target_committee: targetCommittee, ...(committeeState ? { target_committee_state: committeeState } : {}) }
                    : {}),
                }
              : {}),
            ...(resolvedBill
              ? {
                  bill_level: resolvedBill.level,
                  bill_state: resolvedBill.level === 'state' ? resolvedBill.state : undefined,
                  bill_ref: resolvedBill.ref,
                  bill_title: resolvedBill.title,
                  bill_url: resolvedBill.url,
                }
              : {}),
          }
        : {
            ...sharedBody,
            story_prompt: storyPrompt.trim() || null,
            story_questions: storyQuestions.filter((q) => q.text.trim()).map((q) => ({ id: q.id, text: q.text.trim() })),
            usage_statement: usageStatement.trim() || null,
            usage_tags: usageTags,
            ...(parentCampaignId ? { parent_campaign_id: parentCampaignId } : {}),
            // Change/revoke is standardized (self-service), so there's no
            // per-campaign policy or recipient email to collect.
            edit_revoke_policy: null,
            recipient_email: null,
          };

      // Edits go to PATCH on the existing campaign; stage/parent structure,
      // campaign type, and story policy fields are fixed at creation.
      const editBody = isTopic
        ? {
            language,
            headline: headline.trim(),
            description: description.trim(),
            direction: direction || null,
            // Explicit nulls clear a previously linked bill.
            bill_level: resolvedBill?.level ?? null,
            bill_state: resolvedBill?.level === 'state' ? (resolvedBill.state ?? null) : null,
            bill_ref: resolvedBill?.ref ?? null,
            bill_title: resolvedBill?.title ?? null,
            bill_url: resolvedBill?.url ?? null,
          }
        : isSignon
        ? {
            ...sharedBody,
            letter_body: letterBody.trim(),
            ...(signonInherits
              ? ownBillActive
                ? {
                    bill_level: resolvedBill!.level,
                    bill_state: resolvedBill!.level === 'state' ? resolvedBill!.state : undefined,
                    bill_ref: resolvedBill!.ref,
                    bill_title: resolvedBill!.title,
                    bill_url: resolvedBill!.url,
                    direction: direction || null,
                  }
                : { use_campaign_bill: true }
              : {
                  target_level: targetLevel,
                  // Explicit nulls clear a previously linked bill.
                  bill_level: resolvedBill?.level ?? null,
                  bill_state: resolvedBill?.level === 'state' ? (resolvedBill.state ?? null) : (targetLevel === 'local' && localState ? localState : null),
                  bill_ref: resolvedBill?.ref ?? null,
                  bill_title: resolvedBill?.title ?? null,
                  bill_url: resolvedBill?.url ?? null,
                }),
          }
        : campaignType === 'advocacy'
        ? {
            ...sharedBody,
            target_level: targetLevel,
            ...(targetLevel === 'local' && localState ? { bill_state: localState } : {}),
            extra_recipients: extraRecipientsPayload(extraRecipients),
            ...(direction ? { direction } : {}),
            message_template: messageTemplate.trim() || null,
            ask: ask.trim() || null,
            opening_question: openingQ.trim() || null,
            redirect_url: redirectUrl.trim() || null,
            talking_points_coverage: talkingPointsCoverage,
            social_toolkit: socialToolkit && !!messageTemplate.trim(),
            social_tag: socialTag.trim() || null,
            // Explicit nulls clear a previously linked bill.
            bill_level: resolvedBill?.level ?? null,
            bill_state: resolvedBill?.level === 'state' ? (resolvedBill.state ?? null) : null,
            bill_ref: resolvedBill?.ref ?? null,
            bill_title: resolvedBill?.title ?? null,
            bill_url: resolvedBill?.url ?? null,
          }
        : {
            ...sharedBody,
            story_prompt: storyPrompt.trim() || null,
            story_questions: storyQuestions.filter((q) => q.text.trim()).map((q) => ({ id: q.id, text: q.text.trim() })),
            usage_statement: usageStatement.trim() || null,
            usage_tags: usageTags,
          };
      const res = edit
        ? await fetch(`/api/campaigns/${edit.slug}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(editBody),
          })
        : await fetch('/api/campaigns', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || (edit ? 'Failed to save changes' : 'Failed to create campaign'));
      }

      trackEvent(edit ? 'campaign_edited' : 'campaign_created', { issue: issueArea });
      setSubmitted(true);
      try { localStorage.removeItem(draftKey); } catch { /* best-effort */ }
      // Live immediately. Straight to the campaign hub; a new step lands on
      // the hub of the campaign it belongs to.
      if (!edit && isTopic && firstAction !== 'later' && data?.id && data?.slug) {
        // A brand new campaign has no action every supporter can use yet.
        router.push(addActionHref(data, firstAction, { needsGeneral: true }));
        return;
      }
      router.push(`/campaign/${!edit && parentSlug ? parentSlug : data.slug}/analytics`);
    } catch (err) {
      setError(err instanceof Error ? err.message : (edit ? 'Failed to save changes' : 'Failed to create campaign'));
      setIsSubmitting(false);
    }
  };

  const languageField = (
      <div data-field="language">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          Language
        </label>
        <select
          value={language}
          onChange={(e) => setLanguage(e.target.value === 'es' ? 'es' : 'en')}
          className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent bg-surface dark:bg-gray-700 text-gray-900 dark:text-white"
        >
          <option value="en">English</option>
          <option value="es">Español</option>
        </select>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
          {campaignType === 'storytelling'
            ? 'Storytellers see the campaign in this language. Write your prompt in it too.'
            : 'Supporters see the campaign in this language. A letter written in Spanish is sent with an English translation.'}
        </p>
      </div>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {error && (
        <div className="p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-xl">
          <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
        </div>
      )}

      {draftRestored && (
        <div className="flex items-center justify-between gap-3 p-3 bg-gray-50 dark:bg-gray-700/50 border border-gray-200 dark:border-gray-600 rounded-xl">
          <p className="text-sm text-gray-600 dark:text-gray-300">We restored your unsubmitted draft.</p>
          <button
            type="button"
            onClick={discardDraft}
            className="text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 underline shrink-0"
          >
            Start fresh
          </button>
        </div>
      )}

      {/* A story action under a letter campaign */}
      {parentCampaignId && campaignType === 'storytelling' && (
        <div className="p-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-700 rounded-xl">
          <p className="text-sm text-blue-800 dark:text-blue-300">
            <span className="font-semibold">Adding an action{parentName ? ` to “${parentName}”` : ''}.</span> Stories
            collected here are added to the campaign&apos;s totals. It has its own link.
          </p>
        </div>
      )}

      {/* A sign-on action under a campaign */}
      {parentCampaignId && isSignon && (
        <div className="p-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-700 rounded-xl">
          <p className="text-sm text-blue-800 dark:text-blue-300">
            <span className="font-semibold">Adding an action{parentName ? ` to “${parentName}”` : ''}.</span> Signatures
            collected here are added to the campaign&apos;s totals. It has its own link.
          </p>
        </div>
      )}

      {/* Stage mode — this campaign is one step of a parent initiative */}
      {parentCampaignId && campaignType === 'advocacy' && (
        <div className="p-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-700 rounded-xl space-y-3">
          <p className="text-sm text-blue-800 dark:text-blue-300">
            <span className="font-semibold">Adding an action{parentName ? ` to “${parentName}”` : ''}.</span> Letters
            from this action go only to the officials you choose below. Its numbers are added to the campaign&apos;s totals.
          </p>
          <div data-field="stageGoal">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              What is this action trying to achieve? <span className="text-red-500">*</span>
            </label>
            <select
              value={stageGoal}
              onChange={(e) => { setStageGoal(e.target.value); clearFieldError('stageGoal'); }}
              className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-surface dark:bg-gray-800 text-gray-900 dark:text-white text-sm"
            >
              <option value="">Choose a goal…</option>
              <option value="cosponsor">Ask officials to sign on to the bill</option>
              {!firstLetterAction && <option value="committee">Ask a committee to pass the bill</option>}
              <option value="floor_house">House floor vote</option>
              <option value="floor_senate">Senate floor vote</option>
              <option value="thank_you">Thank officials</option>
              <option value="custom">Other action</option>
            </select>
            <FieldError field="stageGoal" />
          </div>
          <div>
            <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer select-none">
              <input type="checkbox" checked={notifySupporters} onChange={(e) => setNotifySupporters(e.target.checked)} className="mt-0.5" />
              <span>
                Email everyone who already took part in this campaign
                {supportersReachable > 0 ? ` (${supportersReachable.toLocaleString()} people have an email on file)` : ''}
                <span className="block text-xs text-gray-500 dark:text-gray-400">Skips anyone who unsubscribed. Every email carries a one-click unsubscribe.</span>
              </span>
            </label>
            {/* Nobody should send mail to their whole list without reading it
                first. The preview renders the same template the sender uses. */}
            {notifySupporters && parentSlug && (
              <div className="mt-1.5 ml-6">
                <SupporterEmailPreview parentSlug={parentSlug} headline={headline} />
              </div>
            )}
          </div>
          {stageGoal === 'committee' && (
            <div data-field="targetCommittee">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                Which committee? <span className="text-red-500">*</span>
              </label>
              <select
                value={targetCommittee}
                onChange={(e) => { setTargetCommittee(e.target.value); clearFieldError('targetCommittee'); }}
                className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-surface dark:bg-gray-800 text-gray-900 dark:text-white text-sm"
              >
                <option value="">Choose a committee…</option>
                {stageState ? (
                  <>
                    {/* Nebraska has one chamber, so lower and upper would both
                        be empty and both labelled "Legislature". Show its
                        single group instead. */}
                    {!isUnicameral(stageState) && (
                      <>
                        <optgroup label={`${stageState} ${chamberName(stageState, 'lower')}`}>
                          {committees.filter((c) => c.chamber === 'lower').map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </optgroup>
                        <optgroup label={`${stageState} Senate`}>
                          {committees.filter((c) => c.chamber === 'upper').map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </optgroup>
                      </>
                    )}
                    <optgroup label={isUnicameral(stageState) ? `${stageState} Legislature` : 'Chamber-wide / Joint'}>
                      {committees.filter((c) => c.chamber === 'legislature').map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </optgroup>
                  </>
                ) : (
                  <>
                    <optgroup label="House">
                      {committees.filter((c) => c.chamber === 'house').map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </optgroup>
                    <optgroup label="Senate">
                      {committees.filter((c) => c.chamber === 'senate').map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </optgroup>
                  </>
                )}
              </select>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                Letters for this action go only to members of this committee. A supporter with no official on the committee is shown other ways to help.
              </p>
              <FieldError field="targetCommittee" />
            </div>
          )}
        </div>
      )}

      {/* What the whole form covers, before any of it. Separated from the
          first section by its own rule, so it reads as an overview rather
          than as a label sitting on top of the heading it repeats. */}
      {!edit && !isTopic && (
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500 dark:text-gray-400 pb-5 border-b border-gray-100 dark:border-gray-700">
          {sectionTitles.map((title, i) => (
            <li key={title} className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 font-semibold flex items-center justify-center">{i + 1}</span>
              <span>{title}</span>
              {i < sectionTitles.length - 1 && <span className="text-gray-300 dark:text-gray-600" aria-hidden="true">·</span>}
            </li>
          ))}
        </ol>
      )}
      {!isTopic && <SectionHeading n={1} title={sectionTitles[0]} divider={false} />}

      {/* Headline */}
      <div data-field="headline">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {isTopic ? 'Campaign name' : isAction ? 'Action title' : 'Campaign Headline'} <span className="text-red-500">*</span>
        </label>
        <input
          type="text"
          value={headline}
          onChange={(e) => { setHeadline(e.target.value); clearFieldError('headline'); }}
          placeholder={isTopic
            ? 'e.g., Fund child care, or Pass AB 156'
            : isSignon
            ? 'e.g., Sign our letter to the Education Committee'
            : campaignType === 'storytelling'
            ? 'e.g., Tell your story: how housing costs hit your family'
            : isAction
              ? 'e.g., Ask the Education Committee to pass AB 156'
              : 'e.g., Protect our local parks funding'}
          maxLength={100}
          className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
        />
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{headline.length}/100 characters</p>
        <FieldError field="headline" />
      </div>

      {/* Description */}
      <div data-field="description">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {isTopic ? 'Short description' : 'Description'} <span className="text-red-500">*</span>
        </label>
        <textarea
          value={description}
          onChange={(e) => { setDescription(e.target.value); clearFieldError('description'); }}
          placeholder={isTopic
            ? 'Say what this campaign is about and what you hope to change.'
            : isSignon
            ? 'Say who the letter is for and why people are signing it.'
            : campaignType === 'storytelling'
            ? 'e.g., We’re collecting personal stories about how rising housing costs are affecting families in our community, to share with legislators and show why this issue matters.'
            : isAction
              ? 'Say what this action asks people to do and why now.'
              : 'Explain the issue and why you are asking people to write.'}
          rows={4}
          maxLength={500}
          className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent resize-none bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
        />
        {campaignType === 'storytelling' && (
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            This is the campaign page introduction: who you are, why you are collecting stories, and what you will do with them. Put the question you want people to answer in the story prompt below, not here.
          </p>
        )}
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{description.length}/500 characters</p>
        <FieldError field="description" />
      </div>

      {/* Language the participant-facing flow speaks. Spanish participants get a
          bilingual letter either way; this switches the buttons, labels, and
          the AI guide to Spanish so they can get through the flow. */}
      {/* An action speaks its campaign's language, set when it is created. */}
      {!isAction && !isTopic && languageField}

      {(campaignType === 'advocacy' || isSignon || isTopic) && (
        <>
      {/* Issue Area (advocacy only — storytelling uses the story prompt for
          its topic; actions inherit the parent campaign's issue) */}
      {!parentCampaignId && !isSignon && (!isTopic || (billLevel === 'federal' && (!!edit || !!resolvedBill))) && (
      <div data-field="issueArea">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          Topic{' '}
          {needsLocTopic ? (
            <span className="text-red-500">*</span>
          ) : (
            <span className="font-normal text-gray-500 dark:text-gray-400">(optional)</span>
          )}
        </label>
        <IssuePicker
          value={issueArea}
          category={issueCategory}
          onChange={(issue, category) => {
            setIssueArea(issue);
            setIssueCategory(category);
            clearFieldError('issueArea');
          }}
        />
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
          {needsLocTopic
            ? 'Offices in Congress sort mail by topic. Choose the one that fits best.'
            : 'Used to label the campaign.'}
        </p>
        <FieldError field="issueArea" />
      </div>
      )}

      {campaignType === 'advocacy' && <SectionHeading n={2} title={sectionTitles[1]} />}

      {/* Target Level. Hidden on a step, which inherits the parent's. */}
      {!parentCampaignId && !isTopic && !signonInherits && (
      <div data-field="targetLevel">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          Target Representatives <span className="text-red-500">*</span>
        </label>
        <div className="flex gap-3">
          {/* 'both' is not offered. A campaign writing to two levels at once
              asked people to do two things under one heading, and the bill
              picker below had to explain itself to compensate. Campaigns
              created before this keep it and still work. */}
          {(['federal', 'state', 'local'] as const).map((level) => (
            <label
              key={level}
              className={`flex-1 text-center px-4 py-3 rounded-xl border-2 cursor-pointer transition-colors ${
                targetLevel === level
                  ? 'border-purple-600 bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300'
                  : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-gray-400'
              }`}
            >
              <input
                type="radio"
                name="targetLevel"
                value={level}
                checked={targetLevel === level}
                onChange={() => chooseTargetLevel(level)}
                className="sr-only"
              />
              <span className="text-sm font-medium capitalize">{level}</span>
            </label>
          ))}
        </div>
        <FieldError field="targetLevel" />

        {targetLevel === 'local' && (
          <div className="mt-3">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              Which state <span className="text-red-500">*</span>
            </label>
            <select
              value={localState}
              onChange={(e) => setLocalState(e.target.value)}
              className="w-full sm:w-64 rounded-xl border border-gray-300 dark:border-gray-600 bg-surface dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-white"
            >
              <option value="">Select a state</option>
              {LOCAL_ROSTER_STATES.map((code: string) => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Local campaigns are available in the states listed here.
            </p>
          </div>
        )}
      </div>
      )}

      {/* Narrow targeting — hidden in edit mode (targeting is fixed at
          creation) and on committee actions (the committee picker rules).
          In edit mode, say why the picker is missing so an org that targeted
          the wrong officials knows what its options are. */}
      {edit && !isTopic && !isSignon && stageGoal !== 'committee' && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          You can still change which level of government this campaign writes to. The list of specific officials or the party cannot be changed after launch. To write to different officials, add an action or create a new campaign.
        </p>
      )}
      {firstLetterAction && !isSignon && (
        <div data-testid="general-action-note">
          <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Each supporter&apos;s own officials</p>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            This is the campaign&apos;s general action, so every supporter can use it. Each one writes to the officials who represent their address.
            After this, you can add actions for a committee, specific officials or one party. Supporters those officials do not represent are sent here.
          </p>
        </div>
      )}
      {!edit && !isTopic && !isSignon && !firstLetterAction && stageGoal !== 'committee' && (
        <TargetPicker
          mode={targetMode}
          officials={targetOfficials}
          party={targetParty}
          key={ownLevelKey || 'campaign'}
          billState={ownBillActive ? ownBillState : billState || stageState || undefined}
          level={ownLevel}
          onModeChange={setTargetMode}
          onOfficialsChange={setTargetOfficials}
          onPartyChange={setTargetParty}
          hasParent={!!parentCampaignId}
        />
      )}

      {/* An address the organization supplies, for a body we cannot look up. */}
      {campaignType === 'advocacy' && !isTopic && (
        <div data-field="extraRecipients">
          {committeeAction ? (
            <fieldset className="mb-3" data-field="recipientsMode">
              <legend className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                The committee&apos;s address <span className="text-gray-400 dark:text-gray-500 font-normal">(optional)</span>
              </legend>
              <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
                Supporters whose own legislators sit on the committee write to those legislators.
              </p>
              {extraRecipients.length === 0 ? (
                // The two choices below only mean something once there is an
                // address. Without one, say what really happens.
                <p className="text-sm text-gray-700 dark:text-gray-300" data-testid="committee-no-address-note">
                  {othersNote(true)} Add the committee&apos;s address if you want them to write to the committee instead.
                </p>
              ) : (
                COMMITTEE_ADDRESS_RULES.map(([value, label]) => (
                  <label key={value} className="flex items-start gap-2 py-1 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                    <input
                      type="radio"
                      name="recipientsMode"
                      value={value}
                      checked={recipientsModeSel === value}
                      onChange={() => setRecipientsModeSel(value)}
                      className="mt-0.5"
                    />
                    <span>{label}</span>
                  </label>
                ))
              )}
            </fieldset>
          ) : extraRecipients.length > 0 && (
            <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Each letter also goes to this address
            </p>
          )}

          {extraRecipients.map((r, i) => {
            const set = (key: 'name' | 'title' | 'email', value: string) => {
              setExtraRecipients((prev) => prev.map((x, j) => (j === i ? { ...x, [key]: value } : x)));
              clearFieldError(`extra-${i}-${key}`);
            };
            const input = 'w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-surface dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-white';
            const label = 'block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1';
            return (
              <div key={i} className="mb-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-start">
                <div data-field={`extra-${i}-name`}>
                  <label htmlFor={`extra-${i}-name`} className={label}>Name on the letter</label>
                  <input id={`extra-${i}-name`} className={input} placeholder="Assembly Committee on Education" value={r.name} onChange={(e) => set('name', e.target.value)} />
                  <FieldError field={`extra-${i}-name`} />
                </div>
                <div data-field={`extra-${i}-email`}>
                  <label htmlFor={`extra-${i}-email`} className={label}>Email address</label>
                  <input id={`extra-${i}-email`} type="email" className={input} placeholder="committee@leg.state.nv.us" value={r.email} onChange={(e) => set('email', e.target.value)} />
                  <FieldError field={`extra-${i}-email`} />
                </div>
                <button
                  type="button"
                  onClick={() => setExtraRecipients((prev) => prev.filter((_, j) => j !== i))}
                  className="sm:mt-7 justify-self-start px-3 py-2 text-sm text-gray-500 dark:text-gray-400 hover:text-red-600 dark:hover:text-red-400"
                >
                  Remove
                </button>
              </div>
            );
          })}


          {extraRecipients.length < MAX_EXTRA_RECIPIENTS ? (
            extraRecipients.length === 0 ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setExtraRecipients((prev) => [...prev, { name: '', title: '', email: '' }])}
              >
                + Add a committee inbox or other email address
              </Button>
            ) : (
              <button
                type="button"
                onClick={() => setExtraRecipients((prev) => [...prev, { name: '', title: '', email: '' }])}
                className="text-sm font-medium text-purple-700 dark:text-purple-300 hover:underline"
              >
                + Add another
              </button>
            )
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">You can add up to {MAX_EXTRA_RECIPIENTS} addresses.</p>
          )}
        </div>
      )}

      {isTopic && renderStand(
        <>Where you stand <span className="text-gray-400 dark:text-gray-500 font-normal">(optional)</span></>,
        'A letter action asks officials to take this position. With no position, you choose one when you add a letter action.',
      )}

      {/* Related Bill (optional). An action uses the campaign's bill. */}
      {actionBillMode && parentBill && !differentBill && (
        <div data-field="parent-bill" className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            This action uses the campaign&apos;s bill: {parentBill}.
          </p>
          <button
            type="button"
            onClick={() => setDifferentBill(true)}
            className="text-sm font-medium text-purple-700 dark:text-purple-300 hover:underline"
          >
            Use a different bill
          </button>
        </div>
      )}
      {/* A new campaign answers this once. The bill search below uses it, so
          the level and the state are never asked a second time. */}
      {topicCreate && (
        <fieldset data-field="topicLevel">
          <legend className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Who does this campaign write to?</legend>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
            Letter actions in this campaign go to these officials.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {([
              ['federal', 'Congress'],
              ['state', 'A state legislature'],
            ] as const).map(([value, label]) => (
              <label
                key={value}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-sm cursor-pointer ${
                  topicLevel === value
                    ? 'border-purple-600 bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300'
                    : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-gray-400'
                }`}
              >
                <input type="radio" name="topicLevel" value={value} checked={topicLevel === value} onChange={() => chooseTopicLevel(value, value === 'state' ? topicState : '')} />
                {label}
              </label>
            ))}
          </div>
          {topicLevel === 'state' && (
            <div className="mt-3" data-field="topicState">
              <label htmlFor="topic-state" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Which state <span className="text-red-500">*</span>
              </label>
              <select
                id="topic-state"
                value={topicState}
                onChange={(e) => { chooseTopicLevel('state', e.target.value); clearFieldError('topicState'); }}
                className="w-full sm:w-64 rounded-xl border border-gray-300 dark:border-gray-600 bg-surface dark:bg-gray-800 px-3 py-2 text-sm text-gray-900 dark:text-white"
              >
                <option value="">Select a state</option>
                {US_STATES.map((st) => <option key={st.code} value={st.code}>{st.name}</option>)}
              </select>
              <FieldError field="topicState" />
            </div>
          )}
        </fieldset>
      )}

      {pickerOpen && (!signonInherits || actionBillMode) && (
      <div data-field="actionBill">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 mb-2">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            {actionBillMode ? 'Bill for this action' : 'Bill'}{' '}
            {(!actionBillMode || !parentBill) && <span className="text-gray-400 dark:text-gray-500 font-normal">(optional)</span>}
          </label>
          {actionBillMode && parentBill && (
            <button
              type="button"
              onClick={resetToCampaignBill}
              className="text-sm font-medium text-purple-700 dark:text-purple-300 hover:underline"
            >
              Use the campaign&apos;s bill
            </button>
          )}
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
          {isSignon ? 'Link a bill to show its status on your campaign page.' : 'Link a bill so each letter names it. Linking a bill also shows the bill\'s status on your campaign page.'}
        </p>

        {suggestion && (
          <div className="mb-3 flex items-start gap-2 p-3 rounded-lg bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800">
            <div className="flex-1">
              {suggestion.needsState ? (
                <p className="text-sm text-blue-800 dark:text-blue-300">
                  You mentioned a bill (<span className="font-semibold">{suggestion.detectedRaw}</span>). Choose <strong>State</strong> below and pick its state to link it.
                </p>
              ) : (
                <p className="text-sm text-blue-800 dark:text-blue-300">
                  We found a possible bill: <span className="font-semibold">{suggestion.ref}</span>{suggestion.title ? `, ${suggestion.title}` : ''}.
                </p>
              )}
              <div className="mt-2 flex gap-2">
                {!suggestion.needsState && (
                  <button
                    type="button"
                    onClick={useSuggestion}
                    className="text-xs font-medium px-2.5 py-1 bg-purple-600 hover:bg-purple-700 text-white rounded-md"
                  >
                    Use this
                  </button>
                )}
                <button
                  type="button"
                  onClick={dismissSuggestion}
                  className="text-xs px-2.5 py-1 border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        {!topicCreate && (
        <div className="flex gap-2 mb-3">
          {([['', 'None'], ['federal', 'Federal'], ['state', 'State']] as const).filter(([val]) => !(actionBillMode && parentBill && val === '')).map(([val, lbl]) => {
            const allowed = billLevelAllowed(val);
            return (
              <label
                key={val || 'none'}
                title={allowed ? undefined : (targetLevel === 'federal' ? 'This campaign writes to Congress, so it can only link a bill in Congress.' : 'This campaign writes to state legislators, so it can only link a state bill.')}
                className={`flex-1 text-center px-3 py-2 rounded-lg border-2 text-sm font-medium transition-colors ${
                  !allowed
                    ? 'border-gray-200 dark:border-gray-700 text-gray-400 dark:text-gray-600 cursor-not-allowed'
                    : billLevel === val
                      ? 'border-purple-600 bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 cursor-pointer'
                      : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-gray-400 cursor-pointer'
                }`}
              >
                <input
                  type="radio"
                  name="billLevel"
                  value={val}
                  checked={billLevel === val}
                  disabled={!allowed}
                  onChange={() => { setBillLevel(val); setBillQuery(''); resetBill(); }}
                  className="sr-only"
                />
                {lbl}
              </label>
            );
          })}
        </div>
        )}
        {targetLevel !== 'both' && !isTopic && !actionBillMode && (
          <p className="text-xs text-gray-500 dark:text-gray-400 -mt-2 mb-3">
            {targetLevel === 'federal'
              ? 'This campaign writes to Congress, so it can only link a bill in Congress.'
              : 'This campaign writes to state legislators, so it can only link a state bill.'}
          </p>
        )}

        {billLevel && (
          <>
            <div className="flex gap-2">
              {billLevel === 'state' && !topicCreate && (
                <select
                  value={billState}
                  onChange={(e) => { setBillState(e.target.value); setBillCandidates(null); resetBill(); }}
                  className="shrink-0 px-3 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 bg-surface dark:bg-gray-700 text-gray-900 dark:text-white"
                >
                  <option value="">State…</option>
                  {US_STATES.map((s) => (
                    <option key={s.code} value={s.code}>{s.code}</option>
                  ))}
                </select>
              )}
              {billLevel === 'state' && !(billState && isUnicameral(billState)) && (
                <select
                  value={billChamber}
                  onChange={(e) => { setBillChamber(e.target.value as '' | 'lower' | 'upper'); setBillCandidates(null); }}
                  aria-label="Chamber"
                  className="shrink-0 px-3 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 bg-surface dark:bg-gray-700 text-gray-900 dark:text-white"
                >
                  <option value="">Either chamber</option>
                  <option value="lower">{lowerChamberLabel(billState)}</option>
                  <option value="upper">Senate</option>
                </select>
              )}
              <input
                type="text"
                value={billQuery}
                onChange={(e) => { setBillQuery(e.target.value); setBillCandidates(null); resetBill(); }}
                onBlur={billLevel === 'federal' ? resolveBill : undefined}
                onKeyDown={(e) => { if (e.key === 'Enter' && billLevel === 'state') { e.preventDefault(); void searchStateBills(); } }}
                placeholder={billLevel === 'federal' ? 'e.g., H.R. 22 or a congress.gov link' : 'A number like 123, or a few words'}
                className="min-w-0 flex-1 px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
              />
              <Button type="button" variant="secondary" className="shrink-0" onClick={billLevel === 'state' ? searchStateBills : resolveBill} isLoading={billStatus === 'resolving'}>
                {billLevel === 'state' ? 'Search' : 'Look up'}
              </Button>
            </div>

            {billLevel === 'state' && !resolvedBill && billCandidates && billCandidates.length > 0 && (
              <div className="mt-2" data-testid="bill-candidates">
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-1.5">Pick the bill you mean.</p>
                <ul className="rounded-xl border border-rule dark:border-gray-700 divide-y divide-gray-100 dark:divide-gray-700 bg-surface dark:bg-gray-800">
                  {billCandidates.map((c) => (
                    <li key={c.ref}>
                      <button
                        type="button"
                        onClick={() => { setBillQuery(c.ref); void resolveBill(c.ref); }}
                        className="w-full text-left px-3 py-2.5 text-sm hover:bg-purple-50 dark:hover:bg-purple-900/20"
                      >
                        <span className="font-semibold text-gray-900 dark:text-white">{c.ref}</span>
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {c.chamber && !(billState && isUnicameral(billState)) ? ` · ${c.chamber === 'upper' ? 'Senate' : lowerChamberLabel(billState)}` : ''}
                        </span>
                        <span className="block text-gray-700 dark:text-gray-300">{c.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {resolvedBill && (
              <div className="mt-2 flex items-start gap-2 p-3 rounded-lg bg-green-50 dark:bg-green-900/30 border border-green-200 dark:border-green-800">
                <span className="text-green-600 dark:text-green-400">✓</span>
                <p className="text-sm text-green-800 dark:text-green-300">
                  <span className="font-semibold">{resolvedBill.ref}</span>: {resolvedBill.title}
                </p>
              </div>
            )}
            {billStatus === 'notfound' && (
              <p className="mt-2 text-sm text-amber-600 dark:text-amber-400">
                {billLevel === 'state'
                  ? 'No bills match in this state\'s current session. Try a different number, fewer words, or the other chamber.'
                  : 'Couldn\'t find that bill. Check the number and try again.'}
              </p>
            )}
            {billStatus === 'error' && (
              <p className="mt-2 text-sm text-red-600 dark:text-red-400">
                {billLevel === 'state' && !billState ? (topicCreate ? 'Pick the state above first.' : 'Pick a state first.') : 'We could not look up the bill just now. Try again in a minute. You can also launch without a bill and add it later.'}
              </p>
            )}
            {billLevel === 'state' && !topicCreate && (
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                State bills apply to a single state. {actionBillMode ? `This action writes to ${billState || 'that state'} legislators.` : `This campaign will be limited to ${billState || 'that state'}.`}
              </p>
            )}
            {billLevel === 'federal' && actionBillMode && (
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">This action writes to Congress.</p>
            )}
          </>
        )}
        <FieldError field="actionBill" />
      </div>

      )}
      {showOwnStand && renderStand(
        isSignon ? 'Does the letter support or oppose this bill?' : 'Where you stand on this bill',
        isSignon
          ? 'Used on your reports to show whether the bill ended the way the letter asked.'
          : 'The letters for this action ask officials to take this position. With no position, the guide asks each supporter where they stand.',
      )}

      {isTopic && languageField}

      {/* Direction — advocacy campaigns are one-way by design. Stages don't
          ask: a cosponsor push or a thank-you can't "oppose" its own
          initiative — the position carries over from the parent campaign. */}
      {((needsOwnDirection && !showOwnStand) || (!parentCampaignId && !isTopic && !isSignon)) && (
      <div data-field="direction">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          What position is this campaign taking? <span className="text-red-500">*</span>
        </label>
        <div className="grid grid-cols-2 gap-3">
          {(['support', 'oppose'] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => { setDirection(d); clearFieldError('direction'); }}
              className={`px-4 py-3 rounded-xl border-2 text-left transition-colors ${
                direction === d
                  ? d === 'support'
                    ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-900/20'
                    : 'border-rose-500 bg-rose-50 dark:bg-rose-900/20'
                  : 'border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500'
              }`}
            >
              <span className="block text-base font-semibold text-gray-900 dark:text-white capitalize">{d}</span>
              <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Ask supporters to {d === 'support' ? 'support' : 'oppose'} it
              </span>
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
          Your campaign takes one position. Every letter asks officials to {direction || 'support or oppose'} the bill.
        </p>
        <FieldError field="direction" />
      </div>
      )}

      {campaignType === 'advocacy' && (
      <>
      {campaignType === 'advocacy' && <SectionHeading n={3} title={sectionTitles[2]} />}

      {/* Message Template (optional) */}
      <div>
        <div className="mb-6">
          <label htmlFor="campaign-ask" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Your request <span className="text-gray-400 dark:text-gray-500 font-normal">(optional)</span>
          </label>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
            One sentence that says what you want the official to do. If you leave this empty, we write one from the action or bill you chose.
          </p>
          <input
            id="campaign-ask"
            type="text"
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            maxLength={MAX_ASK_LENGTH}
            placeholder="e.g., Add your name as an original cosponsor before the Friday deadline."
            className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
          />
          {ask.trim() && (
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
              {ask.trim().length} of {MAX_ASK_LENGTH} characters. A deadline or condition is kept exactly as you write it.
            </p>
          )}
        </div>

        {campaignType === 'advocacy' && (
          <div className="mb-6">
            <label htmlFor="campaign-opening-question" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              First question supporters are asked <span className="text-gray-400 dark:text-gray-500 font-normal">(optional)</span>
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
              Leave blank and we ask how the bill or topic affects them.
            </p>
            <input
              id="campaign-opening-question"
              type="text"
              value={openingQ}
              onChange={(e) => setOpeningQ(e.target.value.replace(/[\r\n]+/g, ' '))}
              maxLength={OPENING_QUESTION_MAX}
              placeholder={openingQuestionPlaceholder}
              className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
            />
            <FieldError field="opening_question" />
          </div>
        )}

        <label htmlFor="campaign-talking-points" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
          {parentCampaignId ? 'Talking points for this action' : 'Talking points'}{' '}
          <span className="text-gray-400 dark:text-gray-500 font-normal">(optional)</span>
        </label>
        {parentCampaignId && (
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
            Each action can have its own talking points. On a committee action, cite the hearing date. On a floor action,
            cite the committee vote. Leave blank to reuse the main campaign&apos;s points.
          </p>
        )}
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
          The points you want every letter to make, up to {MAX_REQUIRED_POINTS}. Put each point in its own box.
        </p>
        <TalkingPointBoxes boxes={pointBoxes} onChange={setPointBoxes} max={MAX_REQUIRED_POINTS} />
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
          Each supporter writes their own letter. Your points are added to the reasons they give.
        </p>
        {messageTemplate.trim() && (
          <div className="mt-3">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">How letters use your points</label>
            <div className="space-y-2">
              {([
                ['all', 'Include every point', 'Every letter carries every point exactly as you wrote it, next to the supporter\u2019s own reasons. A point is never left out.'],
                ['fit', 'Include only the points that match what the supporter wrote', 'A letter uses the points that fit what the supporter said, exactly as you wrote them, and leaves out the rest, so some letters will not include every point. The page tells supporters this.'],
              ] as const).map(([value, label, help]) => (
                <label key={value} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer ${talkingPointsCoverage === value ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/20' : 'border-rule dark:border-gray-700'}`}>
                  <input type="radio" name="talkingPointsCoverage" value={value} checked={talkingPointsCoverage === value} onChange={() => setTalkingPointsCoverage(value)} className="mt-1 h-4 w-4 text-purple-600 focus:ring-purple-500" />
                  <span>
                    <span className="block text-sm font-medium text-gray-800 dark:text-gray-200">{label}</span>
                    <span className="block text-xs text-gray-500 dark:text-gray-400">{help}</span>
                  </span>
                </label>
              ))}
            </div>
            {talkingPointsCoverage === 'all' && talkingPointCount > MAX_REQUIRED_POINTS && (
              <p className="text-xs text-amber-700 dark:text-amber-300 mt-2">
                You have {talkingPointCount} points. A letter reads well with {MAX_REQUIRED_POINTS} or fewer. Remove some, or choose &quot;Include only the points that match what the supporter wrote&quot;.
              </p>
            )}
          </div>
        )}
        {messageTemplate.trim() && (
          <div className="mt-4">
            <label className="flex items-start gap-3 p-3 rounded-xl border border-rule dark:border-gray-700 cursor-pointer">
              <input type="checkbox" checked={socialToolkit} onChange={(e) => setSocialToolkit(e.target.checked)} className="mt-1 h-4 w-4 rounded text-purple-600 focus:ring-purple-500" />
              <span>
                <span className="block text-sm font-medium text-gray-800 dark:text-gray-200">Help supporters post about this</span>
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  After a supporter sends their letter, they can get a short post or a video script in their own words, based on your points. They post it from their own account.
                </span>
              </span>
            </label>
            {socialToolkit && (
              <div className="mt-2">
                <label htmlFor="social-tag" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Hashtag or handle (optional)</label>
                <input
                  id="social-tag"
                  type="text"
                  value={socialTag}
                  onChange={(e) => setSocialTag(e.target.value)}
                  maxLength={60}
                  placeholder="#ChildCareNow"
                  className="w-full px-3 py-2 border border-rule dark:border-gray-700 rounded-lg bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-gray-100"
                />
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">One hashtag or handle, added to the end of each post.</p>
              </div>
            )}
          </div>
        )}

        <div className="mt-6">
          <LetterAnatomyPanel
            campaign={{
              headline,
              ask,
              stage_goal: stageGoal || null,
              bill_ref: sampleBillRef,
              bill_level: ownLevel ?? (billLevel || null),
              bill_state: ownBillState ?? (stageState || (targetLevel === 'local' ? localState : billState) || resolvedBill?.state || null),
              target_level: actionTarget === 'both' ? 'federal' : actionTarget,
              direction: direction || null,
              committee_name: stageGoal === 'committee' ? committees.find((c) => c.id === targetCommittee)?.name ?? null : null,
              talking_points: parseTalkingPoints(messageTemplate),
              coverage: talkingPointsCoverage,
            }}
          />
        </div>

        {edit && (
          <div className="mt-6">
            <label htmlFor="campaign-redirect" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              After a supporter finishes, send them to a page on your website <span className="text-gray-400 dark:text-gray-500 font-normal">(optional)</span>
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
              It must be a page on your organization&rsquo;s own website.
            </p>
            <input
              id="campaign-redirect"
              type="url"
              value={redirectUrl}
              onChange={(e) => setRedirectUrl(e.target.value)}
              maxLength={500}
              placeholder="https://yourorg.org/thank-you"
              className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
            />
          </div>
        )}
      </div>

      {/* User campaigns are always link-only */}
      <div className="p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-700 rounded-xl">
        <p className="text-sm text-blue-800 dark:text-blue-300">
          People reach your campaign <strong>only through its link</strong>. It is not listed on My Democracy.
          It shows your logo and color from{' '}
          <Link href="/dashboard/settings" className="underline hover:text-blue-900 dark:hover:text-blue-200">Settings</Link>.
          You can also put it on your own website from the campaign page.
        </p>
      </div>

        </>
      )}
      </>
      )}

      {isSignon && <SectionHeading n={2} title={sectionTitles[1]} />}

      {/* The letter itself. Everything else about a sign-on is the campaign's. */}
      {isSignon && (
        <div data-field="letterBody">
          <label htmlFor="campaign-letter" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            The letter <span className="text-red-500">*</span>
          </label>
          <textarea
            id="campaign-letter"
            value={letterBody}
            onChange={(e) => { setLetterBody(e.target.value); clearFieldError('letterBody'); }}
            rows={12}
            maxLength={LETTER_BODY_MAX}
            placeholder="Dear Chair Smith,"
            className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
          />
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            Supporters sign this letter as written. You send it to each office with its signers attached.
          </p>
          <FieldError field="letterBody" />
        </div>
      )}

      {campaignType === 'storytelling' && <SectionHeading n={2} title={sectionTitles[1]} />}

      {/* Storytelling fields */}
      {campaignType === 'storytelling' && (
        <>
          <div className="p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-700 rounded-xl">
            <p className="text-sm text-blue-800 dark:text-blue-300">
              Storytelling campaigns are <strong>shared by link only</strong>. They never appear in the public directory.
              Supporters answer a few guided questions to shape their story, then it&apos;s saved straight to your campaign dashboard, where you can read every story and download them all as a spreadsheet.
            </p>
          </div>

          {/* Story prompt */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Your question <span className="text-gray-400 dark:text-gray-500 font-normal">(optional)</span>
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
              The first question each storyteller is asked. Keep it to one direct question.
            </p>
            <textarea
              value={storyPrompt}
              onChange={(e) => setStoryPrompt(e.target.value)}
              placeholder="e.g., Tell us about a time you struggled to find or pay for child care. What happened?"
              rows={3}
              maxLength={2000}
              className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 resize-none bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
            />
          </div>

          {/* "Questions after the story" was here. Dropped 2026-12-08 (Jared):
              no campaign had set any, and the answers were never shown to the
              organization. The columns stay in the database, unused. */}

          {/* Usage statement */}
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              How you will use these stories <span className="text-gray-400 dark:text-gray-500 font-normal">(optional)</span>
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
              Shown to storytellers before they begin and again before they share. Say who will read the stories and where they might appear. Add an email address for questions.
            </p>
            <textarea
              value={usageStatement}
              onChange={(e) => setUsageStatement(e.target.value)}
              placeholder="e.g., Our policy team reads every story. With your permission we may quote it in testimony to the Legislature or in a report. Questions: stories@example.org"
              rows={3}
              maxLength={3000}
              className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 resize-none bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
            />
          </div>

          {/* Intended uses (checkboxes) */}
          <div data-field="usageTags">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              How would you like to use these stories? <span className="text-red-500">*</span>
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">
              Pick what you want to use stories for. Storytellers see the same list when they submit, with every box already checked, and they uncheck anything they are not comfortable with.
            </p>
            <div className="space-y-2">
              {STORY_USAGE_OPTIONS.map((opt) => {
                const on = usageTags.includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                      on ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/20' : 'border-gray-200 dark:border-gray-600 hover:border-gray-400'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => { setUsageTags((prev) => on ? prev.filter((t) => t !== opt.value) : [...prev, opt.value]); clearFieldError('usageTags'); }}
                      className="mt-1 h-4 w-4 rounded text-purple-600 focus:ring-purple-500"
                    />
                    <span>
                      <span className="block text-sm font-medium text-gray-800 dark:text-gray-200">{opt.label}</span>
                      <span className="block text-xs text-gray-500 dark:text-gray-400">{opt.description}</span>
                    </span>
                  </label>
                );
              })}
            </div>
            <FieldError field="usageTags" />
          </div>

          {/* Attribution is always the storyteller's choice (named / first name only /
              anonymous), made on their end. The creator does not restrict it. We enforce
              whatever the storyteller picks before the story reaches the creator. */}
          <div className="p-3 bg-gray-50 dark:bg-gray-700/50 rounded-xl">
            <p className="text-xs text-gray-600 dark:text-gray-300">
              <strong>Each storyteller chooses how they are named:</strong> full name, first name only, or no name.
            </p>
          </div>

          {/* Change/revoke is standardized platform-wide — nothing to configure. */}
          <div className="p-3 bg-gray-50 dark:bg-gray-700/50 rounded-xl">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              A storyteller can change or withdraw their story at any time. A changed story is marked &quot;edited&quot; on your campaign page. A withdrawn story is hidden from you and left out of the download.
            </p>
          </div>

        </>
      )}

      {isTopic && !edit && (
        <fieldset data-field="firstAction">
          <legend className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">What will people do first?</legend>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">
            This is the campaign&apos;s first action. You set it up on the next screen, and you can add more later.
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            {([
              ['letter', 'Write to their officials'],
              ['story', 'Share their story'],
              ['signon', 'Sign a letter'],
              ['later', 'Decide later'],
            ] as const).map(([value, label]) => (
              <label
                key={value}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-lg border text-sm cursor-pointer ${
                  firstAction === value
                    ? 'border-purple-600 bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300'
                    : 'border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:border-gray-400'
                }`}
              >
                <input type="radio" name="firstAction" value={value} checked={firstAction === value} onChange={() => setFirstAction(value)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <Button type="submit" isLoading={isSubmitting} className="w-full" size="lg">
        {edit ? 'Save Changes' : isTopic ? (firstAction === 'later' ? 'Create campaign' : 'Create campaign and set up its first action') : parentCampaignId ? (campaignType === 'storytelling' ? 'Add This Action' : 'Add This Action') : 'Launch Campaign'}
      </Button>
      {!edit && (
        <p className="text-xs text-gray-500 dark:text-gray-400 text-center">
          {isTopic
            ? 'Next you add the actions people can take.'
            : parentCampaignId ? 'Your action goes live as soon as you add it.' : 'Your campaign goes live as soon as you launch it.'}
        </p>
      )}
    </form>
  );
}
