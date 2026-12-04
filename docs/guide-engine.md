# The guide engine

`src/lib/guide-engine/`. One engine for every chat guide. Code decides each turn from the transcript; the model only puts a planned question into words. Pure modules, client-safe, no server imports. Rules: `docs/quality-bar.md` (Q1 to Q14, H1 to H8). **Status (2026-12-04): no guide runs on this engine any more.** The story guide (`story-guide-turn.ts`) and the contact guide (`contact-guide-turn.ts`) were rebuilt as "the model leads, code guards", and the campaign guide followed (`campaign-guide-turn.ts`, `campaign-guide-guards.ts`, `campaign-interview-prompt.ts`): the model writes each question from the whole conversation, code writes only the fixed lines, decides when to stop (the judge is the only sufficiency rule) and guards the wording in two tiers (hard: retry, then one simpler call, never sent; style: retried once, then the better wording is sent). The three planned-question versions lost to the model-led ones on independent checks.

What is still shared, and used: `deriveState` (the campaign turn reads the answer kinds, the counters and `openingComplete` from it, through `campaignGuideDef`), the detectors (`stanceIn`, `detectViewOfCampaign`, `isAccusationAsk`, `hasRelation`, `hasFirstPersonSituation`, `hasSpecifics`), `classifyAnswer`, `specificsIn`, `guideLanguage`, and from `validate.ts` the banned-shape and near-repeat helpers the contact guide imports.

What is now unused by any live guide, kept in this PR and a candidate for deletion next: `planTurn`, `planFromState`, `nextPiece`, `gatePiece`, `canDraft`, `runTurn` and `correctionFor` (`plan.ts`, `run.ts`), `generateQuestion` and `nounIn` (`generate.ts`, the template generator), `validateQuestion` and the Q7 `presupposes` check (`validate.ts`, apart from the helpers above), the acknowledgement clause (`ack.ts`), `buildJudgeSystem` and `parseVerdict` (`judge.ts`), `classifyQuestion` (`classify.ts`), the piece and template types in `types.ts`, the piece definitions and judge rubric inside `campaignGuideDef`, and `scripts/eval/generator-replay.ts`, `campaign-round3.ts` and the older eval rounds that read their output. The engine's own tests (`src/lib/__tests__/guide-engine/`) still run on the old campaign definition with a five-question ceiling, so the engine stays tested until it is deleted. The minimum-two-answered-questions rule (`minAnsweredQuestions`, `belowMinimum`) is removed from the engine.

The text below describes the engine as it was built, for reading the old code.

## What a turn is

`runTurn({ def, ctx, messages, complete })`:

1. `deriveState` reads the transcript: piece states (`not_asked`, `asked_answered`, `declined`, `volunteered`, `no_probe`), the asked log (piece and target, recovered from the question text by `classifyQuestion`), counters (answer words, declines, questions, write-it), `specificsIn` of their own answers.
2. `planTurn` returns a question (piece and target), the hand-off, or a fixed line (`crisis`, `redirect`, `need_more`). The hand-off and every fixed line are sent by code with no model call.
3. For a question, `complete(request)` is called once. `cleanQuestion` strips filler, dashes and markdown and cuts to the first question; `validateQuestion` checks Q1 to Q14 in code. Q7 (no presupposition) fails a wording only when it asserts something nobody said: a condition or outcome word (problems, worn, losing, cuts, affecting), a new person or group, or an unsaid word inside a premise clause (that, who, if). A common word they did not use is not an assertion; `src/lib/__tests__/guide-engine/q7-wordings.json` holds 42 real wordings labelled keep or reject, and the test requires the validator to agree with every label. A failure gets one retry whose correction quotes the failed wording and the exact words that broke the rule, and says what to do instead. A second failure uses `generateQuestion`, which builds a question from the judge's noun phrase (when it is a plain noun phrase of theirs), else the nouns and relation in their last answers, using the definition's templates. When the phrase is a fact of theirs (a duration, number or place) and the one acknowledgement is still allowed, the generator opens with that fact in their own words. If no template passes, the next open piece is tried, then the hand-off. At most two model calls a turn.
4. The result says where the line came from: `code`, `model`, `retry` or `generator`.

`canDraft(def, ctx, messages)` is the Draft button rule: true once a hand-off line was sent, else exactly when `planTurn` for their last message is the hand-off. Server and client call the same function (H7).

## Other code-validated pieces

- `ack.ts`: the optional acknowledgement clause (once, after a personal disclosure, only their own words, 8 words at most, no evaluation); a failing clause is dropped.
- A generated question must hold a noun, relation or role of THEIRS; with none, the piece is skipped (never a topic-only stock line).
- `guideLanguage` follows the latest message that shows a language. `ceiling(ctx, state)` may depend on the transcript (the campaign guide uses 3 only when answers average under 5 words and the last answer added no new specific; otherwise 5 and the judge decides).

## The sufficiency judge

Whether there is enough is a model judgment, made inside code guards (`judge.ts`, `plan.ts`). After each answer, if no guard decides the turn (crisis, redirect, write-it, two declines, the ceiling) and the person has answered at least one question, `runTurn` makes one judge call: the definition's `judge.rubric` and `judge.examples`, the guide's context text, the transcript, and the pieces already asked or declined. It returns strict JSON `{enough, missing, about, why}`. `enough` hands off. Otherwise the piece it names is asked only if still open (a closed or declined piece is ignored and the next open piece is used; none open means hand-off), about the `about` phrase when that phrase is in their words. A failed, timed-out, truncated or off-schema response (`parseVerdict` returns null) is not a verdict: the code rule decides. `JUDGE_MAX_TOKENS` leaves room for the whole JSON. The client never runs the judge: `canDraft` is true once the server's hand-off line is in the transcript, after a decline or write-it, or at the ceiling. Calls per turn: judge plus at most two wording calls; one when the judge says enough.

## Wording that lives in the definition

`lines.handoff`, `lines.usefulAnswer` (one sentence in the greeting before the opening question) and `lines.lastQuestion` ("One more question." / "Una pregunta más."). The plan marks a question `last` when it reaches the ceiling, or is the only piece and target left after a "not enough" verdict; code then puts the sentence in front of the one question, never twice, never when more can follow, and the model's own copy of it is stripped. Validators run on the question alone. The hand-off states that code has what it needs and grades nothing.

## The stated view (open weigh-ins)

`stanceIn` / `detectStance` (`detectors.ts`) read a side from the person's own words with markers only ("I support", "we should pass", "good idea", "bad idea", "I do not think this is a good idea", "I'm against", Spanish equivalents; a bare yes or no only as the answer to a yes/no guide question). The campaign `view` piece is volunteered when one fires and gates the hand-off. `draftCoreMessage` runs the same detector over the transcript when the stance step said "undecided" and drafts as an answered YES or NO; with no stated view the letter states no position and asks the official to consider their experience.

## Adding a guide

Write a `GuideDef` (see `types.ts`) and a wrapper. No engine change.

- `pieces`, in asking order. Each piece: `id`; `required` (blocks the hand-off until closed; a boolean or `(ctx) => boolean`); or `floorDriven` (asked only while the floors are unmet); `extraAsks` (more questions, each about a different target, while the floors are unmet); `enabled`; `volunteeredBy` (detectors `relation`, `situation`, `request`, `specifics`, `need`, or your own `(text) => boolean`); `gatesHandoff` (the hand-off is impossible until the piece is volunteered, asked and answered, or declined, whatever the judge says; the judge is told it is still needed. The campaign `view` piece on an open campaign);
- `noProbe` (a hardship closes it); `fixedOnWriteIt` (still asked once, in fixed wording, after "just write it"); `greetingFlag` (the greeting already asked it); `exemptFromBuildsOn`; `match` (regexes that recognise a question for the piece, both languages); `targetOf` and `targets` (what a question is about, and the order to use); `templates` (English and Spanish, with `{relation}`, `{noun}`, `{subject}`, `{about}`).
- `defaultPiece` and `classifyOrder`: how an unrecognised question is read.
- `ceiling`, `floors` (words or specifics), `minimumWords`.
- `lines`: hand-off, crisis, need-more, redirect, in both languages; `handoffPattern` and `redirectPattern` so a transcript can be read back.
- `judge` (optional): `{ rubric, examples }` text for the sufficiency judge, with the piece ids as the allowed `missing` values. Omit it and the code rule decides alone.
- `lexicon`: content words a question may use without the person having said them (the Q7 check).

The wrapper builds a `GuideCtx` (language, `subject`, `flags` your definition reads, `forbidden` patterns such as a long bill title) supplies `judge` (a call on the default generation model; log it as its own feature) and `complete`, which turns a `WordingRequest` (plan, state, correction) into a model call and returns text. It must keep `max_tokens` capped and log usage as before.

Two invariants to keep. Every template must read back as the piece and target it was written for (`classifyQuestion`), because the asked log is rebuilt from sent text; the unit test checks this for the campaign definition and a new definition should get the same test. And a decision never reads model output: if a rule needs a fact, add a detector.

Tests: `src/lib/__tests__/guide-engine/` (modules, and a toy second guide), `campaign-guide-turn.test.ts` (the wrapper), and the quality harness (`docs/quality-harness.md`), whose campaign driver calls `campaignGuideTurn` directly.

## Round 2 changes (second graded round)

- **Change questions.** A change question may name the policy as a hypothetical ("if it passed", `CHANGE_LEXICON`) and the people or things THEY named; it may not assert anything about their life or the policy's effect. `src/lib/__tests__/guide-engine/change-question-table.test.ts` labels every rejected wording from the graded conversations keep or reject and the validator must agree.
- **Retry.** The correction quotes the failed wording and the exact failing words, restates the planned piece and target (`pieceGoal`), gives their last answer, and asks for a different sentence. The judge's `about` is passed to the model only when it is a plain noun phrase of theirs. A reply whose last sentence is the question but lacks its "?" is repaired in code.
- **Generator.** Never a bare noun in a fixed frame. A detail line exists only as `slotQuestion`: a noun and a verb they used together ("the vans ... break down" gives "How often do the vans break down?"). With nothing safe the piece is skipped and the engine moves on, then hands off. Change lines mirror the greeting: "What would change for your {relation} / in your work as a {role} / for you when it comes to {subject}?"; a relation who is a baby is not used.
- **Minimum.** `minAnsweredQuestions: 2`: no hand-off before two questions were asked and answered unless they declined, said to just write it, or their first message gave every required piece (`State.openingComplete`). When the judge says enough too early, code asks one more and opens it with "One more question.", and keeps that promise: the next answer is handed off (`last_question`).
- **Contrary view (`campaign-stance.ts`).** On a campaign with a fixed direction, a clearly contrary stated view (markers only) gets one fixed line and no questions or draft; `draftCoreMessage` refuses with 409 `not_available`. The line is two sentences with a link to /contact on My Democracy's own page, the first sentence only in an embed or on a custom domain (`surface`, set by the server component and passed to the client, then to the chat route).
