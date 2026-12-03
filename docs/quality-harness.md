# Quality harness

Regression tests for the three chat guides (story, campaign letter, contact), story drafting and letter drafting. The bar is `docs/quality-bar.md` (rules Q1 to Q14, H1 to H8, S1 to S14, L1 to L14). The cases are `src/lib/__tests__/quality/cases.json`. No live model calls, no database, no product code changed.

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

Three drivers are mirrors of inline route logic, because every function they call is imported from product code but the glue is inline: the campaign guide turn (`api/chat/campaign-interview/route.ts:97-150`), the contact guide attempt loop (`api/chat/interview/route.ts:76-132`), and the follow-up questions path. The story Draft button rule (`StorytellerFlow.tsx:554-557`) is mirrored the same way; the campaign button is the product's exported `canDraftFromGuide`. They drift if the route changes and the mirror does not. Extracting each into an exported function deletes its mirror (`drivers.ts` has the line references).

The model's small yes/no and JSON side calls (story ask check, campaign needs, contact needs, already-answered) are answered by a plain lexicon stand-in in `mock-model.ts` and counted as calls, because the bar removes them (design section d). A turn is allowed 2 calls, 0 when the case's `mock_model` is empty.

## Add a case

Append to `cases.json`.

Guide case: `id`, `guide`, `source`, `campaign` (a key in `campaigns`, null for contact), `rules` (rule ids it guards; Q5, Q7 and Q14 are only applied to cases that list them), `turns: [{ user, mock_model, expect }]`. `expect` keys are documented in `schema` at the top of the file.

Draft case: `id`, `stage` (compose, revise, letter), `campaign`, `transcript` or `inputs`, `assert`, and `candidates` (mocked model outputs with `expect: pass | fail` and `fail_codes`). Give at least one pass candidate and one fail candidate, so the checkers are tested by the data.

Then run the suite. A new case that fails the product goes in `known-failures.json`; one where the checkers disagree with your candidate is a `selfCheck` error to fix in the case or in `checkers.ts`.

## Checkers

`checkers.ts` is the spec as pure functions with no product imports, so a checker never agrees with the product by sharing its bug. Each returns `Violation[]` with a rule id. Detection is lexical (spec says no rule may rest on a model yes/no); the lexicons are named constants in the file. Add a checker test in `checkers.test.ts` with an obvious positive and negative.

## Where case data and the spec disagree

- S6 says 1.5x to 2x their words with a 60-word minimum. Three of the cases' own pass candidates are shorter (compose-01 at 1.38x, compose-02 at 54 words, compose-06 at 1.43x). The checker uses the product's own 15% tolerance (0.85 of the floor).
- S5 says at most 25% of 6-word runs are theirs, for drafts of 60 words or more. compose-06's pass candidate keeps their wording for the disclosure and the figures (S13, S1) and is 43% verbatim. The share ignores runs that carry a number, a disclosure or a required specific. compose-10's pasted draft is 52 words, under the 60-word floor, and expects `copied`; a wholesale paste is flagged at any length.
- compose-02's first candidate expects `cadence` but contains no shape on the S7 list. The checker treats a draft that is mostly sentences of seven words or fewer as staccato.
- compose-07's pass candidate and S14: the revision note's `$85` and `March` are the teller's words. The product counts only the interview, so it rejects the edit (S14).
