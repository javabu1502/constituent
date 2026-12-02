'use client';

import { useEffect, useMemo, useRef } from 'react';
import type { ContactState, ContactAction } from './ContactFlow';
import type { Official } from '@/lib/types';
import { Button } from '@/components/ui/Button';
import { getJurisdiction, matchLabelForLevel, chooseRecipientLevels, type GovLevel } from '@/lib/issue-jurisdiction';
import { useChatContext } from '@/components/chat/ChatProvider';

type MatchLabel = 'best' | 'also' | 'low';

function MatchBadge({ label }: { label: MatchLabel }) {
  if (label === 'best') {
    return (
      <span className="px-2 py-0.5 text-[10px] font-semibold rounded-full bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300 shrink-0">
        ✓ Best match
      </span>
    );
  }
  if (label === 'also') {
    return (
      <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 shrink-0">
        Also relevant
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400 shrink-0">
      Less direct role
    </span>
  );
}

interface RepStepProps {
  state: ContactState;
  dispatch: React.Dispatch<ContactAction>;
  onBack: () => void;
}

function getPartyColors(party: string): { bg: string; text: string; border: string } {
  const p = party.toLowerCase();
  if (p.includes('democrat')) {
    return { bg: 'bg-blue-100', text: 'text-blue-700', border: 'border-blue-200' };
  }
  if (p.includes('republican')) {
    return { bg: 'bg-red-100', text: 'text-red-700', border: 'border-red-200' };
  }
  return { bg: 'bg-gray-100', text: 'text-gray-700', border: 'border-gray-200' };
}

function getInitials(name: string): string {
  return name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function RepCard({
  rep,
  isSelected,
  onToggle,
  matchLabel,
}: {
  rep: Official;
  isSelected: boolean;
  onToggle: () => void;
  matchLabel?: MatchLabel;
}) {
  const partyColors = getPartyColors(rep.party);

  return (
    <button
      onClick={onToggle}
      className={`w-full p-4 rounded-xl border-2 transition-all text-left ${
        isSelected
          ? 'border-purple-600 bg-purple-50 dark:bg-purple-900/30'
          : 'border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500 hover:bg-gray-50 dark:hover:bg-gray-700'
      }`}
    >
      <div className="flex items-center gap-4">
        {/* Checkbox */}
        <div
          className={`w-6 h-6 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${
            isSelected
              ? 'border-purple-600 bg-purple-600'
              : 'border-gray-300 dark:border-gray-500 bg-surface dark:bg-gray-700'
          }`}
        >
          {isSelected && (
            <svg
              aria-hidden="true"
              className="w-4 h-4 text-white"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path
                fillRule="evenodd"
                d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                clipRule="evenodd"
              />
            </svg>
          )}
        </div>

        {/* Photo or initials */}
        <div className="flex-shrink-0">
          {rep.photoUrl ? (
            <img
              src={rep.photoUrl}
              alt={rep.name}
              className="w-10 h-10 sm:w-14 sm:h-14 rounded-full object-cover border-2 border-gray-200 dark:border-gray-600"
              onError={(e) => {
                const target = e.currentTarget;
                target.style.display = 'none';
                target.nextElementSibling?.classList.remove('hidden');
              }}
            />
          ) : null}
          <div
            role="img"
            aria-label={rep.name}
            className={`w-10 h-10 sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-sm sm:text-base font-bold ${partyColors.bg} ${partyColors.text} ${rep.photoUrl ? 'hidden' : ''}`}
          >
            {getInitials(rep.name)}
          </div>
        </div>

        {/* Info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <h4 className="font-semibold text-gray-900 dark:text-white truncate">{rep.name}</h4>
            <span
              aria-label={rep.party}
              className={`px-2 py-0.5 text-xs font-medium rounded-full ${partyColors.bg} ${partyColors.text}`}
            >
              {rep.party.charAt(0)}
            </span>
            {matchLabel && <MatchBadge label={matchLabel} />}
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-400 truncate">
            {rep.title}
          </p>
        </div>
      </div>
    </button>
  );
}

export function RepStep({ state, dispatch, onBack }: RepStepProps) {
  const { officials, selectedReps, issue } = state;

  // Guided path: the Assistant's interview figures out who to contact, the
  // issue, the ask, and their story. When it finishes while this step is up,
  // apply everything — select the recommended officials and skip ahead to
  // review the details — instead of making them do the manual steps.
  const { setIsOpen, setMode, interviewResult, clearInterviewResult } = useChatContext();
  const appliedInterviewRef = useRef(false);

  useEffect(() => {
    if (!interviewResult || appliedInterviewRef.current) return;
    appliedInterviewRef.current = true;
    const r = interviewResult;
    if (r.issue) dispatch({ type: 'SET_ISSUE', payload: { issue: r.issue, category: r.issueCategory || '' } });
    if (r.ask) dispatch({ type: 'SET_ASK', payload: r.ask });
    if (r.personalWhy) dispatch({ type: 'SET_PERSONAL_WHY', payload: r.personalWhy });
    if (r.suggestedTone) dispatch({ type: 'SET_TONE', payload: r.suggestedTone });
    // From the ask, not from a question put to the person: the interview no
    // longer decides the level (Jared, 2026-12-02).
    const levels: GovLevel[] = chooseRecipientLevels({
      issue: r.issue,
      issueCategory: r.issueCategory,
      ask: r.ask,
      personalWhy: r.personalWhy,
    });
    const recommended = officials.filter((o) => levels.includes(o.level as GovLevel));
    if (recommended.length > 0) {
      dispatch({ type: 'SELECT_REPS', payload: recommended });
    }
    clearInterviewResult();
    setIsOpen(false);
    if (recommended.length > 0) {
      dispatch({ type: 'GO_TO_STEP', payload: 'message' });
    }
  }, [interviewResult, officials, dispatch, clearInterviewResult, setIsOpen]);

  const startGuided = () => {
    setMode('interview');
    setIsOpen(true);
  };

  // Group by level first, then by chamber
  const federalOfficials = officials.filter((r) => r.level === 'federal');
  const stateOfficials = officials.filter((r) => r.level === 'state');
  const localOfficials = officials.filter((r) => r.level === 'local');

  // Federal breakdown
  const senators = federalOfficials.filter((r) => r.chamber === 'senate');
  const houseReps = federalOfficials.filter((r) => r.chamber === 'house');

  // State breakdown
  const stateSenators = stateOfficials.filter((r) => r.chamber === 'upper');
  const stateReps = stateOfficials.filter((r) => r.chamber === 'lower');

  // Issue-aware guidance: when the issue is already known (news/campaign
  // deep links prefill it), badge the officials who can actually act on it.
  // Users who need help choosing use the guided Assistant path instead.
  const guidance = useMemo(() => (issue ? getJurisdiction(issue) : null), [issue]);
  const labelFor = (level: GovLevel): MatchLabel | undefined =>
    guidance ? matchLabelForLevel(guidance, level) : undefined;

  const isSelected = (rep: Official) => selectedReps.some(r => r.id === rep.id);
  const allSelected = officials.length > 0 && selectedReps.length === officials.length;

  const handleToggle = (rep: Official) => {
    dispatch({ type: 'TOGGLE_REP', payload: rep });
  };

  const handleSelectAll = () => {
    if (allSelected) {
      dispatch({ type: 'SELECT_REPS', payload: [] });
    } else {
      dispatch({ type: 'SELECT_ALL_REPS' });
    }
  };

  // Select every official at the issue's primary level(s) — or, when no level
  // scores 2, everyone at a level that scores 1.
  const handleSelectRecommended = () => {
    if (!guidance) return;
    const hasBest = (['federal', 'state', 'local'] as GovLevel[]).some((l) => guidance.weights[l] === 2);
    const minWeight = hasBest ? 2 : 1;
    const recommended = officials.filter((r) => guidance.weights[r.level as GovLevel] >= minWeight);
    if (recommended.length > 0) {
      dispatch({ type: 'SELECT_REPS', payload: recommended });
    }
  };

  const handleContinue = () => {
    if (selectedReps.length === 0) {
      dispatch({ type: 'SET_ERROR', payload: 'Please select at least one official' });
      return;
    }
    dispatch({ type: 'GO_TO_STEP', payload: 'message' });
  };

  return (
    <div className="p-6 sm:p-8">
      <div className="text-center mb-6">
        <h3 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
          Who should hear from you?
        </h3>
        <p className="text-gray-500 dark:text-gray-400 mt-2 text-sm">
          Select the people you want to write to. Each will get their own message.
        </p>
      </div>

      {/* Two paths: guided with the Assistant, or manual below */}
      <div className="on-ink mb-5 p-4 bg-purple-600 text-white">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">Not sure who to pick?</p>
            <p className="text-xs text-purple-100 mt-0.5">
              The assistant asks a few questions, then fills in the officials, issue, and draft for you to review.
            </p>
          </div>
          <button
            onClick={startGuided}
            className="px-4 py-2 bg-white text-purple-700 hover:bg-purple-50 text-sm font-semibold rounded-lg transition-colors shrink-0"
          >
            Start guided
          </button>
        </div>
        <p className="text-[11px] text-purple-200 mt-2">Prefer to do it yourself? Just continue below.</p>
      </div>

      {/* Deep-linked issue (from news or a campaign): offer the best-match shortcut */}
      {guidance && issue && (
        <div className="mb-5 p-3 bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 rounded-xl flex items-center justify-between gap-3 flex-wrap">
          <p className="text-sm text-purple-900 dark:text-purple-200">
            Writing about <span className="font-semibold">{issue}</span> — we&rsquo;ve flagged the officials who can act on it.
          </p>
          <button
            onClick={handleSelectRecommended}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold rounded-lg transition-colors shrink-0"
          >
            ✓ Select the best matches
          </button>
        </div>
      )}

      {/* Targeted-outreach hint + Select All (de-emphasized escape hatch) */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
        <p className="text-xs text-gray-500 dark:text-gray-400">
          A targeted message to the right office often lands hardest, but big moments call for everyone.
        </p>
        <button
          onClick={handleSelectAll}
          className="text-sm font-medium text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 transition-colors shrink-0"
        >
          {allSelected ? 'Deselect All' : 'Select All'}
        </button>
      </div>

      <div className="space-y-6">
        {/* Federal Representatives Section */}
        {federalOfficials.length > 0 && (
          <div>
            <div className="flex items-center gap-2 mb-4">
              <div className="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-900 flex items-center justify-center">
                <svg className="w-4 h-4 text-blue-700 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 21v-4m0 0V5a2 2 0 012-2h6.5l1 1H21l-3 6 3 6h-8.5l-1-1H5a2 2 0 00-2 2zm9-13.5V9" />
                </svg>
              </div>
              <h4 className="text-base font-semibold text-gray-900 dark:text-white">
                U.S. Congress ({federalOfficials.length})
              </h4>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 ml-10 mb-3">
              {guidance?.why.federal ??
                'These are your members of Congress. They make decisions on national issues like healthcare, immigration, taxes, and the federal budget.'}
            </p>

            <div className="space-y-4 pl-2 border-l-2 border-blue-200 dark:border-blue-700">
              {/* U.S. Senators */}
              {senators.length > 0 && (
                <div className="pl-4">
                  <p className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">
                    U.S. Senators
                  </p>
                  <div className="space-y-2">
                    {senators.map((rep) => (
                      <RepCard
                        key={rep.id}
                        rep={rep}
                        isSelected={isSelected(rep)}
                        onToggle={() => handleToggle(rep)}
                        matchLabel={labelFor('federal')}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* U.S. House Representative */}
              {houseReps.length > 0 && (
                <div className="pl-4">
                  <p className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">
                    U.S. Representative
                  </p>
                  <div className="space-y-2">
                    {houseReps.map((rep) => (
                      <RepCard
                        key={rep.id}
                        rep={rep}
                        isSelected={isSelected(rep)}
                        onToggle={() => handleToggle(rep)}
                        matchLabel={labelFor('federal')}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* State Legislators Section */}
        {stateOfficials.length > 0 && (
          <div>
            <div className="flex items-center gap-2 mb-4">
              <div className="w-8 h-8 rounded-full bg-purple-100 dark:bg-purple-900 flex items-center justify-center">
                <svg className="w-4 h-4 text-purple-700 dark:text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                </svg>
              </div>
              <h4 className="text-base font-semibold text-gray-900 dark:text-white">
                State Legislature ({stateOfficials.length})
              </h4>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 ml-10 mb-3">
              {guidance?.why.state ??
                'Your state-level lawmakers. They handle things like school funding, roads, state taxes, and policing.'}
            </p>

            <div className="space-y-4 pl-2 border-l-2 border-purple-200 dark:border-purple-700">
              {/* State Senator */}
              {stateSenators.length > 0 && (
                <div className="pl-4">
                  <p className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">
                    State Senator
                  </p>
                  <div className="space-y-2">
                    {stateSenators.map((rep) => (
                      <RepCard
                        key={rep.id}
                        rep={rep}
                        isSelected={isSelected(rep)}
                        onToggle={() => handleToggle(rep)}
                        matchLabel={labelFor('state')}
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* State Representative */}
              {stateReps.length > 0 && (
                <div className="pl-4">
                  <p className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">
                    State Representative
                  </p>
                  <div className="space-y-2">
                    {stateReps.map((rep) => (
                      <RepCard
                        key={rep.id}
                        rep={rep}
                        isSelected={isSelected(rep)}
                        onToggle={() => handleToggle(rep)}
                        matchLabel={labelFor('state')}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Local Officials Section */}
        {localOfficials.length > 0 && (
          <div>
            <div className="flex items-center gap-2 mb-4">
              <div className="w-8 h-8 rounded-full bg-green-100 dark:bg-green-900 flex items-center justify-center">
                <svg className="w-4 h-4 text-green-700 dark:text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </div>
              <h4 className="text-base font-semibold text-gray-900 dark:text-white">
                Local Officials ({localOfficials.length})
              </h4>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 ml-10 mb-3">
              {guidance?.why.local ??
                'Your city and county leaders. They handle local issues like parks, trash pickup, zoning, public safety, and community services.'}
            </p>

            <div className="space-y-2 pl-2 border-l-2 border-green-200 dark:border-green-700">
              <div className="pl-4">
                <div className="space-y-2">
                  {localOfficials.map((rep) => (
                    <RepCard
                      key={rep.id}
                      rep={rep}
                      isSelected={isSelected(rep)}
                      onToggle={() => handleToggle(rep)}
                      matchLabel={labelFor('local')}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {state.error && (
        <div className="mt-4 p-4 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-xl">
          <p className="text-sm text-red-700 dark:text-red-300">{state.error}</p>
        </div>
      )}

      <div className="flex gap-3 mt-8">
        <Button variant="secondary" onClick={onBack} className="flex-1">
          Back
        </Button>
        <Button
          onClick={handleContinue}
          disabled={selectedReps.length === 0}
          className="flex-1"
        >
          {selectedReps.length === 0
            ? 'Select Officials'
            : `Continue with ${selectedReps.length} official${selectedReps.length > 1 ? 's' : ''}`}
        </Button>
      </div>
    </div>
  );
}
