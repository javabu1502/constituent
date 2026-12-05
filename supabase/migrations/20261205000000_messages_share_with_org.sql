-- Letters sent through an organization's campaign can be read by that
-- organization only when the sender was shown the disclosure and did not
-- opt out. Every letter sent before this ships was sent under the old
-- promise, so the default is false and existing rows stay hidden.
alter table public.messages
  add column if not exists share_with_org boolean not null default false;

comment on column public.messages.share_with_org is
  'True when the sender saw the disclosure on an organization campaign and did not opt out. Organizations read the letter text only when true.';
