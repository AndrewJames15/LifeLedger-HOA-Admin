-- Preserve location, occupancy, and cover preferences for a later application rollout.
drop function if exists public.hoa_save_community_owner(text,uuid,uuid,integer,text,text,uuid,text);
drop function if exists public.hoa_save_community_household_member(text,uuid,uuid,integer,text,text,text,uuid,date,date,text);
drop function if exists lifeledger_internal.hoa_save_community_household_member(text,uuid,uuid,integer,text,text,text,uuid,date,date,text);
drop trigger if exists hoa_community_household_member_guard on public.hoa_household_members;
drop function if exists lifeledger_internal.hoa_community_household_member_guard();
drop function if exists public.hoa_set_community_household(uuid,uuid,integer,timestamptz);
drop function if exists lifeledger_internal.hoa_set_community_household(uuid,uuid,integer,timestamptz);
drop function if exists public.hoa_set_community_property_gallery(uuid,uuid,uuid[],timestamptz);
drop function if exists lifeledger_internal.hoa_set_community_property_gallery(uuid,uuid,uuid[],timestamptz);
drop function if exists public.hoa_resident_community_property(uuid);
drop function if exists lifeledger_internal.hoa_resident_community_property(uuid);
drop function if exists public.hoa_save_community_property_location(uuid,double precision,double precision,text);
drop function if exists lifeledger_internal.hoa_save_community_property_location(uuid,double precision,double precision,text);
drop function if exists public.hoa_community_property_page(uuid,text,text,uuid,text,integer,text);
