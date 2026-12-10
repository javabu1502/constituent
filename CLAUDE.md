# My Democracy

Live at https://www.mydemocracy.app. Paying organizations and real supporters use it, so nothing ships without the owner's yes.

## Start of every session

1. Read `PROGRESS.md`: what is live, what is open, what is waiting on the owner, what is next.
2. Run `git log --oneline -15` and `gh pr list`. If they disagree with `PROGRESS.md`, they win; fix the file.
3. Run `scripts/init.sh`. It starts the local server with the right keys and drafts one letter. If it fails, fix that before anything else.
4. Read `docs/feature-list.json` when the work touches a behavior on it.

## End of every session

1. Run `npx tsx scripts/feature-check.ts` if app code changed. It rewrites the pass flags from what really ran.
2. Rewrite `PROGRESS.md` to the state you are leaving. It is a snapshot of now. History lives in git.
3. Leave no half-finished work on `main`. Unmerged work sits on a named branch with a PR that says what is and is not verified.

## Rules that have each cost something

- A deploy is checked by status code, with `npx tsx scripts/canary.ts`. A page that returns 500 still has a title.
- `gh pr merge` only after `gh pr checks` passes, in the same command with `&&`. Never filter type-check output.
- A feature's `passes` flag changes only through `scripts/feature-check.ts`, or by hand with evidence and a date for a manual check. Never edit a feature's description or steps to make it pass.
- Merges, database changes and anything in `src/lib/cwc` need the owner's explicit yes each time.
- Product copy: no em dashes, flat sentences, written for the end user. Nothing about how it was built.
- Every campaign is framed neutrally. Every talking point goes into every campaign letter word for word.

## Commands

| What | Command |
| --- | --- |
| Local server plus one-letter smoke test | `scripts/init.sh` (`--no-smoke`, `--stop`, `PORT=3130`) |
| Feature checks (about 40 cents of model calls) | `npx tsx scripts/feature-check.ts` or `npm run features` |
| Unit tests | `npm test` |
| Types | `npx tsc --noEmit` |
| Production check | `npx tsx scripts/canary.ts` |
