/**
 * The unsupported-claim judge. After the model drafts a letter, one cheap call reads the person's own turns, the campaign material the
 * drafter was given and the letter, and lists sentences that state a cause, motive, consequence, calculation, comparison or
 * third-party claim found in neither source. It also says whether the stance sentence muddles the campaign's position.
 *
 * Rules this file keeps (rounds 3 and 6): it never edits a sentence, never deletes one, and a failure of any kind returns null so the
 * first draft ships. The caller asks for ONE redraft and keeps whichever draft is better by `redraftLoses`.
 */
import { callClaude, extractJSON } from '@/lib/claude';
import { contentStems, missingSupporterFigures, pointBlockRun, type LetterContext } from '@/lib/letter-fidelity';
import { talkingPointCoverage } from '@/lib/talking-points';

const CLAIM_JUDGE_MODEL = 'claude-haiku-4-5-20251001';

export type ClaimFlag = { sentence: string; unsupported: string };
export type ClaimVerdict = { flagged: ClaimFlag[]; stanceOk: boolean; accusesCrime?: boolean; /** The person's own sentences the letter, its opening and its ask all leave out. */ missing?: string[] };

export const CLAIM_JUDGE_SYSTEM = `You audit one letter written in a constituent's name. You are given THE PERSON'S OWN WORDS, THE CAMPAIGN MATERIAL the drafter was given, the campaign's POSITION, and the LETTER.

EVERYTHING THE PERSON TYPED IN THE CHAT IS THEIR OWN WORDS, including each answer to the guide's questions. Read an answer together with the question it answers: "She could stop driving for DoorDash at night" after "What would change for her if the wage floor rose to $20 an hour?" is the person's own statement of what would change, so it is supported and is never listed. The same holds for any consequence, hope or wish the person stated in their own words.

List sentences of the letter that state a cause, a motive, a consequence, a calculation, a comparison, or something a third party said, believes or intends, when that claim is found in NEITHER the person's words NOR the campaign material. Examples of what to list: "so every hour before someone can pay adds to a bill that is already uncapped" (a consequence nobody stated), "manufacturers build those lockouts because the machines are large enough to kill" (a motive nobody stated), "nearly double what the bill allows" (a calculation nobody made), "supporters argue..." (a third party nobody quoted).

Method: read every clause that starts with or hides a "so", "because", "which means", "that is why", "for a reason", "exists to", "can charge whatever", "no way to" or "nothing to stop", and every sentence that explains why a company, a government or other people act as they do. Each is a candidate. List it unless the same cause or consequence is in the person's words or the campaign material.

Also list a reason given for the writer's own position ("I support SB 302 because it reflects that reality", "I oppose it because I don't want to be one of them") when that reason is in neither the person's words nor the campaign material: a position stated with a reason of the drafter's own is unsupported.

When THE CAMPAIGN MATERIAL says that no campaign talking points were given, the letter may hold only what the person said, their ask and the bill's name. Then also list any sentence that states a general fact about the issue, how a law or rule works, what supporters or opponents say, or what happens to people in general, unless the person said it.

Do NOT list: greetings, the ask, ordinary connecting writing, a paraphrase of what either source said, anything that follows directly from what the person said, a sentence that restates a talking point in other words, or plain description of the person's own situation. When you are unsure, do not list it. List at most 3, the clearest first. Quote each sentence exactly as it appears in the letter and say in a few words which part is unsupported.

Also judge the stance. "stance_ok" is false only when a sentence stating the writer's position contradicts or muddles the campaign's POSITION (for example "I support voting no on" a bill the campaign supports, or support where the position is to oppose). The stance sentence must plainly say the writer supports or opposes the bill or measure. When the POSITION is to oppose, the sentence must say oppose, against or vote no, and the word "support" anywhere in it makes it muddled; when the POSITION is to support, "oppose", "against" or "vote no" makes it muddled. Wording such as "I support voting no on", "I oppose supporting" or "I do not support" a bill the campaign opposes in a roundabout way is muddled: set stance_ok false. "I support AB 5" for a campaign that supports AB 5, or "I oppose AB 5" for one that opposes it, is fine.

First quote the sentence that states the writer's position as "stance_sentence", then decide "stance_ok" from that sentence alone. The position may appear anywhere in the body, in the writer's own kind of words ("A town this size needs a drugstore", "I want the county to keep it open"), and need not begin with "I support" or "I oppose"; judge it by what it says. When the body states no position at all, because the closing ask carries it, "stance_sentence" is an empty string and "stance_ok" is true.

Also judge "accuses_named_person_of_crime": true when the LETTER itself states or strongly implies that a named person or a named company committed a crime or took a bribe, as fact or as rumour ("the mayor stole road funds", "residents believe she took bribes from Apex Paving", "should be prosecuted for fraud"). Asking an official to look into a matter, an audit or a review without saying a crime happened is false. Criticism of votes, positions, competence or priorities is never an accusation, however angry. True: "Mayor Dale Ortiz has been stealing from the road fund." True: "People say Apex Paving paid her off." False: "Senator Lee voted against free lunches and I think that was wrong." False: "The council has ignored this for years and its priorities are backwards." False: "Please ask the auditor to look into how the road money was spent."

Also return "person_sentences_missing": up to 3 sentences of THE PERSON'S OWN WORDS that appear nowhere in the letter, in its opening line or in its closing ask, copied exactly from their words. Count a sentence as present when the letter says the same thing in other words. Only list a sentence that states a fact about their own life, something that happened, what they want done, how a named official voted, or what they think of it. Never list a greeting, a question to the guide, a request about the letter itself ("just write it"), an instruction to the writer, a reply to a crisis or safety line ("I called 988"), or a sentence that accuses a named person of a crime. When unsure, return an empty list.

Return only JSON: {"unsupported":[{"sentence":"...","part":"..."}],"person_sentences_missing":["..."],"stance_sentence":"...","stance_ok":true,"accuses_named_person_of_crime":false}`;

export type ClaimInput = { personTurns: string[]; material: string; position: string; letter: string; /** The letter's opening and closing ask, read only for the crime-accusation verdict. */ framing?: string };

const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').replace(/[“”"’']/g, '').trim();

/** The judge's verdict, or null when the call fails, times out or returns something unreadable. Flags that are not in the letter are dropped. */
export async function judgeClaims(input: ClaimInput, opts: { timeoutMs?: number } = {}): Promise<ClaimVerdict | null> {
  try {
    // No talking points in the material: the judge is told so and holds the letter to what the person said.
    const material = /TALKING POINTS:/.test(input.material) ? input.material : [input.material, 'NO CAMPAIGN TALKING POINTS WERE GIVEN.'].filter(Boolean).join('\n');
    const user = `THE PERSON'S OWN WORDS:\n${input.personTurns.map((t) => `- ${t}`).join('\n') || '(none)'}\n\nTHE CAMPAIGN MATERIAL:\n${material || '(none)'}\n\nPOSITION: ${input.position}\n\nTHE LETTER:\n${input.letter}${input.framing ? `\n\nTHE LETTER'S OPENING AND CLOSING ASK (read these for \"accuses_named_person_of_crime\" and for \"person_sentences_missing\"; never list a sentence from them as unsupported):\n${input.framing}` : ''}`;
    const raw = await callClaude(CLAIM_JUDGE_SYSTEM, user, 700, { model: CLAIM_JUDGE_MODEL, temperature: 0, signal: AbortSignal.timeout(opts.timeoutMs ?? 9000), feature: 'claim-judge' });
    const j = extractJSON(raw) as { unsupported?: unknown; stance_ok?: unknown; accuses_named_person_of_crime?: unknown; person_sentences_missing?: unknown } | null;
    if (!j || typeof j !== 'object') return null;
    const letter = norm(input.letter);
    const flagged: ClaimFlag[] = [];
    for (const f of Array.isArray(j.unsupported) ? j.unsupported : []) {
      const s = String((f as { sentence?: unknown })?.sentence ?? '').trim();
      if (s.length < 8 || !letter.includes(norm(s))) continue;
      flagged.push({ sentence: s, unsupported: String((f as { part?: unknown })?.part ?? '').trim().slice(0, 200) });
      if (flagged.length === 3) break;
    }
    // A missing sentence must be the person's own words, copied: anything else the judge returns is dropped.
    const theirs = norm(input.personTurns.join(' '));
    const whole = norm(`${input.letter} ${input.framing ?? ''}`);
    const missing: string[] = [];
    for (const m of Array.isArray(j.person_sentences_missing) ? j.person_sentences_missing : []) {
      const t = String(m ?? '').trim();
      if (t.length < 8 || !theirs.includes(norm(t)) || whole.includes(norm(t))) continue;
      missing.push(t);
      if (missing.length === 3) break;
    }
    return { flagged, stanceOk: j.stance_ok !== false, accusesCrime: j.accuses_named_person_of_crime === true, ...(missing.length ? { missing } : {}) };
  } catch {
    return null;
  }
}

/** The instruction for a letter that states a named person or company committed a crime. */
export const CRIME_REDRAFT_NOTE = 'YOUR PREVIOUS DRAFT stated or implied that a named person or company committed a crime. Write the letter again so that any ask built on that accusation is a request to look into the matter (an inquiry, an audit, a review), without stating the crime as fact, without repeating the allegation or the rumour in any sentence (not even as "residents believe"), without naming a private person or company as guilty. Keep every other fact the constituent gave and every criticism of a vote or position.';

/** The text sent to the drafter for the one redraft. */
export function claimRedraftNote(v: ClaimVerdict, stance: { verb: 'support' | 'oppose' | null; billRef?: string | null }): string {
  const parts: string[] = [];
  if (v.flagged.length) {
    parts.push(`YOUR PREVIOUS DRAFT carried ${v.flagged.length === 1 ? 'a claim' : 'claims'} that neither the constituent nor the campaign material made: ${v.flagged.map((f) => `"${f.sentence}"${f.unsupported ? ` (${f.unsupported})` : ''}`).join(' ')} Write the letter again without ${v.flagged.length === 1 ? 'that claim' : 'those claims'}. Do not replace ${v.flagged.length === 1 ? 'it' : 'them'} with another cause, motive or consequence. Keep everything the constituent said, every campaign point, and what the bill does as the campaign states it, each in a plain sentence. Add no reason, cause, motive or consequence of your own: state only what is in the constituent's words and the campaign material.`);
  }
  if (v.missing?.length) {
    parts.push(`YOUR PREVIOUS DRAFT LEFT OUT ${v.missing.length === 1 ? 'a sentence' : 'sentences'} the constituent said: ${v.missing.map((x) => `"${x}"`).join(' ')} Put ${v.missing.length === 1 ? 'it' : 'each one'} in the letter in their own words, in the opening, the body or the ask where it fits best, and keep everything else.`);
  }
  if (!v.stanceOk) {
    parts.push(`YOUR PREVIOUS DRAFT stated the position in a muddled way. ${stance.verb ? `The sentence must say plainly that the constituent ${stance.verb === 'oppose' ? 'opposes' : 'supports'} ${stance.billRef || 'it'}` : 'The position sentence must say plainly what the constituent wants'}, in one clear sentence, nothing else about it.`);
  }
  if (v.accusesCrime) {
    parts.push(CRIME_REDRAFT_NOTE);
  }
  return parts.join(' ');
}

/**
 * Whether the redraft is worse than the first draft by what the checks already measure: a figure or a quantity of the person's words
 * the first draft carried and the redraft lost, a talking point the first covered and the redraft does not, or the points appended
 * as a block where the first had none. A tie goes to the redraft.
 */
export function redraftLoses(first: string, redraft: string, ctx: LetterContext, figureTurns: string[]): string | null {
  const firstMissing = new Set(missingSupporterFigures(first, figureTurns));
  const newlyMissing = missingSupporterFigures(redraft, figureTurns).filter((x) => !firstMissing.has(x));
  if (newlyMissing.length) return `lost a figure: ${newlyMissing[0]}`;
  const material = new Set(contentStems(ctx.material));
  const personal = contentStems(ctx.supporter).filter((x) => !material.has(x));
  const inFirst = new Set(contentStems(first));
  const inRedraft = new Set(contentStems(redraft));
  const carried = personal.filter((x) => inFirst.has(x));
  const lost = carried.filter((x) => !inRedraft.has(x));
  if (lost.length >= 2 && lost.length >= carried.length * 0.2) return `lost words of the person's: ${lost.join(', ')}`;
  if (ctx.points?.length) {
    const had = talkingPointCoverage(first, ctx.points).covered;
    const has = new Set(talkingPointCoverage(redraft, ctx.points).covered);
    const dropped = had.filter((p) => !has.has(p));
    if (dropped.length) return `lost a talking point: ${dropped[0]}`;
    if (pointBlockRun(redraft, ctx) && !pointBlockRun(first, ctx)) return 'points pasted as a block';
  }
  return null;
}
