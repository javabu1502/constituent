-- CWC message integrity (House CWC standards § A.12, § A.9).
--
-- 1. Duplicates. The queue only knew a message by a key built from the
--    letter's exact text, so a person who changed one word and pressed send
--    again reached the same office twice. Each row now records who sent it
--    (a hash of the email, never the email itself) and which campaign it
--    belongs to, so the enqueue path can refuse a second letter to the same
--    office for the same campaign, and a near-identical letter outside a
--    campaign within seven days.
--
-- 2. A per-office stop. An office that asks us to stop, or that we need to
--    stop for any reason, is listed here and the drainer leaves its letters
--    queued until it is removed.

alter table public.cwc_send_queue
  add column if not exists sender_hash text,
  add column if not exists campaign_ref text;

comment on column public.cwc_send_queue.sender_hash is
  'sha256 hex of the lower-cased sender email. Used only to find a repeat letter to the same office.';
comment on column public.cwc_send_queue.campaign_ref is
  'campaigns.id of the campaign this letter belongs to; null for a letter written outside a campaign.';

create index if not exists cwc_send_queue_sender_office_idx
  on public.cwc_send_queue (sender_hash, office_code, environment);

-- Backfill so letters already sent count toward the rule.
update public.cwc_send_queue q
set sender_hash = encode(sha256(convert_to(lower(trim(q.delivery #>> '{constituent,email}')), 'UTF8')), 'hex')
where q.sender_hash is null
  and coalesce(q.delivery #>> '{constituent,email}', '') <> '';

update public.cwc_send_queue q
set campaign_ref = m.campaign_id::text
from public.messages m
where q.campaign_ref is null
  and m.campaign_id is not null
  and m.id::text = q.delivery ->> 'messageId';

create table if not exists public.cwc_office_pause (
  office_code text primary key,
  reason text not null,
  paused_by text,
  paused_at timestamptz not null default now()
);

comment on table public.cwc_office_pause is
  'Offices we must not deliver to right now. The drainer leaves their letters queued. Remove the row to resume.';

alter table public.cwc_office_pause enable row level security;
-- No policies: only the service role reads or writes this table.
