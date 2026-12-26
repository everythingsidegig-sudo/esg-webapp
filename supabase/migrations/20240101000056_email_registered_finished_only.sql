-- Sign-up said "This email is already registered" to someone who had only asked for a verification code and never
-- typed it. Cause: sending a code creates the login in Supabase straight away, and email_registered() counted any
-- login at all. It now answers true only for an account that FINISHED setting up (profile completed). Someone who
-- stopped part way, before or after confirming the email, can start again with the same address: a new code is sent
-- and they continue where they left off. Nothing else changes: the function still only returns yes or no.
begin;

create or replace function public.email_registered(p_email text) returns boolean
language sql security definer set search_path = '' stable as $$
  select exists (
    select 1
    from auth.users u
    join public.profiles p on p.id = u.id
    where lower(u.email) = lower(p_email) and p.onboarding_completed_at is not null
  );
$$;
revoke execute on function public.email_registered(text) from public, authenticated;
grant execute on function public.email_registered(text) to anon, authenticated;

commit;
