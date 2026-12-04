# The guide engine

`src/lib/guide-engine/`. One engine for every chat guide. Code decides each turn from the transcript; the model only puts a planned question into words. Pure modules, client-safe, no server imports. Rules: `docs/quality-bar.md` (Q1 to Q14, H1 to H8). The campaign letter guide (`campaign-guide-state.ts`, `campaign-guide-turn.ts`) the /contact guide (`contact-guide-state.ts`, `contact-guide-turn.ts`) and the storytelling guide (`story-guide-state.ts`, `story-guide-turn.ts`) run on it. Wording shared by the guides (the greeting sentence about specifics, "One more question.", the crisis line) is data in `src/lib/guide-wording.ts`.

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
- `answerOk` (a reply is an answer for this piece only when it passes; a reply that fails is neither an answer nor a decline, so the piece stays open for its next target: the contact ask question is asked once more in other words, then the letter proposes nothing); `redirectOnAccusation` (a request to write an accusation about a named person gets the fixed redirect line, once).
- `templates` may carry `past` (the wording when their last answer is about their own past, so a generated question follows their tense: "What would X have changed for you then?") and `needs: ['subject']` (the context must name a subject).
- `closeWhen` (the hand-off is due as soon as it is true), `handoffMinWords` and `ownWords` (a hand-off the draft step would refuse is not sent: the next open piece is asked, else the need-more line; the Draft button waits for the same floor), `alwaysRedirect` (a message answered with the fixed redirect line every time, never an answer: the story guide's consent question).
- `defaultPiece` and `classifyOrder`: how an unrecognised question is read.
- `ceiling`, `floors` (words or specifics), `minimumWords`.
- `lines`: hand-off, crisis, need-more, redirect, in both languages; `handoffPattern` and `redirectPattern` so a transcript can be read back.
- `judge` (optional): `{ rubric, examples }` text for the sufficiency judge, with the piece ids as the allowed `missing` values. Omit it and the code rule decides alone.
- `lexicon`: content words a question may use without the person having said them (the Q7 check).

The wrapper builds a `GuideCtx` (language, `subject`, `flags` your definition reads, `forbidden` patterns such as a long bill title) supplies `judge` (a call on the default generation model; log it as its own feature) and `complete`, which turns a `WordingRequest` (plan, state, correction) into a model call and returns text. It must keep `max_tokens` capped and log usage as before.

Two invariants to keep. Every template must read back as the piece and target it was written for (`classifyQuestion`), because the asked log is rebuilt from sent text; the unit test checks this for the campaign definition and a new definition should get the same test. And a decision never reads model output: if a rule needs a fact, add a detector.

Tests: `src/lib/__tests__/guide-engine/` (modules, and a toy second guide), `campaign-guide-turn.test.ts` (the wrapper), and the quality harness (`docs/quality-harness.md`), whose campaign driver calls `campaignGuideTurn` directly.

## The contact guide

`contact-guide-state.ts` holds two definitions, chosen in code from the person's first substantive answer (`contactMode`): `policy` (issue, ask, personal, detail; ceiling 4) and `casework` (agency, when, tried, ask: what a caseworker needs, in that order, only what is missing). Casework uses the existing `detectCasework` for federal and state agencies and a local-office check beside it, so routing is untouched. `contactGuideTurn` also owns what the engine does not: no answer yet means the fixed lines (`SAY_LINES`, then nothing, which the route sends as HTTP 204), and the hand-off is a fenced JSON block assembled by `contact-handoff-block.ts` from the answers by piece (H8): `issue` and `personalWhy` are their sentences, `ask` restates only a request they made and is empty otherwise. The panel and the flow read the block exactly as before.

## The story guide

`story-guide-state.ts`: pieces role, moment, detail (up to two, about different targets; a hardship closes it), now and ask. The ask names the campaign's topic phrase (`getCampaignTopic`, cached per campaign), falls back to a noun-phrase headline, else "this"; a reply that is not an ask (`isAskReply`) gets the ask once more in other words, a decline closes it. Ceiling 5, 8 for answers under about 12 words that keep adding specifics, 3 for answers averaging under 5 words that add nothing (the ask is still asked once at the ceiling). `closeWhen`: ask given or declined and one concrete specific, then the plain closing sentence from code. `handoffMinWords`: 40 of their own words (15 after "just write it" or a decline before any question, or two in a row), the floor the compose step enforces; `storyCanDraft` is the Draft button's rule. Fixed lines: crisis, the consent wording, the off-topic line ("This campaign is collecting stories about X"; also sent for an accusation about a named person). Whether a first message is off topic is not decided by code: the guide's questions all name the campaign's subject, which steers the person back.
