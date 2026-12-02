-- Every message to a local official has failed since the table was created.
--
-- messages_legislator_level_check allowed only 'federal', 'state' and NULL.
-- The app has routed to local officials for months: issue-jurisdiction.ts
-- carries a 'local' GovLevel, the contact flow selects city council members
-- and planning commissioners, and the Seneca Hills rezoning campaign exists
-- to reach the Reno Planning Commission. Every one of those sends reached
-- the insert and died there on a 500.
--
-- Proof: 203 federal rows, 944 state rows, 0 local rows, ever. The ten
-- `insert_failed` rows in send_refusals are all that campaign, all local
-- ids ('fixed:seneca-hills-rezoning:ward3pc@reno.gov'). Those are only the
-- attempts since 2026-11-06, which is when send_refusals started recording;
-- everything before that failed with no trace at all.
--
-- The constraint was never in a migration, so it predates this directory or
-- was added from the dashboard. Drop it by name and restate it to match
-- GovLevel in src/lib/issue-jurisdiction.ts. NULL stays legal: 21 existing
-- rows carry it and the column has no NOT NULL.

alter table public.messages
  drop constraint if exists messages_legislator_level_check;

alter table public.messages
  add constraint messages_legislator_level_check
  check (legislator_level is null or legislator_level in ('federal', 'state', 'local'));
