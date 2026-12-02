-- Close direct client writes to profiles and campaigns, and direct client
-- calls to the counter and queue functions. (Security audit, 2026-12-02.)
--
-- profiles: the "update their own profile" policy did not limit columns, so
-- any signed-in user could PATCH /rest/v1/profiles and set
-- account_type = 'organization' on themselves, which unlocks the org
-- dashboard and CAPTCHA-free campaign sends.
--
-- campaigns: creators could INSERT/UPDATE their own rows directly, including
-- is_official, status and approval_status, which put attacker-written
-- campaigns on the homepage.
--
-- Functions: the SECURITY DEFINER counters (and the queue claims) were
-- callable by anon, so anyone could inflate a campaign's action and stance
-- counts that orgs show to legislators.
--
-- Every app write to these tables and every one of these RPCs already goes
-- through the service-role client (createAdminClient), which this does not
-- touch. Reads are unaffected.

drop policy if exists "Users can insert their own profile" on public.profiles;
drop policy if exists "Users can update their own profile" on public.profiles;
revoke insert, update, delete on public.profiles from anon, authenticated;

drop policy if exists "Allow authenticated users to create campaigns" on public.campaigns;
drop policy if exists "Allow creators to update own campaigns" on public.campaigns;
do $$
declare p record;
begin
  for p in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'campaigns' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  loop
    execute format('drop policy if exists %I on public.campaigns', p.policyname);
  end loop;
end $$;
revoke insert, update, delete on public.campaigns from anon, authenticated;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'increment_campaign_action_count',
        'increment_campaign_stance_count',
        'increment_campaign_story_count',
        'decrement_campaign_story_count',
        'claim_cwc_send_jobs',
        'claim_webform_send_jobs',
        'allocate_rate_permit',
        'transfer_org_ownership'
      )
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
