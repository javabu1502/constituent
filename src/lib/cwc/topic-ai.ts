import { LOC_TOPICS, LOC_TOPIC_SET, type LocTopic } from './constants';

/**
 * The model step for the LoC topic, for DRAFT or ROUTING time only. Delivery
 * (track-send, the queue, the drain, the web-form worker) never calls it: the
 * answer travels with the request as `loc_topic` and is validated again in
 * `classifyLocTopic`, which uses it only when no rule matched.
 *
 * `complete` is injected so the caller supplies the cheapest model the app
 * uses and tests supply a stub. One call, one answer, constrained to the 32
 * exact values; anything else is discarded and the default applies.
 */
export function topicPrompt(text: string): string {
  return `Choose the one Library of Congress policy area that best describes what this letter to Congress asks for. Answer with exactly one of these values and nothing else:\n${LOC_TOPICS.join('\n')}\n\nLetter topic and ask:\n${text.slice(0, 1500)}`;
}

export async function chooseTopicWithModel(
  text: string,
  complete: (prompt: string) => Promise<string>,
): Promise<LocTopic | null> {
  try {
    const answer = (await complete(topicPrompt(text))).trim().replace(/^["'`]+|["'`.]+$/g, '');
    return LOC_TOPIC_SET.has(answer) ? (answer as LocTopic) : null;
  } catch {
    return null;
  }
}
