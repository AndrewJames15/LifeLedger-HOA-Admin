-- TRUSTED SETUP EXAMPLE ONLY. Run manually as a database administrator
-- after the HOA migrations, using Supabase SQL Editor in a test project first.
-- Replace the example email. Keep the village name as recorded in the registry.
-- The first admin MUST have already created and confirmed a Supabase Auth account.
do $$
declare
  v_admin uuid;
  v_hoa uuid;
begin
  select id into v_admin from auth.users
  where lower(email)=lower('ADMIN_EMAIL@example.com') and email_confirmed_at is not null;
  if v_admin is null then
    raise exception 'Admin must have a confirmed Auth account before bootstrap';
  end if;
  insert into public.hoa_subdivisions(name)
    values('Northfields Executive Village') on conflict (name) do nothing;

  select id into strict v_hoa from public.hoa_subdivisions
  where name='Northfields Executive Village';

  insert into public.hoa_memberships(subdivision_id,user_id,role,status,full_name)
    values(v_hoa,v_admin,'admin','active','Initial HOA Administrator')
    on conflict (subdivision_id,user_id,role) do nothing;
  raise notice 'Initial HOA ID: %',v_hoa;
end $$;
