-- TRUSTED SETUP EXAMPLE ONLY. Run manually as a database administrator
-- after the HOA migrations, using Supabase SQL Editor in a test project first.
-- CHANGE BOTH PLACEHOLDERS. Never expose this SQL in client-side code.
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
    values('REPLACE_WITH_SUBDIVISION_NAME') returning id into v_hoa;
  insert into public.hoa_memberships(subdivision_id,user_id,role,status,full_name)
    values(v_hoa,v_admin,'admin','active','Initial HOA Administrator');
  raise notice 'Initial HOA ID: %',v_hoa;
end $$;
