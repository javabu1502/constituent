# Local officials data

Hand-verified rosters of elected county commissions, city councils, and school
boards, one file per state (`nv.json`, `wi.json`). District maps live in
`<state>-boundaries/`. Google's Civic Information
representatives endpoint shut down in April 2025, so this file IS the source.

Resolution (`src/lib/local-officials.ts`): the Census geocoder returns the
address's county (5-digit FIPS), incorporated place (7-digit GEOID; absent for
unincorporated areas, where the county commission is the local government) and
unified school district (7-digit GEOID). Each body here carries the matching
`geoid`; every seat of a matching body is returned (at-large v1, no ward
precision yet).

Seat fields: `name`, `title`, `district` (label as the body uses it), `party`
(null when nonpartisan), `email` (individual; `emailIsShared: true` when it is
the body's inbox), `contactFormUrl`, `phone`, `website`, `photoUrl`, `termEnd`,
`sourceUrl`, `verifiedAt` (YYYY-MM-DD), `unverified` (true = name known, not
confirmed on an official page this cycle; still shown, never emailed).

How each body's list is built, and when winners take office, is in `recipes/<state>.yaml`; the refresh procedure is in `docs/local-rosters.md`, and `npx tsx scripts/local-roster-check.ts` lists stale bodies.

Refresh after every general election (next: November 3, 2026; new terms start
January 2027) and on resignations/appointments. Never invent an email.

Wisconsin (`wi.json`, built 2026-12-07): the 10 largest cities, each with its
county board and main school district (30 bodies, 507 seats). Every other WI
address gets no local officials. Most district maps come from the state's
LTSB statewide ward and supervisory-district layers (July 2026). WI local
terms end in April after the spring election (next: April 6, 2027), so
refresh in April. Waukesha County's executive is an interim appointee until
the Dec 15, 2026 special election. Racine Unified is elected by district
but has no published map, so all nine seats are shown.
