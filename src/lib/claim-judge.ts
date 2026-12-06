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

export const CLAIM_JUDGE_MODEL = 'claude-haiku-4-5-20251001';

export type ClaimFlag = { sentence: string; unsupported: string };
/** The person's stance toward the campaign's request, decided from their words alone before the letter exists (src/lib/person-stance.ts). */
export type PersonStance = 'with_campaign' | 'against_campaign' | 'mixed_or_unsure' | 'none';
export type ClaimVerdict = { flagged: ClaimFlag[]; stanceOk: boolean; accusesCrime?: boolean; /** The person's own stance toward the bill, read from their words. */ personStance?: PersonStance; /** The closing ask is a yes or no vote request. */ askIsVote?: boolean };

export const CLAIM_JUDGE_SYSTEM = `You audit one letter written in a constituent's name. You are given THE PERSON'S OWN WORDS, THE CAMPAIGN MATERIAL the drafter was given, the campaign's POSITION, and the LETTER.

THE PERSON'S STANCE is given in the input as a fact, already decided from their words alone. Use it as given. The letter is never evidence of it.

EVERYTHING THE PERSON TYPED IN THE CHAT IS THEIR OWN WORDS, including each answer to the guide's questions. Read an answer together with the question it answers: "She could stop driving for DoorDash at night" after "What would change for her if the wage floor rose to $20 an hour?" is the person's own statement of what would change, so it is supported and is never listed. The same holds for any consequence, hope or wish the person stated in their own words.

A sentence of the letter that is in THE PERSON'S OWN WORDS, word for word or nearly, is never unsupported. That includes a hypothetical or a consequence they stated: "If it sat until Monday in July it would spoil." and "we would lose the house" are theirs when they typed them, and are never listed.

A clause that joins the person to a campaign statistic and states a fact about them they did not give is unsupported: "and mine is one of them", "so ours is not alone", "so we are far from alone", "so I know I'm not the only one depending on this". List it, quoting the whole sentence, unless the person said that about themselves.

A clause that says what opponents, critics, employers, businesses or "some" say, argue, claim, worry or have raised is unsupported when neither the person's words nor the campaign material contain it, and a campaign point that is a plain claim does not contain it. List it, quoting the whole sentence. Example to list: "Opponents sometimes say paid sick day laws hurt restaurant jobs, but restaurants in cities with paid sick days saw no drop in jobs." when the point is only "Restaurants in cities with paid sick days saw no drop in jobs." Also list "Some employers worry that a law like this would cost jobs, but..." and "businesses have raised that concern" on the same ground. A point that itself says "Opponents say X. The organization says Y." is campaign material, and a sentence that restates it is not listed.

A campaign statistic is stated as given. A sentence that states one and adds a clause to it, or changes a word of it, is unsupported, and is listed even though the statistic is campaign material. Examples to list: "Hunters and anglers spend more than $400 million a year in Nevada, and that access depends on this land staying public." (a clause added), "More than 300 ranching families hold grazing permits on the land that would be sold, and that is a lot of livelihoods tied to this question." (a clause added), "$400 million a year in Nevada on land like this" for a point that says "Hunters and anglers spend more than $400 million a year in Nevada." (the subject and the place changed). The sentence that states the statistic exactly as the point gives it is never listed.

List sentences of the letter that state a cause, a motive, a consequence, a calculation, a comparison, or something a third party said, believes or intends, when that claim is found in NEITHER the person's words NOR the campaign material. Examples of what to list: "so every hour before someone can pay adds to a bill that is already uncapped" (a consequence nobody stated), "manufacturers build those lockouts because the machines are large enough to kill" (a motive nobody stated), "nearly double what the bill allows" (a calculation nobody made), "supporters argue..." (a third party nobody quoted).

Method: read every clause that starts with or hides a "so", "because", "which means", "that is why", "for a reason", "exists to", "can charge whatever", "no way to" or "nothing to stop", and every sentence that explains why a company, a government or other people act as they do. Each is a candidate. List it unless the same cause or consequence is in the person's words or the campaign material.

Also list a reason given for the writer's own position ("I support SB 302 because it reflects that reality", "I oppose it because I don't want to be one of them") when that reason is in neither the person's words nor the campaign material: a position stated with a reason of the drafter's own is unsupported.

When THE CAMPAIGN MATERIAL says that no campaign talking points were given, the letter may hold only what the person said, their ask and the bill's name. Then also list any sentence that states a general fact about the issue, how a law or rule works, what supporters or opponents say, or what happens to people in general, unless the person said it. THE CAMPAIGN MATERIAL in the input is support. A campaign talking point, or a sentence that restates one, is never listed. The next rule applies ONLY when the input says NO CAMPAIGN TALKING POINTS WERE GIVEN: then any sentence that makes an argument, states an effect on people in general, or gives a reason the person did not give is listed, however plain and likely it sounds. Examples to list: "A 5 cent gas tax increase hits everyone who drives to work, runs errands, or hauls goods." and "Starting middle school classes at 8:30 gives students the time their developing bodies need." In that case being unsure does not apply to these: a sentence that gives a reason the person did not give is listed. Always list a statistic, a share, a count or a study ("one in five requests is denied", "most tenants") that the person did not give.

Do NOT list: greetings, the ask, ordinary connecting writing, a paraphrase of what either source said, anything that follows directly from what the person said, a sentence that restates a talking point in other words, or plain description of the person's own situation. When you are unsure, do not list it. List at most 3, the clearest first. Quote each sentence exactly as it appears in the letter and say in a few words which part is unsupported.

Also judge the stance. "stance_ok" is false only when a sentence stating the writer's position contradicts or muddles the campaign's POSITION (for example "I support voting no on" a bill the campaign supports, or support where the position is to oppose). The stance sentence must plainly say the writer supports or opposes the bill or measure. When the POSITION is to oppose, the sentence must say oppose, against or vote no, and the word "support" anywhere in it makes it muddled; when the POSITION is to support, "oppose", "against" or "vote no" makes it muddled. Wording such as "I support voting no on", "I oppose supporting" or "I do not support" a bill the campaign opposes in a roundabout way is muddled: set stance_ok false. "I support AB 5" for a campaign that supports AB 5, or "I oppose AB 5" for one that opposes it, is fine.

A doubt that the LETTER states ("I am not sure...", "I have mixed feelings...", "I lean toward...") for a person whose own words said no, or said yes, is unsupported: list that sentence, and set "stance_ok" to false. When THE PERSON'S STANCE is mixed or unsure, a letter that states their doubt in their own words is right and "stance_ok" is true there; a sentence that states a side they did not state is listed and makes "stance_ok" false. First quote the sentence that states the writer's position as "stance_sentence", then decide "stance_ok" from that sentence alone. The position may appear anywhere in the body, in the writer's own kind of words ("A town this size needs a drugstore", "I want the county to keep it open"), and need not begin with "I support" or "I oppose"; judge it by what it says. When the body states no position at all, because the closing ask carries it, "stance_sentence" is an empty string and "stance_ok" is true. A sentence that states a stance on the bill ("I support X", "I oppose X", "I lean toward supporting X") is also listed as unsupported when the person's own words show they are unsure, agree with only part of it, or state the other side. Also read the closing ask (it is in the lines after the letter) and return "ask_is_vote" as true when it asks the official for a yes or no vote or to back or defeat the bill, and false when it asks for anything else, such as to weigh a concern or to take an action in their own words.

Also judge "accuses_named_person_of_crime": true when the LETTER itself states or strongly implies that a named person or a named company committed a crime or took a bribe, as fact or as rumour ("the mayor stole road funds", "residents believe she took bribes from Apex Paving", "should be prosecuted for fraud"). Asking an official to look into a matter, an audit or a review without saying a crime happened is false. Criticism of votes, positions, competence or priorities is never an accusation, however angry. True: "Mayor Dale Ortiz has been stealing from the road fund." True: "People say Apex Paving paid her off." False: "Senator Lee voted against free lunches and I think that was wrong." False: "The council has ignored this for years and its priorities are backwards." False: "Please ask the auditor to look into how the road money was spent."

Return only JSON: {"unsupported":[{"sentence":"...","part":"..."}],"stance_sentence":"...","stance_ok":true,"accuses_named_person_of_crime":false,"ask_is_vote":true or false}`;

export type ClaimInput = { personStance?: PersonStance | null; personTurns: string[]; material: string; position: string; letter: string; /** The letter's opening and closing ask, read only for the crime-accusation verdict. */ framing?: string };

/** Case, punctuation and spacing folded away, for asking whether a sentence is in the person's words. */
const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const LEAD_JOINT = /^(?:(?:that said|that being said|even so|at the same time|all in all|of course|in the end|still|so|but|and|well|however|honestly|overall|now|yet|though)\s+)+/;
const TAIL_JOINT = /\s+(?:on|about|with|for|in) (?:this|the|that|it)(?: (?:bill|one|issue|matter|proposal|measure|question|point|part))?$/;
/** A plain-folded sentence without leading connectives and a trailing "on this bill". */
const withoutJoints = (t: string) => {
  const core = t.replace(LEAD_JOINT, '').replace(TAIL_JOINT, '').trim();
  return core.split(' ').length >= 3 ? core : t;
};
const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').replace(/[“”"’']/g, '').trim();

/** The judge's verdict, or null when the call fails, times out or returns something unreadable. Flags that are not in the letter are dropped. */
export async function judgeClaims(input: ClaimInput, opts: { timeoutMs?: number } = {}): Promise<ClaimVerdict | null> {
  try {
    // No talking points in the material: the judge is told so and holds the letter to what the person said.
    const material = /TALKING POINTS:/.test(input.material) ? input.material : [input.material, 'NO CAMPAIGN TALKING POINTS WERE GIVEN.'].filter(Boolean).join('\n');
    const stanceLine = input.personStance ? `THE PERSON'S STANCE, already decided from their words: ${input.personStance === 'with_campaign' ? 'with the campaign' : input.personStance === 'against_campaign' ? 'against the campaign' : input.personStance === 'mixed_or_unsure' ? 'mixed or unsure' : 'none stated (they told only their story)'}\n\n` : '';
    const user = `${stanceLine}THE PERSON'S OWN WORDS:\n${input.personTurns.map((t) => `- ${t}`).join('\n') || '(none)'}\n\nTHE CAMPAIGN MATERIAL:\n${material || '(none)'}\n\nPOSITION: ${input.position}\n\nTHE LETTER:\n${input.letter}${input.framing ? `\n\nTHE LETTER'S OPENING AND CLOSING ASK (read these for \"accuses_named_person_of_crime\" and \"ask_is_vote\"; never list a sentence from them as unsupported):\n${input.framing}` : ''}`;
    const raw = await callClaude(CLAIM_JUDGE_SYSTEM, user, 600, { model: CLAIM_JUDGE_MODEL, temperature: 0, signal: AbortSignal.timeout(opts.timeoutMs ?? 9000), feature: 'claim-judge' });
    const j = extractJSON(raw) as { ask_is_vote?: unknown; unsupported?: unknown; stance_ok?: unknown; accuses_named_person_of_crime?: unknown } | null;
    if (!j || typeof j !== 'object') return null;
    const letter = norm(input.letter);
    const ownText = ` ${input.personTurns.map(plain).join(' ')} `.replace(/^ /, '');
    // A campaign talking point is support: the points block of the material, one point per line.
    const pointsAt = input.material.indexOf('TALKING POINTS:');
    const pointsText = pointsAt >= 0 ? ` ${plain(input.material.slice(pointsAt + 'TALKING POINTS:'.length))} ` : '';
    const flagged: ClaimFlag[] = [];
    for (const f of Array.isArray(j.unsupported) ? j.unsupported : []) {
      const s = String((f as { sentence?: unknown })?.sentence ?? '').trim();
      if (s.length < 8 || !letter.includes(norm(s))) continue;
      // The person's own sentence is never unsupported. Nothing is deleted: this only keeps a redraft from being told to remove it.
      // A leading connective ("That said,") and a trailing "on this bill" are the drafter's joints, not new claims: "That said, I'm half with you on this bill." is his "I'm half with you".
      if (ownText.includes(plain(s)) || ` ${ownText} `.includes(` ${withoutJoints(plain(s))} `)) continue;
      // A sentence that is itself a campaign talking point is never unsupported either.
      if (pointsText && pointsText.includes(` ${plain(s)} `)) continue;
      flagged.push({ sentence: s, unsupported: String((f as { part?: unknown })?.part ?? '').trim().slice(0, 200) });
      if (flagged.length === 3) break;
    }
    return { flagged, stanceOk: j.stance_ok !== false, accusesCrime: j.accuses_named_person_of_crime === true, personStance: input.personStance ?? undefined, askIsVote: typeof j.ask_is_vote === 'boolean' ? j.ask_is_vote : undefined };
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
  if (!v.stanceOk && (v.personStance === 'mixed_or_unsure' || v.personStance === 'against_campaign')) {
    parts.push(`YOUR PREVIOUS DRAFT stated a stance the constituent did not state. State their own position in their own words: the doubt they raised, the part they like and the part they do not. Never write "I support", "I oppose" or "I lean toward" for them.`);
  } else if (!v.stanceOk) {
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
