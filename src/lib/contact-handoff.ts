import type { InterviewResult } from '@/lib/interview-handoff';
import type { ContactAction } from '@/components/contact/ContactFlow';

export type Turn = { role: 'user' | 'assistant'; content: string };

/**
 * Everything the flow does when the interview hands off: fill the story
 * fields, keep the conversation for drafting, and go straight to the next
 * step. There is no confirmation card in between.
 */
export function interviewHandoffActions(
  r: InterviewResult,
  transcript: Turn[],
  displayText: (assistantContent: string) => string,
): ContactAction[] {
  const actions: ContactAction[] = [
    { type: 'SET_ISSUE', payload: { issue: r.issue, category: r.issueCategory || '', issueEnglish: r.issueEnglish || '' } },
    { type: 'SET_ASK', payload: r.ask },
    { type: 'SET_PERSONAL_WHY', payload: r.personalWhy || '' },
  ];
  // A suggestion only: it never replaces a tone the person picked.
  if (r.suggestedTone) actions.push({ type: 'SUGGEST_TONE', payload: r.suggestedTone });
  // Sent after the three fields above, because editing any of them by hand clears it.
  actions.push({
    type: 'SET_INTERVIEW',
    payload: transcript
      .map((m) => ({ role: m.role, content: m.role === 'assistant' ? displayText(m.content) : m.content.trim() }))
      .filter((m) => m.content),
  });
  actions.push({ type: 'GO_TO_STEP', payload: 'address' });
  return actions;
}

/** Which way into the story step: the chat when one happened, else the form when it was filled in. */
export function initialComposeMode(s: { issue: string; ask: string; interviewTranscript: Turn[] | null }): 'interview' | 'write' {
  if (s.interviewTranscript && s.interviewTranscript.length > 1) return 'interview';
  return s.issue || s.ask ? 'write' : 'interview';
}
