# The guide engine

`src/lib/guide-engine/`. One engine for every chat guide. Code decides each turn from the transcript; the model only puts a planned question into words. Pure modules, client-safe, no server imports. Rules: `docs/quality-bar.md` (Q1 to Q14, H1 to H8). Today the campaign letter guide runs on it (`campaign-guide-state.ts` is its definition, `campaign-guide-turn.ts` its wrapper). The contact and story guides move next.

## What a turn is

`runTurn({ def, ctx, messages, complete })`:

1. `deriveState` reads the transcript: piece states (`not_asked`, `asked_answered`, `declined`, `volunteered`, `no_probe`), the asked log (piece and target, recovered from the question text by `classifyQuestion`), counters (answer words, declines, questions, write-it), `specificsIn` of their own answers.
2. `planTurn` returns a question (piece and target), the hand-off, or a fixed line (`crisis`, `redirect`, `need_more`). The hand-off and every fixed line are sent by code with no model call.
3. For a question, `complete(request)` is called once. `cleanQuestion` strips filler, dashes and markdown and cuts to the first question; `validateQuestion` checks Q1 to Q14 in code. A failure gets one retry with a correction that names it. A second failure uses `generateQuestion`, which builds a question from the nouns and relation in their last answers using the definition's templates. If no template passes, the next open piece is tried, then the hand-off. At most two model calls a turn.
4. The result says where the line came from: `code`, `model`, `retry` or `generator`.

`canDraft(def, ctx, messages)` is the Draft button rule: true once a hand-off line was sent, else exactly when `planTurn` for their last message is the hand-off. Server and client call the same function (H7).

## Other code-validated pieces

- `ack.ts`: the optional acknowledgement clause (once, after a personal disclosure, only their own words, 8 words at most, no evaluation); a failing clause is dropped.
- A generated question must hold a noun, relation or role of THEIRS; with none, the piece is skipped (never a topic-only stock line).
- `guideLanguage` follows the latest message that shows a language. `ceiling(ctx, state)` may depend on the transcript (the campaign guide uses 3 for terse answers).

## The sufficiency judge

Whether there is enough is a model judgment, made inside code guards (`judge.ts`, `plan.ts`). After each answer, if no guard decides the turn (crisis, redirect, write-it, two declines, the ceiling) and the person has answered at least one question, `runTurn` makes one judge call: the definition's `judge.rubric` and `judge.examples`, the guide's context text, the transcript, and the pieces already asked or declined. It returns strict JSON `{enough, missing, about, why}`. `enough` hands off. Otherwise the piece it names is asked only if still open (a closed or declined piece is ignored and the next open piece is used; none open means hand-off), about the `about` phrase when that phrase is in their words. A failed, timed-out, truncated or off-schema response (`parseVerdict` returns null) is not a verdict: the code rule decides. `JUDGE_MAX_TOKENS` leaves room for the whole JSON. The client never runs the judge: `canDraft` is true once the server's hand-off line is in the transcript, after a decline or write-it, or at the ceiling. Calls per turn: judge plus at most two wording calls; one when the judge says enough.

## Adding a guide

Write a `GuideDef` (see `types.ts`) and a wrapper. No engine change.

- `pieces`, in asking order. Each piece: `id`; `required` (blocks the hand-off until closed; a boolean or `(ctx) => boolean`); or `floorDriven` (asked only while the floors are unmet); `extraAsks` (more questions, each about a different target, while the floors are unmet); `enabled`; `volunteeredBy` (detectors `relation`, `situation`, `request`, `specifics`, `need`, or your own `(text) => boolean`); `noProbe` (a hardship closes it); `fixedOnWriteIt` (still asked once, in fixed wording, after "just write it"); `greetingFlag` (the greeting already asked it); `exemptFromBuildsOn`; `match` (regexes that recognise a question for the piece, both languages); `targetOf` and `targets` (what a question is about, and the order to use); `templates` (English and Spanish, with `{relation}`, `{noun}`, `{subject}`, `{about}`).
- `defaultPiece` and `classifyOrder`: how an unrecognised question is read.
- `ceiling`, `floors` (words or specifics), `minimumWords`.
- `lines`: hand-off, crisis, need-more, redirect, in both languages; `handoffPattern` and `redirectPattern` so a transcript can be read back.
- `judge` (optional): `{ rubric, examples }` text for the sufficiency judge, with the piece ids as the allowed `missing` values. Omit it and the code rule decides alone.
- `lexicon`: content words a question may use without the person having said them (the Q7 check).

The wrapper builds a `GuideCtx` (language, `subject`, `flags` your definition reads, `forbidden` patterns such as a long bill title) supplies `judge` (a call on the default generation model; log it as its own feature) and `complete`, which turns a `WordingRequest` (plan, state, correction) into a model call and returns text. It must keep `max_tokens` capped and log usage as before.

Two invariants to keep. Every template must read back as the piece and target it was written for (`classifyQuestion`), because the asked log is rebuilt from sent text; the unit test checks this for the campaign definition and a new definition should get the same test. And a decision never reads model output: if a rule needs a fact, add a detector.

Tests: `src/lib/__tests__/guide-engine/` (modules, and a toy second guide), `campaign-guide-turn.test.ts` (the wrapper), and the quality harness (`docs/quality-harness.md`), whose campaign driver calls `campaignGuideTurn` directly.
