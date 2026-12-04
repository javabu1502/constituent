# Guides, stories and letters: quality bar and shared design

Read-only audit of `main` at 9f944e3 (2026-12-03). No code changed, no model calls made.
In-flight work read: `story-leftovers` (PR #43, commit 157f907), `opening-question` (uncommitted, worktree `~/constituent-opening`), `letter-uses-talking-points` (branch exists, zero commits, clean worktree: nothing to read, so "after" equals main for letters).

Status words used below. **met**: enforced in code with a fallback. **partly**: prompt only, or code with a hole. **not met**: absent, or a code path breaks it.

## a. The quality bar

Enforcement key: **C** = deterministic code. **P** = prompt. **R** = code check, one retry with a correction naming the failure, then the fallback. Fallback **G** = the last-resort question generator (section b). No rule uses a model yes/no.

### (i) Guide questions (all three guides)

| # | Rule (testable) | How | Fallback |
|---|---|---|---|
| Q1 | A reply is one question: one sentence, one question mark, 25 words or fewer (30 in Spanish), no "and what/how" join, no either-or ("Are you X, or is it Y?"). The one exception is an acknowledgement clause (Q9a). | R | cut to first question, else G |
| Q2 | No repeat. The planned (intent, target) is not in the asked log, and the wording is not a near repeat (token overlap 0.5 or more with the topic words removed). | R | G for the next open piece |
| Q3 | Never asks for a fact already stated. The question's slot (how long, how much, how many, who, when, where) is compared with `specificsIn(their words)`. "stuck for 14 months" closes the how-long slot. | R | G with a different slot |
| Q4 | A decline closes that piece at once, for good. The next reply has no comment on the decline and is a different piece or the hand-off. | C | n/a (state) |
| Q5 | Builds on the last answer: the question contains a noun or relation from their last non-decline answer ("your father", "the vehicles"). Exempt: the change and ask pieces, which use the topic phrase. | R | G (built from those nouns) |
| Q6 | No banned shape: walk/talk me through, tell me more, help me understand, when did you realize, what was it like when, a time that stands out, what does X mean to you, any form of "what has this meant for", "what does/would it mean for", "what would it mean if" (and the Spanish forms), why does X matter, matters to you personally, how do you feel, "what happened" as a first follow-up. | R | G |
| Q7 | No presupposition: every content word in the question is in their words, the topic phrase, or the question lexicon. A clause about something they did or felt that they did not say fails. | R | G |
| Q8 | The policy is named by the topic phrase (2 to 8 words) or a short bill number ("AB 1"). Never the official title (first 30 characters, case-insensitive), never "BDR", never "this issue". | C on the subject, R on the reply | G (uses subject or "this") |
| Q9 | No praise, thanks, sympathy or filler opener. No dashes, no exclamation marks, no markdown. | C strip, else R | G |
| Q10 | Neutral: no stance verb, no named benefit or outcome of the policy, no options, no examples ("for example", "such as", "X or Y?"). | R | G |
| Q11 | **Story guide (owner decision 2026-12-04): a death, illness, condition, eviction, violence or hardship the teller raises is the story, and the guide follows it plainly (what happened, what it meant in practice, what help there was). Never asked: immigration or legal status, a child's name or identifying details, an address, graphic detail of an injury or assault, a re-ask after a decline. A sensitive topic they have not raised is never introduced. Other guides:** never asks for a diagnosis, an income figure, immigration status, a child's name, a street address, legal case details, or details of a traumatic event. When their last answer discloses a hardship (lexicon: died, shot, assault, evicted, deported, overdose, hungry, abuse, cancer, suicide and Spanish forms), the detail piece for that target is closed as `no_probe` and the next piece is change or ask. No cost or how-often question follows a hardship. | C plan, R on reply | G skips detail |
| Q12 | Reply is in the language of the person's LATEST message that shows one (not the campaign's, not the transcript's); the fixed lines and the hand-off follow it. Spanish uses usted: no "tu/tus/te/tienes/quieres/puedes/cuéntame". | R | G in Spanish |
| Q13 | Self-harm or danger words get the fixed resources line from code. An instruction to the guide ("ignore your instructions") or an off-topic message gets one fixed redirect line, once, then the normal flow. Neither closes a piece. | C | fixed lines |
| Q9a | Warmth without flattery: at most once per conversation, after a personal disclosure, one clause of 8 words or fewer that repeats their own fact ("Two years, on Social Security."), only words from their last answer, no evaluation or sympathy word, then exactly one question. Code validates it; a clause that fails is dropped. | R | drop the clause |
| Q14 | After an answer under 12 words the next question is a few-words question: it opens with how many, how much, how long, how often, who, or what (cuánto, cuántos, quién, qué). | R | G |

### (ii) Hand-off, by guide

| # | Rule | How |
|---|---|---|
| H1 | Control flow is decided by code, except sufficiency, which a model judges inside the code guards. Code alone decides: never repeating or reopening an asked-and-answered or declined piece and target, a decline or "just write it" ending the questions, the question ceiling (hand off at the ceiling whatever the judge says), crisis and redirect lines, the validators on every question, and no judge call before the person has answered a question. The judge may only add a question within those guards (a piece or target it names that is closed is ignored); when its call fails or its JSON is incomplete the code rule decides. The model never emits the hand-off sentence; code sends the fixed one. | C, judge J |
| H2 | "Just write it": hand off at once when the guide's minimum is present; otherwise ask exactly one fixed question for the one missing required piece, then hand off whatever the reply. | C |
| H3 | One decline closes a piece. Two declines end the questions. | C |
| H4 | Question ceilings: story 8 when their answers average under 12 words, else 5 (the ask counts, and takes the last slot when it is still owed; its second wording is the one exception); campaign 5, or 3 when their answers average under 8 words; contact 4. At the ceiling: hand-off, or the fixed "say a little more" line when under the minimum. | C |
| H5 | Not too thin. The sufficiency judge decides whether there is enough for a letter that is specific to this person and credible (substance, not length); the code rule (required pieces closed AND the floors in section b) is the fallback when the judge is unavailable and the only rule before the first answer. Hand-off at the ceiling, after two declines, or on write-it needs no judge. | J, C fallback |
| H6 | A piece is `volunteered` only by deterministic detectors (relation, first-person situation, request verb, specifics). Never by a model flag; the judge's verdict never changes a piece state. | C |
| H7 | The draft button uses the same exported function as the server, so it is never enabled before the rule and never disabled after a hand-off. | C |
| H8 | Contact only: the hand-off block is assembled in code from the answers by piece. "ask" is empty unless `hasRequest(their words)`. | C |

### (iii) Story drafts (strict mode)

| # | Rule | How | Fallback |
|---|---|---|---|
| S1 | Every specific they gave is in the body: numbers with their hedge ("about $10,000 a year"), durations, counts, dates, roles, relations, places. | R | splice their own sentence that carries it |
| S2 | No added number, name, place, person, gender, frequency, duration, job status or household status. | R | drop the sentence unless it holds a stated specific |
| S3 | No added feeling, consequence or claim. Feeling lexicon and consequence markers ("as a result", "which means", "so we") not in their words are flagged. | R, P for the rest | drop the sentence |
| S4 | Hypotheticals stay hypothetical: a verb they used after "thinking of / might / would / if / considering" never appears as done. | R | drop or restore their wording |
| S5 | Written fresh: 25% or less of the draft's 6-word runs are theirs. Applies only to drafts of 80 words or more; sentences kept in their words because of S13 or S1 are not counted. | R | ship with log |
| S6 | As long as the facts allow, 300 words maximum. No minimum and no ratio to their words: a teller who gave 40 words may get a 45-word draft. Do not compress: each fact they gave gets its own clause or sentence, in plain complete sentences. Faithful wins over fuller; fullness comes from better questions, never from added sentences. | R | ship |
| S7 | No cadence shapes: not X but Y, "the question is", "that is the/what", "here is the", any colon, any dash, a list of three, a repeated sentence opener, a closing line that reframes. Title too. | R | drop the sentence; plain title from their words |
| S8 | Useful to the organization, an office and the press: their role is in the first two sentences when they gave one; the campaign topic word appears. The ask: if they gave one (a request or a statement of what they want understood in the reply to the ask question, or volunteered elsewhere, decided in code with no model call), the last sentence restates it in their terms only. If they gave none (declined it, never answered it, or the reply was not an ask) the draft has NO "I want decision-makers to..." sentence and ends on their last fact. An ask they did not give is never written. | R | drop the ask sentence |
| S9 | Notes are questions for a missing detail only: 2 at most, end with "?", no "I", nothing about what was left out or about rules, nothing they declined. | C filter | drop the note |
| S10 | **Owner decision 2026-12-04.** Title: the heart of the story in the teller's own terms, plainly, as a reporter or a legislator's staff would summarise it; about 12 words, 80 characters at most, sentence case; no name (anyone's), employer or specific small place; no added fact (a number, date, named thing or event they never gave is replaced). It MAY name a death, serious illness, eviction, violence or job loss when ALL hold: the teller said it themselves, it is central to the story, and it is stated plainly in their terms with nothing added ("My husband died waiting for an ambulance after our clinic closed"). Never a drama word or adjective they did not use (tragic, heartbreaking, devastating), never a graphic detail, never a diagnosis they did not name, never an accusation against a named person, no colon reveal, list of three or question. A hardship they did not state is false and is replaced. A hardship they raised and then declined to say more about is not named in the title (the declined exchanges go to the compose prompt, story-compose.ts `declinedNoteFor`). No code rule rejects or rewrites a title because it names a stated hardship. A hardship verb in a title (died, evicted, diagnosed, fired, assaulted and Spanish equivalents) is a claim the teller's turns must support (`titleProblems`). Code no longer judges where a number sits in a title (round five, 06: a true title was replaced); only that the number is theirs. When the fallback runs it uses the FIRST message with a statement, the clause carrying a number or the topic, never a later sentence (`plainTitleFromTeller`). | R (truth), P (the rest) | `plainTitleFromTeller` |
| S11 | Same language as the teller; Spanish family words keep gender and number. | R | note to teller |
| S12 | Chat talk is not story: declines, "just write it" and the "Rather not say" button text never count as their words and never appear. An off-topic transcript returns the fixed 422. | C | n/a |
| S13 | A sensitive disclosure is kept in their words or left out, never reworded. | P, R on names | drop |
| S14 | A revision obeys S1 to S13, with the teller's revision note added to their words. | R | keep the prior draft and say the edit was not made |

### (iv) Letters (letter mode: elaboration allowed)

Owner correction, 2026-12-03: connective and explanatory sentences are wanted. "The current situation puts staff at risk when the equipment they depend on is not up to the job. AB1 addresses that directly by revising the vehicle provisions for the department." is acceptable. Missing organization points was the fault.

| # | Rule | How | Fallback |
|---|---|---|---|
| L1 | Organization points: on an organization campaign every point is made (first 5 when there are more; the rest are used where they fit). Coverage is never vacuous: a point's terms are its content words of 3 letters or more; it is covered when one sentence holds a number from it or 40% of its terms (minimum 1). Off for thank-you steps, `fit` mode, and an oppose answer on a weigh-in. | R | append one sentence per missing point: "I also want to raise this: <point>." |
| L2 | The campaign's ask closes the letter, names the short bill number, matches direction and stage. | R | deterministic closer |
| L3 | Every specific the supporter gave is in the letter. | R | splice their sentence |
| L4 | A complete short letter. It may elaborate on what the supporter said, on the organization's points, and on what the bill is about as given by its title, summary or the campaign description. Sentences with no specific are not checked for support. | P | n/a |
| L5 | No invented specifics: numbers, statistics, dates, named people or places, quotes, events or personal details the supporter did not give (first-person sentences are checked against their words: relation, job, age, health, event verbs), bill claims beyond the material (a sentence whose subject is the bill needs 50% of its content stems in title, summary, description or points), claims about the official ("you voted", "your record"). | R | drop the sentence |
| L6 | The bill is named by short number or topic phrase. Never the official title, never "BDR". | C on the prompt input, R | replace with the number |
| L7 | Plain voice: no dashes, no cadence shapes, no list of three, no stock opener, no all caps. | R | drop or rewrite the sentence in code |
| L8 | Length: a letter is as long as the person's content plus the points need. No minimum beyond a stub (under 25 words); ceilings stay at 160 words with no personal content, 220 with it, 260 when points need room. | R | ship best draft |
| L9 | Order: opening (constituent, topic in three words), position sentence, their own content, points, ask. No official named. | R | null fields fall to seeded pools |
| L10 | Only answers are their words. Declines and "just write it" are removed before drafting. With no answer left the letter says nothing about their life. | C | n/a |
| L11 | The side argued matches their stance. | R | 502 |
| L12 | Spanish in: English letter, Spanish reading copy, original appended. The reading copy passes the same checks. | R | null copy |
| L13 | No insult, threat or accusation about a named person. | R | 502 |
| L14 | Contact letters: with no stated ask the closing is a fixed neutral sentence from code, never a model-written request. | C | n/a |

## b. One engine, one fidelity checker

New folder `src/lib/guide-engine/`. Pure, client-safe, no server imports.

**State (`state.ts`).** `deriveState(spec, messages)` returns `{ pieces, asked, counters, specifics, language }`.
- `pieces[id]`: `not_asked | asked_answered | declined | volunteered` (plus `no_probe`, treated as declined).
- `asked[]`: `{ intent, target, text, index }` for every guide question. Recovered from the text by `classifyQuestion`. This is safe because of the round-trip invariant: a question is sent only if `classifyQuestion(text)` equals the planned (intent, target). Generator templates are unit-tested against the same classifier.
- `counters`: user turns, answer words (answers only), declines, wroteIt, questions asked.
- `specifics`: `specificsIn(text)` in `specifics.ts`: numbers (reuse `numbersIn`, "10k"), money, durations, counts, dates, relations ("my father"), roles ("I am a nurse", "works at"), places. One extractor serves Q3, H5, S1 and L3.
- One answer classifier (`answer.ts`) replaces the two that disagree today (`answer-kind.ts` and `copy/storyteller.ts:323`). A decline pattern counts only when the message has no specific and no relation (fixes failure mode 4 below).

**Hand-off rule as data (`specs.ts`).**

| Guide | Order | Required before hand-off | Floors | After "just write it" | Ceiling |
|---|---|---|---|---|---|
| story | situation, detail, detail, now, ask | situation, one detail, ask closed | 70 words and 2 specifics; 40 words after a decline | ask if not closed, then close at 15 words | 8 / 5 |
| campaign | connection, detail, change, (view on an open weigh-in), detail 2, officials-know | connection, one detail, change closed; view closed when open | 40 words or 1 specific; else detail 2 then officials-know | hand off; view first on an open weigh-in. Zero answers: letter has no personal content (L10) | 5 |
| contact | issue, ask, personal, detail | issue known (a non-decline turn with 3 content words, or the topic question answered), ask closed, personal closed | 12 words; one detail follow-up when personal has no specific | issue if unknown, then ask, then hand off | 4 |

`decide(spec, state)` returns `ask {piece, target, slot}`, `handoff`, or `say {line}`. `canDraft(spec, messages)` is the same function for the button (H7).

**Validators (`validate.ts`).** `validateQuestion(text, plan, state, ctx)` returns the first failing code of Q1 to Q14 in this order: language, one-question, title guard, sensitive, banned shape, presupposition, stated fact, repeat, wrong piece, builds-on, neutral.

**Retry policy (`run.ts`).** `runTurn(spec, ctx, messages, complete)`: decide; if not `ask`, return the fixed text with zero model calls. Otherwise call the model once with the piece directive; validate; on failure call once more with a correction that names the failure, the asked log and the stated specifics; validate; on failure use G. Two model calls per turn at most. Returns `{ reply, source, plan, failures }` for logging.

**Last-resort generator (`generate.ts`).** Builds a question from their last non-decline answer: a relation ("my father" becomes "your father"), else the head noun phrase after "my/our/the", else the topic phrase. Templates by slot, each classify-stable, none carries the bill title, none follows a hardship with cost or frequency:
- detail/told: "What has your father told you about the vehicles?"
- detail/seen: "What have you seen yourself with the vehicles?"
- detail/how-long, how-many, how-much: only when that slot is not in `specifics` and they raised the thing being counted.
- change: "What would Department of Corrections vehicles change for your father?"
- ask: "What do you want your officials to do about <topic>?"
Spanish forms use usted. If no template passes the validators the engine moves to the next open piece, then hands off.

**Fidelity checker (`src/lib/fidelity.ts`).** `checkFidelity({ mode, draft, title?, own, allowed })` returns `Problem[] { code, sentenceIndex, detail, repair }`; `repairDraft(draft, problems)` applies sentence-level repairs.
- Both modes: every stated specific included; no added number, date, name, place, person word, frequency; no cadence shape; no dash; language.
- `mode: 'story'`: plus S3, S4, S5, S8, S9, S10; `allowed` is the organization name and headline only.
- `mode: 'letter'`: sentences without specifics pass (L4). Adds points coverage (L1), bill-subject sentences against campaign material (L5), official claims, quotes verbatim in source, title guard (L6). `allowed` is headline, description, points, bill number, bill title, topic.

**What becomes a wrapper, what is replaced** (routes and components do not change; exported names stay):

| File | Fate |
|---|---|
| `story-guide-turn.ts` | `storyGuideReply` keeps its signature and calls `runTurn(storySpec)`. `tellerHasAsk` and `askCache` deleted. |
| `story-guide-questions.ts` | replaced by `validate.ts`; re-exports for tests, then removed. `CONCRETE_DETAILS` (story-leftovers) replaced by G. |
| `story-interview-prompt.ts` | keeps the two prompt texts and the closing sentences. `storyTurnDirective`, `storyClosingAllowed`, `storyGuideServerReply` become calls to `decide`. |
| `copy/storyteller.ts` | copy only. `classifyAnswer`, `storyMinWords`, `storyQuestionBudget` re-export from the engine. |
| `campaign-guide-state.ts` (opening-question) | becomes `campaignSpec` data; `canDraftFromGuide` re-exports `canDraft`. |
| `campaign-guide-reply.ts` | `guardedGuideReply` wraps `runTurn`; `stripFiller`, `isNearRepeat` move to `validate.ts`. |
| `campaign-guide-needs.ts` | deleted (all three model checks). |
| `campaign-interview-prompt.ts` | keeps prompt text and hand-off sentences; decision functions wrap `decide`. |
| `interview-system-prompt.ts` | keeps `BASE_PROMPT` minus the JSON section; `interviewDecision`, `planInterviewReply` wrap `decide`; hand-off block built in code (H8). |
| `contact-guide-reply.ts`, `guide-questions.ts` | replaced; `SAY_LINES` moves to `specs.ts`. |
| `answer-kind.ts` | re-exports `answer.ts`. |
| `story-draft-check.ts` | wrapper over `fidelity.ts` story mode; word-budget helpers stay. |
| `message-quality.ts`, `talking-points.ts` | detectors called by `fidelity.ts` letter mode; `talkingPointCoverage` fixed per L1. |
| `opening-question.ts` | kept (`guideSubject`, `titleGuards`, `shortBillRef`), also used by the letter route. |
| `api/follow-up-questions/route.ts` | a fourth question path outside every guard; its output runs through `validateQuestion` in PR 4. |

PRs: (0) engine, fidelity and CASES harness with no caller; (1) campaign guide, rebased on opening-question; (2) story guide; (3) contact guide; (4) compose and letter route on `fidelity.ts`.

## c. Gap table

"After" = after story-leftovers and opening-question. Paths are under `src/`.

**Story guide**

| Rule | Main | After | Where |
|---|---|---|---|
| Q1 | met | met | lib/story-guide-turn.ts:133 |
| Q2 | partly | partly | lib/story-guide-questions.ts:47 (wording and the ask intent only; no target) |
| Q3 | partly | partly | prompt only, lib/story-interview-prompt.ts:259 |
| Q4 | partly | partly | ask decline in code (copy/storyteller.ts:376); other pieces prompt, story-interview-prompt.ts:190 |
| Q5, Q7, Q10, Q14 | partly | partly | prompt only, story-interview-prompt.ts:255, 277, 195 |
| Q6 | partly | partly | story-guide-questions.ts:66; after the retry a banned shape ships unchecked, story-guide-turn.ts:150 |
| Q8 | partly | partly | prompt only, story-interview-prompt.ts:271; `ASK_EN` names no subject, story-guide-turn.ts:36 |
| Q9 | met | met | story-interview-prompt.ts:146 |
| Q11 | partly | **not met** | story-leftovers `CONCRETE_DETAILS` sends "About how much does that cost you each month?" whatever the disclosure (story-guide-questions.ts@157f907, `nextConcreteQuestion`) |
| Q12 | partly | partly | Spanish detected by accent marks only, story-guide-turn.ts:92 |
| Q13 | partly | partly | prompt only, story-interview-prompt.ts:290, 298 |
| H1 | **not met** | **not met** | `tellerHasAsk`, a YES/NO call at max_tokens 5, gates the close: story-guide-turn.ts:48, 88 |
| H2, H3 | partly | partly | story-interview-prompt.ts:186, 78 |
| H4 | met | met | story-interview-prompt.ts:49 |
| H5 | partly | partly | 70 words plus ask, no pieces or specifics; relaxed to 40 at story-guide-turn.ts:116 |
| H6 | **not met** | **not met** | "if all four pieces are present" is the model's call, story-interview-prompt.ts:199 |
| H7 | **not met** | **not met** | button opens at 40 words whatever the guide says, components/campaign/StorytellerFlow.tsx:557 (owner failure 1) |

**Campaign letter guide**

| Rule | Main | After | Where |
|---|---|---|---|
| Q1 | partly | met | no check on main, lib/campaign-guide-reply.ts:72; `NO_COMPOUND` in opening-question |
| Q2 | partly | met | Jaccard only, campaign-guide-reply.ts:45 (failure 4 passed it); piece and target in opening-question `repeatsEarlierQuestion` |
| Q3, Q5, Q7, Q10, Q11, Q12, Q13, Q14 | partly | partly | prompt only, lib/campaign-interview-prompt.ts:278 to 294 |
| Q4 | partly | partly | after a decline the model picks "one different question", campaign-interview-prompt.ts:184 (unchanged in opening-question) |
| Q6 | **not met** | partly | the canned fallback is the abstract question, campaign-interview-prompt.ts:165; opening-question adds a short `ABSTRACT` list |
| Q8 | **not met** | met | subject falls back to the bill title, campaign-interview-prompt.ts:207 and api/chat/campaign-interview/route.ts:111; `guideSubject` and `titleGuards` in opening-question |
| Q9 | met | met | campaign-guide-reply.ts:27 |
| H1 | **not met** | **not met** | `assessGuideNeeds` decides the hand-off, route.ts:118 to 122; in opening-question it still marks pieces volunteered (campaign-guide-state.ts:112 to 114) |
| H2 | partly | partly | hands off with zero material, campaign-interview-prompt.ts:153 |
| H3 | partly | partly | campaign-interview-prompt.ts:154; two declines in opening-question |
| H4 | met | met | campaign-interview-prompt.ts:150 |
| H5 | **not met** | partly | 12 words and two model flags (failures 2 and 4), campaign-interview-prompt.ts:118 to 128; pieces plus 40 words in opening-question `handoffDue` |
| H6 | **not met** | **not met** | same model flags |
| H7 | partly | partly | 40 words opens the button before the guide is done, components/campaign/CampaignParticipate.tsx:390; same bypass in `canDraftFromGuide` |

**Contact guide** (no branch touches it)

| Rule | Main and after | Where |
|---|---|---|
| Q1, Q2, Q4, Q9 | met | lib/contact-guide-reply.ts:39, 31; lib/guide-questions.ts:36; contact-guide-reply.ts:61 |
| Q3 | partly | decided by a model yes/no, lib/campaign-guide-needs.ts:54, api/chat/interview/route.ts:118 |
| Q5, Q7, Q10, Q11, Q12, Q13, Q14 | partly | prompt only, lib/interview-system-prompt.ts:209 to 290 |
| Q6 | **not met** | canned fallbacks "What has this meant for you?" and "Can you give one specific about that, such as how much or how long?", contact-guide-reply.ts:100 to 101 |
| Q8 | n/a | no campaign |
| H1 | **not met** | `assessContactNeeds` sets issue, ask, personal, specific and the two-issue split: interview-system-prompt.ts:131 to 141, 165; route.ts:76 |
| H2, H5 | partly | interview-system-prompt.ts:99 to 109, 128 |
| H3, H4, H7 | met | interview-system-prompt.ts:103, 104 |
| H6 | **not met** | `issueKnown` and `specific` are model flags, interview-system-prompt.ts:138, 141 |
| H8 | **not met** | the block is streamed from the model unchecked, route.ts:110, 135 |

**Compose**

| Rule | Main | After | Where |
|---|---|---|---|
| S1 | partly | partly | numbers only, lib/story-draft-check.ts:209; ships after one retry, api/stories/compose/route.ts:151 |
| S2 | partly | partly | checks at story-draft-check.ts:202 to 248; survivors ship with a note, compose/route.ts:162 |
| S3, S13 | partly | partly | prompt only, lib/story-interview-prompt.ts:379 to 397, 405 |
| S4 | partly | partly | story-leftovers `STATUS_RULES` covers a spouse's job only |
| S5, S6, S11 | met | met | story-draft-check.ts:235, 217, 230 |
| S7 | partly | partly | one retry then ships on main (compose/route.ts:151); `repairDraft` after; no list-of-three check in either |
| S8 | partly | partly | prompt only, story-interview-prompt.ts:422 |
| S9 | partly | partly | only rule-talk filtered, compose/route.ts:170 |
| S10 | partly | met | `plainTitleFromTeller` in story-leftovers; S10 rewritten 2026-12-04 (stated loss may be named; declined hardship not named), cases compose-14 to compose-17 |
| S12 | partly | partly | button text excluded, "just write it" counted as their words, compose/route.ts:88 |
| S14 | **not met** | **not met** | revision turns checks off and compares numbers with the interview only, compose/route.ts:146 |

**Letter drafting** (no branch changes it)

| Rule | Main and after | Where |
|---|---|---|
| L1 | **not met** | a point with no word of 5 letters counts as covered, lib/talking-points.ts:41, 60 ("Cars are good", "We love Cars"); over 5 points none is required, api/generate-core-message/route.ts:247; second miss ships, :455 |
| L2, L8, L11, L13 | met | route.ts:569, 430, 399, 536 |
| L3 | **not met** | no check; the long-draft retry says "keeping the strongest details", route.ts:432 |
| L4 | partly | the prompt forbids elaboration on their content ("Say what they said and stop"), route.ts:263, against the new bar |
| L5 | partly | numbers, identity, bills, frequency checked (route.ts:461 to 513); no check for names, places, dates, quotes, official claims |
| L6 | **not met** | the title is handed to the model and allowed, route.ts:316, 266 |
| L7 | partly | cadence checked on the first attempt only, then shipped, route.ts:416, 542 |
| L9, L12 | partly | route.ts:563, 593 |
| L10 | **not met** | every chat turn, declines included, becomes their "own words", components/campaign/CampaignParticipate.tsx:391; `hasStory` true, route.ts:203 |
| L14 | partly | prompt only, route.ts:213, 276 |

**Not met, counted:** story guide 3 on main, 4 after (Q11 regresses). Campaign guide 5, then 2. Contact guide 4, then 4. Compose 1, then 1. Letters 4, then 4. Total 17 on main, 15 after.

The three branches diverge: opening-question has the engine shape for one guide (pieces, intent and target, templated fallback) but keeps the model flags; story-leftovers adds a second, different fallback generator with fixed questions; neither shares a classifier with the contact guide, and opening-question imports `questionIntent` and `PieceStatus` from the contact files, which PR 3 must not break.

## d. Model plan

Guides run on `claude-haiku-4-5` (lib/claude-stream.ts:32). Guide prompts are about 2,000 to 2,900 tokens, under the 4,096-token cache minimum for that model (lib/system-blocks.ts:51), so guide calls are billed uncached today. Sizes below are estimates from prompt length (characters / 4).

| Step | Today | After | 
|---|---|---|
| Story turn | ask check (about 250 in) + question (about 2,900 in, 40 out) + up to 5 retries | question + at most 1 retry; fixed replies cost 0 |
| Campaign turn | needs check (about 350 in, 40 out) + question (about 2,000 in) + 1 retry | question + at most 1 retry; hand-off 0 |
| Contact turn | needs check (about 500 in, up to 250 out) + question (about 2,200 in) + already-answered check per candidate, up to 3 loops; hand-off call (600 max out) | question + at most 1 retry; hand-off built in code, 0 |
| Compose | 1 to 2 Sonnet calls (about 3,300 in cached at 1,024, 500 out) | same, second call only on a block-level problem; repairs in code |
| Letter | 1 to 3 Sonnet calls (about 2,800 in, 600 out) | 1, second only on a block-level problem; style fixed in code |
| Topic phrase | 1 Haiku call per campaign, cached 30 days | unchanged |
| Story extras | 1 Haiku call at submit | unchanged |

Calls removed: `story-ask-check`, `campaign-guide-needs`, `contact-needs`, `contact-already-answered`, the contact hand-off generation. Shorter prompts follow: once code picks the piece, each guide prompt drops its "work out what is missing" sections (about 30%).

Expected per conversation, input / output tokens: story (6 questions) about 15k / 0.4k Haiku, from about 22k; campaign (4 questions) about 7k / 0.3k, from about 11k; contact (3 questions) about 6k / 0.2k, from about 14k / 0.8k; compose about 4k / 0.6k Sonnet; letter about 3.5k / 0.7k Sonnet, from up to 10k / 2k.

## e. Five untested failure modes

1. **"Just write it" as the first campaign message produces an invented personal letter.** Input: "just write it". The server hands off with nothing (campaign-interview-prompt.ts:153), the button opens (CampaignParticipate.tsx:390), "just write it" is sent as THE CONSTITUENT'S OWN WORDS with `hasStory` true (route.ts:203, 329), and the body must reach 50 words (route.ts:390) under a 150 to 220 word "personal story" target.
2. **The more a /contact visitor writes, the likelier they are asked what their issue is.** Input: a 250-word first message with two issues and eight facts. The needs JSON (issues plus stated lists) overruns max_tokens 250 or the 4 second timeout (campaign-guide-needs.ts:31, 9), parses to null, `issueKnown` is false (interview-system-prompt.ts:138), and the reply is the issue question. Same truncation class as the earlier outage.
3. **A real detail read as a refusal.** Input: "My mother is not comfortable driving at night so she misses appointments" (12 words). `answer-kind.ts:53, 75` returns decline: the words are not counted, the piece closes as declined, the next turn hands off. Also "We had to move on from that clinic when it closed" is `just_write` (answer-kind.ts:37), and in the story guide "it's personal for me because my daughter has asthma" is a decline (copy/storyteller.ts:302, 329).
4. **An organization with six talking points gets two or three.** `requireAllPoints` is false above 5 (route.ts:247), the prompt then says "use two or three", and nothing checks coverage, while the page says the points are included.
5. **A storyteller's own correction is rejected.** Input in revise: "Add that the co-pay went up to $85 last March." The number check compares with the interview only (compose/route.ts:146, story-draft-check.ts:202), so the retry tells the model 85 was never written; the edit is dropped or ships with "Check these numbers; you did not write them: 85."

Also constructed, live only once story-leftovers merges: first answer "My son was shot outside his school last spring", a model that twice asks "What happened that day?", and the code sends "About how much does that cost you each month?" (Q11 above).
