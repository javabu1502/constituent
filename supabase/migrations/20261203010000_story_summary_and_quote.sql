-- A short neutral summary and one pull quote for each story, so an
-- organization can paste them into an email to an office or a reporter.
--
-- Both are written for the organization and shown to the storyteller to edit
-- or remove before they consent, so they are stored with the story and read
-- exactly like it: through the service-role client, and by an authenticated
-- user only for their own rows ("Users can view own stories" is a row policy,
-- so the new columns inherit it). Anonymous visitors have no policy on this
-- table and read neither. Additive only: no backfill, no constraint, no new
-- policy or grant.
--
-- Rollback:
--   alter table public.stories drop column if exists summary, drop column if exists pull_quote;

alter table public.stories
  add column if not exists summary text,
  add column if not exists pull_quote text;

comment on column public.stories.summary is
  'One or two neutral third-person sentences for the organization, up to 400 characters. Shown to and editable by the storyteller before submit. NULL when none.';
comment on column public.stories.pull_quote is
  'One line in the storyteller''s own words, up to 300 characters. Shown to and editable by the storyteller before submit. NULL when none.';
