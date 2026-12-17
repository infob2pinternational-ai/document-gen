-- A separate, profile-bound grant. Existing and future calendar editors
-- keep Calendar alone unless explicitly enabled for their assigned fleet.
alter table calendar_internal.editors add column fleet_company_id uuid
  references public.profiles(id) on delete set null;

create or replace function fleet_internal.allowed(cid uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(
    select from fleet_internal.settings s where s.company_id=cid and (
      (not public.is_calendar_only() and public.current_app_role() in ('owner','admin','staff')
        and public.can_access_company(cid))
      or (calendar_internal.company()=cid and exists(
        select from calendar_internal.editors e
        where e.user_id=auth.uid() and e.company_id=cid and e.fleet_company_id=cid
      ))
    )
  )
$$;
revoke all on function fleet_internal.allowed(uuid) from public,anon,authenticated;

create or replace function public.calendar_workspace() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare cid uuid := calendar_internal.company();
begin
  if cid is null then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'fleetCompanyId',case when fleet_internal.allowed(cid) then cid end,
    'companyName',(select name from public.profiles where id=cid),
    'resources',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,
      'category',r.category,'is_active',r.is_active) order by r.name)
      from public.resources r where (r.company_id is null or r.company_id=cid)
      and r.is_active is not false),'[]'::jsonb),
    'bookings',coalesce((select jsonb_agg(calendar_internal.item(b) order by b.start_date desc,b.id)
      from public.bookings b where b.company_id=cid),'[]'::jsonb));
end $$;
revoke all on function public.calendar_workspace() from public,anon;
grant execute on function public.calendar_workspace() to authenticated;
