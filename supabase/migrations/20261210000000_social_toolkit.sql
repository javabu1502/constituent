-- Social toolkit: an organization can let supporters draft a post or a short
-- video script from the campaign's talking points and their own reason.
-- Off by default, so no existing campaign changes.
alter table public.campaigns
  add column if not exists social_toolkit boolean not null default false,
  add column if not exists social_tag text,
  add column if not exists social_draft_count integer not null default 0,
  add column if not exists social_share_count integer not null default 0;

alter table public.campaigns
  drop constraint if exists campaigns_social_tag_length;
alter table public.campaigns
  add constraint campaigns_social_tag_length check (social_tag is null or char_length(social_tag) <= 60);

-- One counter bump per draft written or share button pressed. Server only.
create or replace function public.increment_campaign_social_count(campaign_uuid uuid, which text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if which = 'draft' then
    update public.campaigns set social_draft_count = social_draft_count + 1 where id = campaign_uuid;
  elsif which = 'share' then
    update public.campaigns set social_share_count = social_share_count + 1 where id = campaign_uuid;
  end if;
end;
$$;

revoke execute on function public.increment_campaign_social_count(uuid, text) from public, anon, authenticated;
grant execute on function public.increment_campaign_social_count(uuid, text) to service_role;
