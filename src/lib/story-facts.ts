import { extractJSON } from './claude';
import type { SystemBlock } from './system-blocks';

/**
 * Step one of writing a story: list what the teller said, as separate facts,
 * before anything is written. The writer then gets the list as a checklist.
 *
 * Why: a writer working straight from the conversation left facts out. In
 * thirty blind comparisons (rounds 17a to 17c, 2026-12-08) a writer working
 * from a fact list left out 6 facts where the one-step writer left out 30,
 * and added less that the teller had not said.
 *
 * The list never replaces the conversation and never overrides a rule. The
 * conversation stays the source of truth, and every rule about what to leave
 * out (a decline, something pulled back from, the crisis note) still wins.
 */

export interface StoryFact {
  fact: string;
  kind: 'who' | 'happened' | 'cost' | 'now' | 'felt' | 'ask';
  order: number;
}

export const FACTS_SYSTEM = `You read an interview in which a person tells a personal story to an advocacy organization. List what the person said, as separate facts. Write the list in the language the Storyteller wrote in.
Rules:
- Use only lines marked "Storyteller:". A Guide question is context for a short answer ("none yet" to "What work have you found?" means they have not found work yet). Nothing the Guide said is a fact unless the Storyteller affirmed it.
- One fact per item, in the Storyteller's own words as far as possible, first person, a complete short sentence. Keep every number, date, place, amount and name exactly as given, with the thing it measures.
- A frequency or a time belongs to the fact it was said about. Keep it inside that item ("I drive 40 minutes to Spring Creek twice a week"), never as an item of its own.
- Do not combine two different facts, infer a reason, add a feeling, or tidy the meaning. A reason, a feeling, a fear, a hope, something they tried or something they say they would have to do, when they said it themselves, is its own item in their words: these are kept, never dropped as less important than a number.
- One item per fact, however many times or ways they said it. Two items that say the same thing in different words are one item: keep the fullest wording, with its numbers. What they want, said twice, is one ask item.
- Leave out anything they declined to talk about, anything they asked to have left out, and anything said about the conversation itself.
- Before you reply, read down your list and remove every item whose content is already in another item.
- "kind" is one of: who (who they are, their role, where they live, who they care for), happened (an event), cost (money, hours, work or anything it cost them), now (where things stand at present), felt (a feeling or judgement they stated), ask (what they want decision-makers to do or understand).
- "order" is a whole number for when it happened or became true, 1 for the earliest. Items about who they are get 0. What is true now gets the highest numbers.
Reply with only JSON: {"facts":[{"fact":"...","kind":"who|happened|cost|now|felt|ask","order":0}]}`;

const KINDS = new Set(['who', 'happened', 'cost', 'now', 'felt', 'ask']);

export function parseFacts(text: string): StoryFact[] {
  const j = extractJSON(text) as { facts?: unknown } | null;
  if (!j || !Array.isArray(j.facts)) return [];
  const out: StoryFact[] = [];
  for (const raw of j.facts as Array<Record<string, unknown>>) {
    const fact = typeof raw?.fact === 'string' ? raw.fact.replace(/\s+/g, ' ').trim() : '';
    if (fact.length < 3 || fact.length > 400) continue;
    const kind = KINDS.has(String(raw.kind)) ? (raw.kind as StoryFact['kind']) : 'happened';
    const order = Number.isFinite(Number(raw.order)) ? Number(raw.order) : 0;
    out.push({ fact, kind, order });
  }
  // The order things happened, with the ask last.
  return out
    .sort((a, b) => (a.kind === 'ask' ? 1 : 0) - (b.kind === 'ask' ? 1 : 0) || a.order - b.order)
    .slice(0, 50);
}

/** The checklist the writer is given, after its other notes. Empty when there is no list. */
export function factListNote(facts: StoryFact[]): string {
  if (facts.length < 2) return '';
  const lines = facts.map((f, i) => `${i + 1}. [${f.kind}] ${f.fact}`).join('\n');
  return `\n\nTHEIR FACTS, AS A CHECKLIST (${facts.length} items, in the order things happened, the ask last):\n${lines}\nHow to use it. Every item is in the story, exactly once: a number, an amount or a fact that has appeared is not stated again later, not in a closing paragraph and not to set up the ask. A frequency or a time stays with its own item and is never carried over to another. The story has about as many sentences as the checklist has items, or fewer where two items join. The transcript is still the source of truth, and every rule above still holds: an item that a rule says to leave out (something they declined, something they pulled back from, anything the safety note covers) is left out, and the "ask" in the JSON is still judged from the transcript. The checklist adds nothing to what you may say: it only makes sure nothing they said is lost.`;
}

export type FactsComplete = (blocks: SystemBlock[], user: string, maxTokens: number, feature: string) => Promise<string>;

/** How long the fact list may take. A person is waiting, and the story can be written without it. */
export const FACTS_TIMEOUT_MS = 8000;

/** The teller's facts, or an empty list when the call fails, times out or returns nothing usable. Never throws. */
export async function extractStoryFacts(transcript: string, complete: FactsComplete, timeoutMs = FACTS_TIMEOUT_MS): Promise<StoryFact[]> {
  try {
    const text = await Promise.race([
      complete([{ text: FACTS_SYSTEM, cache: true }], transcript, 2000, 'story-facts'),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
    return text ? parseFacts(text) : [];
  } catch {
    return [];
  }
}

/** Off only when STORY_FACT_LIST is "off". */
export function factListEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.STORY_FACT_LIST !== 'off';
}
