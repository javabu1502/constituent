# Local rosters: how they are built and kept current

Local officials (city councils, county boards, school boards) are hand-built. No free service lists them since Google's Civic Information endpoint shut down in April 2025. Each state has three files:

| File | What it holds |
| --- | --- |
| `src/data/local/<state>.json` | The roster: every body and every seat, with each seat's source page and the date it was verified. The app reads this. |
| `src/data/local/recipes/<state>.yaml` | How each body's list is built, plus the state's calendar of when election winners take office. |
| `src/data/local/<state>-boundaries/` | District maps, for bodies elected by district. |

`npx tsx scripts/local-roster-check.ts` says which bodies are stale (winners have taken office since the seats were verified) and which have an election or seating in the next 60 days. A weekly GitHub job runs it and opens an issue while anything is stale.

## Refreshing a body

1. **Read its recipe.** It says where the roster lives, how many seats to expect, how seats are elected, how members are contacted, and its oddities.
2. **Open the roster page** in a real browser. Several sites build the list in JavaScript, and a plain fetch sees an empty page. Do not use a site that blocks automated browsers; note it in `quirks` and ask a person to read it.
3. **For each seat, read from the official page:** name, title, district, email, phone, contact form, term end. Then set `sourceUrl` and set `verifiedAt` to today. If the email is on a different official page, such as a contact page, record that page too.
   - A seat whose term was up at the last election, with no new term on the page, keeps its old `verifiedAt`. The page may not be updated, and the check should keep asking.
   - Apply a refresh with `npx tsx scripts/apply-local-refresh.ts <state> <dir>`. It loads every source page itself and refuses a body when a name or an email is not on it.
4. **Never invent an email.**
   - If the page shows none, leave `email` null and use the contact form.
   - If the only address is the body's own inbox, set `emailIsShared: true`.
   - If you know a name but cannot confirm it on an official page, keep the seat with `unverified: true`. It is shown but never emailed.
5. **Check before you finish:**
   - the seat count matches `seats_expected`, or the recipe explains why it changed
   - every name appears on its `sourceUrl`
   - every email appears on an official page
6. **Update the recipe in the same change** if anything about how the list is built has changed: a new URL, a new seat count, a new oddity.
7. **Run the check and the tests.** `scripts/local-roster-check.ts` should no longer list the body. `npm test` must pass.
8. **Open a PR** listing who changed in each body. A person approves it. Rosters decide where letters go.

## Building a new body

1. **Pick bodies in order of population:** cities, their counties, their main school districts. The Census lists every place, county and school district with its GEOID; the app matches an address to a body by that GEOID.
2. **Write the recipe first:**
   - `name`, `type`, `geoid`, `roster_url`, `seats_expected`
   - `seat_rule`, meaning how seats are elected
   - `contact`, meaning how members are reached
   - `quirks`
3. **Build the seats** as in steps 2 to 5 above.
4. **Add a district map** if seats are elected by district. Use the city's, county's or state's published ward layer, simplified, and record its source in `map_source`. If no map is published, say so in `quirks`; every seat is then shown to every address in the body.
5. **New state:** add its calendar to the recipe file, and add its code to `LOCAL_ROSTER_STATES` in `src/lib/local-coverage.ts`.

## The calendar

Each entry is one election and, for each body type, the day winners take office, with a confidence:

- **confirmed:** read from an official source. Record which one in `note`.
- **observed:** we saw the turnover had happened by that date.
- **to-verify:** a reasonable reading of state law, not yet confirmed. The check treats it as real. Confirm it the first time it matters, and change it to confirmed.

A body type with no seating date uses the election date, so a refresh comes due as soon as the votes are in. A body-specific election, such as a special election for one seat, goes in that body's `extra_turnovers`.
