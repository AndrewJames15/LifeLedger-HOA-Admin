-- Preserve requests, evidence and audit records so an application rollback does not erase submissions.
drop function if exists public.hoa_community_verification_history(uuid,text,text,uuid,date,date,text,text,integer,timestamptz);
drop function if exists lifeledger_internal.hoa_community_verification_history(uuid,text,text,uuid,date,date,text,text,integer,timestamptz);
drop function if exists public.hoa_community_resident_page(uuid,text,text,text,integer);
drop function if exists lifeledger_internal.hoa_community_resident_page(uuid,text,text,text,integer);
drop function if exists public.hoa_review_community_request(uuid,text,text,double precision,double precision,text);
drop function if exists lifeledger_internal.hoa_review_community_request(uuid,text,text,double precision,double precision,text);
drop function if exists public.hoa_open_community_request(uuid,text,text,text,text,text,text);
drop function if exists lifeledger_internal.hoa_open_community_request(uuid,text,text,text,text,text,text);
drop policy if exists hoa_community_evidence_insert on public.hoa_private_attachments;
drop policy if exists hoa_community_evidence_storage_insert on storage.objects;
drop index if exists public.hoa_resident_verification_history_scope_idx;
drop index if exists public.hoa_private_attachments_evidence_idx;
