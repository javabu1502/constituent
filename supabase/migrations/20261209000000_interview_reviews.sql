-- Answers a person chose to let My Democracy keep, to check that letters match
-- what people said. Main website letters only: never a campaign run by an
-- organization, never a story. Kept one month, then deleted (Jared, 2026-12-08).
create table if not exists public.interview_reviews (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  user_id uuid references auth.users(id) on delete cascade,
  language text not null default 'en',
  transcript jsonb not null,
  letter_body text not null
);
create index if not exists interview_reviews_expires_at_idx on public.interview_reviews (expires_at);

-- Service role only. No policy is added, so the anon and signed-in keys read and write nothing.
alter table public.interview_reviews enable row level security;
revoke all on public.interview_reviews from anon, authenticated;
