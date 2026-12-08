-- Keep work orders, history, and certifications for audit and reapplication.
revoke select on public.hoa_service_work_orders,public.hoa_service_work_order_history,
  public.hoa_election_certifications from authenticated;
drop function if exists public.hoa_manage_service_work_order(uuid,text,integer,text,uuid,text);
drop function if exists public.hoa_record_election_certification(uuid,uuid[],text,date);
drop function if exists public.hoa_withdraw_election_certification(uuid,text);
drop function if exists lifeledger_internal.hoa_manage_service_work_order(uuid,text,integer,text,uuid,text);
drop function if exists lifeledger_internal.hoa_record_election_certification(uuid,uuid[],text,date);
drop function if exists lifeledger_internal.hoa_withdraw_election_certification(uuid,text);

CREATE OR REPLACE FUNCTION public.hoa_review_service_ticket(p_ticket uuid, p_status text, p_priority text, p_staff_note text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.hoa_service_tickets%rowtype;
begin
 select * into t from public.hoa_service_tickets where id=p_ticket for update;
 if t.id is null or not public.hoa_has_role(t.subdivision_id,array['admin','secretary']) then raise exception 'Not authorized'; end if;
 if p_status not in ('submitted','in_progress','resolved','closed') or p_priority not in ('low','normal','high','urgent') or length(btrim(coalesce(p_staff_note,''))) not between 5 and 1500 then raise exception 'Invalid review'; end if;
 update public.hoa_service_tickets set status=p_status,priority=p_priority,staff_note=btrim(p_staff_note),updated_at=now(),assigned_to=auth.uid() where id=t.id;
 insert into public.hoa_audit_log(subdivision_id,actor_id,action,entity_id) values(t.subdivision_id,auth.uid(),'service_ticket_reviewed',t.id);
end $function$;

