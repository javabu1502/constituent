# Progress

Snapshot as of 2026-12-10. Rewrite this file at the end of each session. If it disagrees with `git log` or `gh pr list`, they win.

## Live

- `main` is deployed. Production check on 2026-12-10: all 7 pages return 200, House and Senate payloads build, 100 Senate seats filled. The send path was not checked: `CANARY_SECRET` exists in Vercel but is not in the local `.env.local` (pull it with `vercel env pull`).
- Congress delivery: 52 senators by direct delivery, 38 by web form. The House goes by direct delivery.
- Feature list: 30 of 30 automated checks pass locally. 18 features have no automated check (see `docs/feature-list.json`).

## Open pull requests

| PR | What | Waiting on |
| --- | --- | --- |
| #151 (draft) | Rewrite of the "How your letter is written" page and one section of the privacy page | Owner reads the preview, then "merge 151" |
| #102 (draft) | Federal gate decided on the server | Owner's yes |
| #6 | State legislator email delivery, staged since August | Owner decision: finish or close |
| 8 dependency PRs | Version bumps | Not reviewed |

## Next, in order

1. **Ohio Senate seat.** The Husted override ends 2026-12-15 and the seat has no route after that. Dated.
2. Senate web forms: repair Durbin (IL, form loads late), re-check Hern (OK, page not found). Lee (UT) has a bot check and cannot be filed automatically. Husted (OH) took his form down.
3. Phone scripts: the letter screen offers "Make a phone call", but the main writing path has no phone branch. Confirm in the running app (feature F-09), then fix or remove the choice.
4. Feature list: add checks for state and local routing (F-11, F-12) and a signed-in test account for the organization features (F-34 to F-38).

## Known gaps

- Privacy page: one line says "the two" exceptions where another lists three; an earlier line says the official's party is used to tailor the message. Outside the section #151 corrects.
- Letter quality: in the 2026-12-10 round one letter of five passed the grader. Short answers give short letters with no town or job. The grader also reads the word-for-word talking points as pasted; that is the owner's decision and stays.
- No local officials outside Nevada and Wisconsin.
- Wisconsin rosters need a refresh after the Waukesha executive special election (2026-12-15) and the spring election (2027-04-06).

## Waiting on the owner

- A signed-in test organization account for automated checks.
