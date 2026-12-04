# Quality harness

Regression tests for the three chat guides (story, campaign letter, contact), story drafting and letter drafting. The bar is `docs/quality-bar.md` (rules Q1 to Q14, H1 to H8, S1 to S14, L1 to L14). The cases are `src/lib/__tests__/quality/cases.json` (140). No live model calls, no database, no product code changed.

## Run it

```
npx vitest run src/lib/__tests__/quality
```

Two test files: `checkers.test.ts` (unit tests of the rule checkers) and `quality.test.ts` (every case, one test each).

## How a case runs

- **Guide cases** (story, campaign, contact, follow-up questions) run turn by turn. For each user message the harness calls the same functions the route calls, with the model mocked by `ScriptedModel` (`mock-model.ts`): the case's `mock_model` list is the bad output the model gives, one per call, the last repeated; an empty list means the model must not be called. The reply is checked against the turn's `expect` and against the universal checkers (one question, no repeat, no stated fact asked again, banned shapes, subject naming, voice, language, sensitive probes, plus Q5/Q7/Q14 when the case lists them).
- **Draft cases** (compose, revise, letter) run each mocked candidate twice: through the spec checkers (`checkers.ts`, which must agree with the case's `expect: pass | fail` and `fail_codes`; a disagreement is a `selfCheck` error and is never listed anywhere), and through the product's own detectors (that is the regression).

Every failure carries a rule id. A case's failing rule ids are its result.

## known-failures.json

`id -> { rules: [...], reason }`. The product does not yet meet the whole bar, so a case that fails today is listed with exactly the rule ids it fails and a one-line reason.

- A listed case must fail with exactly those rules. If it starts passing the test says `remove <id> from known-failures.json`. If it fails differently the test says which rules to change.
- A case not listed must pass.

So the suite is green today and every fix shrinks the file. When you fix something, delete the entry (or narrow `rules`). To regenerate both JSON files from the current run: `QUALITY_REGEN=1 npx vitest run src/lib/__tests__/quality/quality.test.ts`, then run the suite again and read the diff before committing; reasons come from a rule table in `regen.ts`, so sharpen one by hand if a case needs it.

## blocked.json

`id -> { needs, skipped: [...] }`. Assertions the harness cannot evaluate because the logic is inline in a route or component, or no function holds it yet. The test requires the skipped list to match exactly, so a skip cannot grow quietly. Each entry names the extraction that would let the assertion run. Nothing in `src/` was refactored to get here.

The letter driver is no longer a mirror: it calls the product's own `draftCoreMessage` (`src/lib/core-draft.ts`) with `callClaude` mocked (`letter-model.ts`, wired in `quality.test.ts`) to return the candidate. The verdict is what the product sends: the spec checkers run over the final letter, so a fault the gates repair counts as handled and a refusal counts as caught. The letter-route "inline validation block" skips in `blocked.json` are gone.

The campaign guide driver is no longer a mirror either: it calls `campaignGuideTurn` (`src/lib/campaign-guide-turn.ts`), the function the route calls, with only the model mocked, and the Draft button check calls the same `canDraftFromGuide` the component calls. The campaign guide is model led (2026-12-04): the case's `mock_model` is the model's raw wording per call (plain text or the `{question, assumes}` JSON), the `judge` is the sufficiency judge's raw text (absent means a lexicon stand-in that says enough after 30 words with something personal and a specific), and the expectations are about the line, the guard hits (`hits_include`), the source of the line (`source_any_of`), why the questions stopped (`close_reason`) and what code did when no wording could be sent (`fallback`). A turn is allowed 4 model calls: the judge, one wording, two retries. There is no piece plan, so `piece`, `declined_piece` and `state.pieces` do not apply to campaign cases. All 53 campaign cases run; three are in `known-failures.json` by design (the fixed lines: the plain view question, the accusation line, the where-it-goes sentence); none other is in `known-failures.json`.

The contact guide driver is no longer a mirror: it calls `contactGuideTurn` (`src/lib/contact-guide-turn.ts`), the function the route calls, with only the model mocked (the guide's wording call plays the case script; the hand-off call returns a block whose label comes from the person's first message, or from the turn's `mock_handoff` fields). Mirrors that remain, because the glue is still inline in the route and main has no exported function for it: the follow-up questions path. The story Draft button rule (`StorytellerFlow.tsx:554-557`) is mirrored the same way. They drift if the route changes and the mirror does not. Extracting each into an exported function deletes its mirror (`drivers.ts` has the line references); the contact and story guides are next onto the engine (`docs/guide-engine.md`).

The model's small yes/no and JSON side calls (story ask check, contact needs, already-answered; the campaign needs check is gone) are answered by a plain lexicon stand-in in `mock-model.ts` and counted as calls, because the bar removes them (design section d). A turn is allowed 2 calls, 0 when the case's `mock_model` is empty.

## Add a case

Append to `cases.json`.

Guide case: `id`, `guide`, `source`, `campaign` (a key in `campaigns`, null for contact), `rules` (rule ids it guards; Q5, Q7 and Q14 are only applied to cases that list them), `turns: [{ user, mock_model, expect }]`. `expect` keys are documented in `schema` at the top of the file.

Draft case: `id`, `stage` (compose, revise, letter), `campaign`, `transcript` or `inputs`, `assert`, and `candidates` (mocked model outputs with `expect: pass | fail` and `fail_codes`). Give at least one pass candidate and one fail candidate, so the checkers are tested by the data.

Then run the suite. A new case that fails the product goes in `known-failures.json`; one where the checkers disagree with your candidate is a `selfCheck` error to fix in the case or in `checkers.ts`.

## Checkers

`checkers.ts` is the spec as pure functions with no product imports, so a checker never agrees with the product by sharing its bug. Each returns `Violation[]` with a rule id. Detection is lexical (spec says no rule may rest on a model yes/no); the lexicons are named constants in the file. Add a checker test in `checkers.test.ts` with an obvious positive and negative.

## Where case data and the spec disagree

Decisions of 2026-12-03, each following the owner's stated intent:

- **S6 (draft length), changed 2026-12-03 (second decision).** The owner's rule is now that faithful wins over fuller: a draft is as long as the facts allow, 300 words at most, with no minimum and no ratio. The 1.3x floor produced invented sentences (the retry padded a draft to reach it), so it is gone from the spec and from the product (`draftWordTarget`, the "too short" retry and "give the story room" are removed). The only floor left is that a body under 8 words is not a draft. `compose-01` and `compose-06` no longer expect `too_short` on their short fail candidates.
- **S8 (the ask), changed 2026-12-03.** No ask given means no "I want decision-makers..." sentence. New spec code `invented_ask` and `added_hedge`; new cases `compose-11` to `compose-13`. The ask question may be asked a second time, in other words, when the reply to the first was not an ask, so Q2 does not count that one repeat.
- **S5 (verbatim share).** The 25% cap applies only to drafts of 80 words or more, and runs kept in their words because of S13 or S1 are not counted. compose-06's pass candidate (60 words) is now outside the rule. compose-10's pasted draft was 52 words, so it was extended to 86 words (answers pasted plus two new sentences); it is still `copied` (30% after exclusions). The old "wholesale paste is flagged at any length" rule is removed.
- **compose-02's first candidate.** I removed the staccato rule and changed the case: `cadence` is no longer an expected code for it. The owner objects to fragment endings, twist endings and closing lines that reframe, which S7 already lists. Plain short sentences are not on his list, and a staccato rule would flag honest terse drafts. The candidate still fails on `added_feeling` and `notes`.

- compose-07's pass candidate and S14: the revision note's `$85` and `March` are the teller's words. The product counts only the interview, so it rejects the edit (S14).
