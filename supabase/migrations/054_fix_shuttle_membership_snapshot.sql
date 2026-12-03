-- Migration 054: include role and status in the shuttle membership snapshot.
create or replace function public.hoa_create_shuttle_request(p_membership uuid,p_pickup_lat numeric,p_pickup_lng numeric,p_pickup_address text,p_pickup_accuracy integer default null)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare m record; r public.hoa_shuttle_requests%rowtype; address_snapshot text; guard_user uuid;
begin
  select m.id,m.subdivision_id,m.user_id,m.property_id,m.role,m.status,m.full_name,m.phone,p.block,p.lot,p.archived_at into m
  from public.hoa_memberships m
  join public.hoa_properties p on p.id=m.property_id and p.subdivision_id=m.subdivision_id
  where m.id=p_membership;
  if m.id is null or m.user_id<>auth.uid() or m.role<>'resident' or m.status<>'active' or m.property_id is null or m.archived_at is not null
  then raise exception 'Verified resident membership required'; end if;
  if p_pickup_lat is null or p_pickup_lng is null or p_pickup_lat not between -90 and 90 or p_pickup_lng not between -180 and 180
     or length(btrim(coalesce(p_pickup_address,''))) not between 2 and 300
     or (p_pickup_accuracy is not null and (p_pickup_accuracy<0 or p_pickup_accuracy>10000))
  then raise exception 'Provide a valid pickup location'; end if;
  if exists(select 1 from public.hoa_shuttle_requests where subdivision_id=m.subdivision_id and resident_id=auth.uid() and status in ('pending','driver_notified','driver_on_way'))
  then raise exception 'You already have an active tricycle request'; end if;
  address_snapshot:='Block '||coalesce(m.block,'—')||', Lot '||coalesce(m.lot,'—');
  begin
    insert into public.hoa_shuttle_requests(subdivision_id,resident_id,membership_id,property_id,resident_name,resident_address,resident_phone,pickup_lat,pickup_lng,pickup_address,pickup_accuracy)
    values(m.subdivision_id,auth.uid(),m.id,m.property_id,left(coalesce(nullif(btrim(m.full_name),''),'Resident'),120),left(address_snapshot,300),nullif(left(btrim(coalesce(m.phone,'')),40),''),p_pickup_lat,p_pickup_lng,left(btrim(p_pickup_address),300),p_pickup_accuracy)
    returning * into r;
  exception when unique_violation then raise exception 'You already have an active tricycle request'; end;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) values(r.subdivision_id,auth.uid(),'shuttle_request_submitted',r.id);
  for guard_user in select m.user_id from public.hoa_memberships m where m.subdivision_id=r.subdivision_id and m.role='guard' and m.status='active'
  loop
    insert into public.hoa_notification_inbox(subdivision_id,user_id,category,source_id,title,body) values(r.subdivision_id,guard_user,'shuttle',r.id,'New tricycle request',left(r.resident_name||' requested a tricycle from '||r.pickup_address,1000)) on conflict(category,source_id,user_id) do nothing;
    insert into public.hoa_push_jobs(subdivision_id,user_id,source_type,source_id,title,body) values(r.subdivision_id,guard_user,'shuttle_request',r.id,'New tricycle request',left(r.resident_name||' requested a tricycle from '||r.pickup_address,1000)) on conflict(source_type,source_id,user_id) do nothing;
  end loop;
  return jsonb_build_object('id',r.id,'status',r.status,'requested_at',r.requested_at);
end
$function$;