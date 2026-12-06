create table if not exists public.hoa_service_work_orders (
  ticket_id uuid primary key references public.hoa_service_tickets(id),
  subdivision_id uuid not null references public.hoa_subdivisions(id),
  assignee_id uuid not null,
  state text not null check (state in ('assigned','in_progress','review','completed','closed')),
  revision integer not null check (revision > 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.hoa_service_work_order_history (
  ticket_id uuid not null references public.hoa_service_work_orders(ticket_id),
  revision integer not null,
  subdivision_id uuid not null references public.hoa_subdivisions(id),
  assignee_id uuid not null,
  actor_id uuid not null,
  action text not null check (action in ('assign','start','progress','submit','approve','reject','close')),
  note text not null,
  occurred_at timestamptz not null default now(),
  primary key (ticket_id,revision)
);

alter table public.hoa_service_work_orders enable row level security;
alter table public.hoa_service_work_order_history enable row level security;
revoke all on public.hoa_service_work_orders, public.hoa_service_work_order_history from public,anon,authenticated;
grant select on public.hoa_service_work_orders, public.hoa_service_work_order_history to authenticated;
drop policy if exists hoa_work_order_staff_read on public.hoa_service_work_orders;
drop policy if exists hoa_work_order_history_staff_read on public.hoa_service_work_order_history;
create policy hoa_work_order_staff_read on public.hoa_service_work_orders
  for select to authenticated using (public.hoa_has_role(subdivision_id,array['admin','secretary']));
create policy hoa_work_order_history_staff_read on public.hoa_service_work_order_history
  for select to authenticated using (public.hoa_has_role(subdivision_id,array['admin','secretary']));

create function lifeledger_internal.hoa_manage_service_work_order(
  p_ticket uuid,p_action text,p_expected integer,p_note text,p_assignee uuid default null,p_priority text default null
) returns integer language plpgsql security definer set search_path='' as $$
declare
  t public.hoa_service_tickets%rowtype;
  w public.hoa_service_work_orders%rowtype;
  actor uuid := auth.uid();
  note text := btrim(coalesce(p_note,''));
  next_state text;
  next_status text;
  assignee uuid;
  next_revision integer;
begin
  select * into t from public.hoa_service_tickets where id=p_ticket for update;
  if t.id is null or actor is null or not public.hoa_has_role(t.subdivision_id,array['admin','secretary']) then
    raise exception 'Authorized HOA staff required' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('assign','start','progress','submit','approve','reject','close')
    or length(note) not between 5 and 1500
    or (p_priority is not null and p_priority not in ('low','normal','high','urgent')) then
    raise exception 'Choose a valid work-order action and provide a note';
  end if;

  select * into w from public.hoa_service_work_orders where ticket_id=p_ticket;
  if p_expected is distinct from coalesce(w.revision,0) then
    raise exception 'The work order changed. Refresh it before saving' using errcode='40001';
  end if;
  next_status := t.status;
  assignee := w.assignee_id;
  if p_action='assign' then
    if t.status not in ('submitted','in_progress') or (w.ticket_id is not null and w.state not in ('assigned','in_progress')) then
      raise exception 'Only an open work order can be assigned';
    end if;
    if not exists(select 1 from public.hoa_memberships m where m.subdivision_id=t.subdivision_id
      and m.user_id=p_assignee and m.status='active' and m.role in ('admin','secretary')) then
      raise exception 'Choose an active Admin or Staff account in this HOA';
    end if;
    assignee := p_assignee;
    next_state := 'assigned';
  else
    if w.ticket_id is null then raise exception 'Assign this ticket first'; end if;
    if p_action in ('start','progress','submit') and actor<>w.assignee_id then
      raise exception 'The assigned staff member must record this step' using errcode='42501';
    end if;
    case
      when p_action='start' and w.state='assigned' then next_state:='in_progress'; next_status:='in_progress';
      when p_action='progress' and w.state='in_progress' then next_state:='in_progress';
      when p_action='submit' and w.state='in_progress' then next_state:='review';
      when p_action='approve' and w.state='review' then next_state:='completed'; next_status:='resolved';
      when p_action='reject' and w.state='review' then next_state:='in_progress'; next_status:='in_progress';
      when p_action='close' and w.state='completed' then next_state:='closed'; next_status:='closed';
      else raise exception 'This work-order action is unavailable in the current state';
    end case;
  end if;

  next_revision := coalesce(w.revision,0)+1;
  insert into public.hoa_service_work_orders(ticket_id,subdivision_id,assignee_id,state,revision)
  values(t.id,t.subdivision_id,assignee,next_state,next_revision)
  on conflict(ticket_id) do update set assignee_id=excluded.assignee_id,state=excluded.state,
    revision=excluded.revision,updated_at=statement_timestamp();
  insert into public.hoa_service_work_order_history(ticket_id,revision,subdivision_id,assignee_id,actor_id,action,note)
  values(t.id,next_revision,t.subdivision_id,assignee,actor,p_action,note);
  update public.hoa_service_tickets set assigned_to=assignee,status=next_status,staff_note=note,
    priority=coalesce(p_priority,t.priority),updated_at=statement_timestamp() where id=t.id;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(t.subdivision_id,actor,'service_work_order_'||p_action,t.id);
  return next_revision;
end;
$$;

create function public.hoa_manage_service_work_order(
  p_ticket uuid,p_action text,p_expected integer,p_note text,p_assignee uuid default null,p_priority text default null
) returns integer language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_manage_service_work_order(p_ticket,p_action,p_expected,p_note,p_assignee,p_priority);
$$;
revoke all on function lifeledger_internal.hoa_manage_service_work_order(uuid,text,integer,text,uuid,text),
  public.hoa_manage_service_work_order(uuid,text,integer,text,uuid,text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_manage_service_work_order(uuid,text,integer,text,uuid,text),
  public.hoa_manage_service_work_order(uuid,text,integer,text,uuid,text) to authenticated;

create or replace function public.hoa_review_service_ticket(p_ticket uuid,p_status text,p_priority text,p_staff_note text)
returns void language plpgsql security definer set search_path='' as $$
declare t public.hoa_service_tickets%rowtype;
begin
  select * into t from public.hoa_service_tickets where id=p_ticket for update;
  if t.id is null or not public.hoa_has_role(t.subdivision_id,array['admin','secretary']) then raise exception 'Not authorized'; end if;
  if exists(select 1 from public.hoa_service_work_orders w where w.ticket_id=t.id) then
    raise exception 'Review this ticket through its assigned work order';
  end if;
  if p_status not in ('submitted','in_progress','resolved','closed') or p_priority not in ('low','normal','high','urgent')
    or length(btrim(coalesce(p_staff_note,''))) not between 5 and 1500 then raise exception 'Invalid review'; end if;
  update public.hoa_service_tickets set status=p_status,priority=p_priority,staff_note=btrim(p_staff_note),updated_at=now(),assigned_to=auth.uid() where id=t.id;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) values(t.subdivision_id,auth.uid(),'service_ticket_reviewed',t.id);
end;
$$;

create table if not exists public.hoa_election_certifications (
  id uuid primary key default gen_random_uuid(),
  tally_id uuid not null references public.hoa_election_paper_tallies(id),
  election_id uuid not null references public.hoa_elections(id),
  subdivision_id uuid not null references public.hoa_subdivisions(id),
  approval_reference text not null check (length(approval_reference) between 10 and 1000),
  approved_on date not null,
  winners jsonb not null check (jsonb_typeof(winners)='array' and jsonb_array_length(winners)>0),
  recorded_by uuid not null,
  recorded_at timestamptz not null default now(),
  withdrawn_by uuid,
  withdrawn_at timestamptz,
  withdrawal_reason text,
  check ((withdrawn_at is null and withdrawn_by is null and withdrawal_reason is null)
    or (withdrawn_at is not null and withdrawn_by is not null and length(coalesce(withdrawal_reason,'')) between 10 and 1000))
);
create unique index if not exists hoa_one_current_election_certification on public.hoa_election_certifications (election_id) where withdrawn_at is null;
alter table public.hoa_election_certifications enable row level security;
revoke all on public.hoa_election_certifications from public,anon,authenticated;
grant select on public.hoa_election_certifications to authenticated;
drop policy if exists hoa_election_certifications_authorized_read on public.hoa_election_certifications;
create policy hoa_election_certifications_authorized_read on public.hoa_election_certifications for select to authenticated
  using (public.hoa_has_role(subdivision_id,array['admin','secretary']) or public.hoa_is_election_committee(election_id));

create function lifeledger_internal.hoa_record_election_certification(
  p_tally uuid,p_winners uuid[],p_approval_reference text,p_approved_on date
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  t public.hoa_election_paper_tallies%rowtype;
  election_day date;
  layout jsonb;
  selection jsonb;
  cert uuid;
  reference text := btrim(coalesce(p_approval_reference,''));
begin
  select * into t from public.hoa_election_paper_tallies where id=p_tally for update;
  if t.id is null or not public.hoa_has_role(t.subdivision_id,array['admin']) then
    raise exception 'An administrator with MFA must record the certification' using errcode='42501';
  end if;
  if t.status<>'reviewed' or t.reviewed_at is null then raise exception 'Independent paper tally review is required'; end if;
  select e.scheduled_on,b.ballot_definition into election_day,layout
    from public.hoa_elections e join public.hoa_election_paper_templates b on b.election_id=e.id
    where e.id=t.election_id and b.subdivision_id=t.subdivision_id;
  if election_day is null or p_approved_on is null or p_approved_on<election_day
    or p_approved_on>(now() at time zone 'Asia/Manila')::date or length(reference) not between 10 and 1000
    or coalesce(cardinality(p_winners),0) not between 1 and 40 then
    raise exception 'Enter the signed approval date, document reference, and certified candidates';
  end if;

  select jsonb_agg(jsonb_build_object('candidate_id',c.id,'name',c.full_name,'position',c.position,'votes',v.votes)
    order by c.position,v.votes desc,c.full_name,c.id) into selection
  from public.hoa_election_paper_candidate_counts v
  join public.hoa_election_candidates c on c.id=v.candidate_id and c.election_id=t.election_id and c.subdivision_id=t.subdivision_id
  where v.tally_id=t.id and v.subdivision_id=t.subdivision_id and c.id=any(p_winners)
    and exists(select 1 from jsonb_array_elements(layout->'positions') office,
      lateral jsonb_array_elements(office->'candidates') candidate where candidate->>'candidate_id'=c.id::text);
  if coalesce(jsonb_array_length(selection),0)<>cardinality(p_winners) or exists(
    select 1 from jsonb_array_elements(layout->'positions') office
    where (select count(*) from jsonb_array_elements(office->'candidates') candidate
      where candidate->>'candidate_id'=any(p_winners::text[]))>(office->>'max_selections')::integer
  ) then raise exception 'Select distinct candidates from the reviewed ballot within its seat limits'; end if;

  insert into public.hoa_election_certifications(tally_id,election_id,subdivision_id,approval_reference,approved_on,winners,recorded_by)
  values(t.id,t.election_id,t.subdivision_id,reference,p_approved_on,selection,auth.uid()) returning id into cert;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id)
  values(t.subdivision_id,auth.uid(),'paper_election_certification_recorded',cert);
  return cert;
end;
$$;

create function lifeledger_internal.hoa_withdraw_election_certification(p_certification uuid,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare c public.hoa_election_certifications%rowtype; reason text := btrim(coalesce(p_reason,''));
begin
  select * into c from public.hoa_election_certifications where id=p_certification for update;
  if c.id is null or not public.hoa_has_role(c.subdivision_id,array['admin']) then raise exception 'Administrator MFA required' using errcode='42501'; end if;
  if c.withdrawn_at is not null or length(reason) not between 10 and 1000 then raise exception 'A current certification and withdrawal reason are required'; end if;
  update public.hoa_election_certifications set withdrawn_at=now(),withdrawn_by=auth.uid(),withdrawal_reason=reason where id=c.id;
  insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) values(c.subdivision_id,auth.uid(),'paper_election_certification_withdrawn',c.id);
end;
$$;

create function public.hoa_record_election_certification(p_tally uuid,p_winners uuid[],p_approval_reference text,p_approved_on date)
returns uuid language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_record_election_certification(p_tally,p_winners,p_approval_reference,p_approved_on);
$$;
create function public.hoa_withdraw_election_certification(p_certification uuid,p_reason text)
returns void language sql security invoker set search_path='' as $$
  select lifeledger_internal.hoa_withdraw_election_certification(p_certification,p_reason);
$$;
revoke all on function lifeledger_internal.hoa_record_election_certification(uuid,uuid[],text,date),
  public.hoa_record_election_certification(uuid,uuid[],text,date),lifeledger_internal.hoa_withdraw_election_certification(uuid,text),
  public.hoa_withdraw_election_certification(uuid,text) from public,anon,authenticated;
grant execute on function lifeledger_internal.hoa_record_election_certification(uuid,uuid[],text,date),
  public.hoa_record_election_certification(uuid,uuid[],text,date),lifeledger_internal.hoa_withdraw_election_certification(uuid,text),
  public.hoa_withdraw_election_certification(uuid,text) to authenticated;
