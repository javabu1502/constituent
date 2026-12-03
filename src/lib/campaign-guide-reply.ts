/**
 * Checks a model reply from the campaign guide before the person sees it.
 * The hand-off sentence is allowed only when the transcript supports it
 * (enough words, or a decline). A model that closes early is asked once
 * more, and then answered with a question tied to the policy by name.
 */
import {
  CAMPAIGN_GUIDE_HANDOFF,
  campaignGuideFallbackQuestion,
  campaignGuideMayHandOff,
  type GuideProgress,
} from './campaign-interview-prompt';

export const NO_HANDOFF_YET =
  'Your last reply was the hand-off sentence, which is not allowed yet: they have not written enough. Reply with exactly one question instead, tied to what they just said, with no hand-off sentence.';

export async function guardedGuideReply(opts: {
  progress: GuideProgress;
  subject: string;
  language: 'en' | 'es';
  /** Asks the model; the argument is an extra instruction for a retry. */
  call: (extra?: string) => Promise<string>;
}): Promise<string> {
  const { progress, subject, language, call } = opts;
  const allowed = campaignGuideMayHandOff(progress);
  let text = (await call()).trim();
  if (allowed || !CAMPAIGN_GUIDE_HANDOFF.test(text)) return text;
  text = (await call(NO_HANDOFF_YET)).trim();
  if (!CAMPAIGN_GUIDE_HANDOFF.test(text)) return text;
  return campaignGuideFallbackQuestion(subject, language);
}
