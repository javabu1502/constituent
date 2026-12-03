-- A campaign can be a container: campaign_type 'topic' holds actions as child
-- rows and has no letter, story or signing flow of its own. Existing rows are
-- not rewritten.
--
-- Rollback (run in this order):
--   update public.campaigns set campaign_type = 'advocacy' where campaign_type = 'topic';
--   alter table public.campaigns drop constraint if exists topic_is_top_level;
--   alter table public.campaigns drop constraint if exists campaigns_campaign_type_check;
--   alter table public.campaigns add constraint campaigns_campaign_type_check
--     check (campaign_type in ('advocacy', 'storytelling', 'signon'));

alter table public.campaigns drop constraint if exists campaigns_campaign_type_check;
alter table public.campaigns add constraint campaigns_campaign_type_check
  check (campaign_type in ('advocacy', 'storytelling', 'signon', 'topic'));

alter table public.campaigns drop constraint if exists topic_is_top_level;
alter table public.campaigns add constraint topic_is_top_level
  check (campaign_type <> 'topic' or parent_campaign_id is null);

comment on column public.campaigns.parent_campaign_id is
  'Set on actions: the campaign this action belongs to. One level only (enforced in the API).';
