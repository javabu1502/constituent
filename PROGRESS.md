# Progress

Snapshot as of 2026-12-11. Rewrite this file at the end of each session. If it disagrees with `git log` or `gh pr list`, they win.

## Live

- `main` is deployed. Production check on 2026-12-10: all 7 pages return 200, House and Senate payloads build, 100 Senate seats filled. The send path was not checked: `CANARY_SECRET` exists in Vercel but is not in the local `.env.local` (pull it with `vercel env pull`).
- Congress delivery: 52 senators by direct delivery, 38 by web form. The House goes by direct delivery.
- Feature list: 30 of 30 automated checks pass locally. 18 features have no automated check (see `docs/feature-list.json`).

## Open pull requests

| PR | What | Waiting on |
| --- | --- | --- |
| #153 | Ohio: seat Sherrod Brown from 2026-12-16 | Owner's "merge 153" before 2026-12-16 |
| #102 (draft) | Federal gate decided on the server | Owner's yes |
| #6 | State legislator email delivery, staged since August | Owner decision: finish or close |
| 8 dependency PRs | Version bumps | Not reviewed |

## Senate delivery (checked 2026-12-11)

90 of 100 senators have an automated route: 52 by direct delivery, 38 by web form. The other 10, and why:

| Senator | Why there is no automated route |
| --- | --- |
| Durbin (IL) | The page leaves the form out for an automated browser and loads a bot-protection script. Not to be worked around. |
| Lee (UT) | Bot check on the form. |
| Hern (OK) | New Senate site is still a placeholder template with no contact page. Re-check weekly. |
| Husted (OH) | Leaves 2026-12-15; replaced by Brown in #153. Brown has no site or form yet, so his letters get the Capitol switchboard phone. |
| Boozman (AR), McConnell (KY), Kennedy (LA), Tillis (NC), Reed (RI), Blackburn (TN) | reCAPTCHA on the form. `src/data/senate-challenge-offices.json` has a flow where the person solves the office's own check on our page; it is built but not wired in. Wiring it changes delivery and needs the owner's yes. |

## Next, in order

1. Merge #153 before 2026-12-16, then confirm Ohio shows Moreno and Brown on 12-16.
2. Nevada local roster: 258 of 272 seats were last verified 2026-09-28, before the November election; new terms start in January.
3. Phone scripts: the letter screen offers "Make a phone call", but the main writing path has no phone branch. Confirm in the running app (feature F-09), then fix or remove the choice.
4. Owner decision: wire the reCAPTCHA flow for the six offices above.
5. Feature list: add checks for state and local routing (F-11, F-12) and a signed-in test account for the organization features (F-34 to F-38).

## Known gaps

- Privacy page: one line says "the two" exceptions where another lists three; an earlier line says the official's party is used to tailor the message. Outside the section #151 corrects.
- Letter quality: in the 2026-12-10 round one letter of five passed the grader. Short answers give short letters with no town or job. The grader also reads the word-for-word talking points as pasted; that is the owner's decision and stays.
- No local officials outside Nevada and Wisconsin.
- Wisconsin rosters need a refresh after the Waukesha executive special election (2026-12-15) and the spring election (2027-04-06).

## Waiting on the owner

- A signed-in test organization account for automated checks.
