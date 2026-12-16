-- Calendar editors are deliberately outside app_members and app_company_members.
-- Disable by setting active=false. Keep the row for the direct-access restrictions.
create schema if not exists calendar_internal;
revoke all on schema calendar_internal from public, anon, authenticated;
create table calendar_internal.editors (
  user_id uuid primary key references auth.users(id) on delete cascade,
  company_id uuid not null references public.profiles(id) on delete restrict,
  active boolean not null default true
);
alter table calendar_internal.editors enable row level security;
revoke all on calendar_internal.editors from public, anon, authenticated;

create function public.is_calendar_only() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from calendar_internal.editors where user_id=auth.uid())
$$;
revoke all on function public.is_calendar_only() from public, anon;
grant execute on function public.is_calendar_only() to authenticated;

-- Some legacy policies allow every signed-in user. Restrictive rules also apply
-- when another policy would otherwise permit a read or write.
do $$
declare t record;
begin
  for t in select distinct p.tablename from pg_catalog.pg_policies p
    where p.schemaname='public' and p.permissive='PERMISSIVE'
      and (p.qual like '%auth.role()%' or p.qual='true' or p.with_check='true'
        or p.tablename in ('bookings','resources','user_push_devices'))
  loop
    execute format('create policy isolate_calendar_editors on public.%I as restrictive for all to authenticated
      using (not (select public.is_calendar_only())) with check (not (select public.is_calendar_only()))',t.tablename);
  end loop;
end $$;

create function calendar_internal.company() returns uuid
language sql stable security definer set search_path='' as $$
  select e.company_id from calendar_internal.editors e join auth.users u on e.user_id=u.id
  where e.user_id=auth.uid() and e.active and u.email_confirmed_at is not null
    and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
    and not exists(select from public.app_members m where m.user_id=u.id and m.active)
$$;
revoke all on function calendar_internal.company() from public,anon,authenticated;

create function calendar_internal.item(b public.bookings) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object(
    'id',b.id,'company_id',b.company_id,'booking_number',coalesce(b.booking_number,''),
    'customer_name',coalesce(b.customer_name,''),'customer_phone',b.customer_phone,
    'company_name',b.company_name,'service_required',b.service_required,
    'vehicle_service_type',b.vehicle_service_type,'resource_id',b.resource_id,
    'resource_name',coalesce(b.resource_name,''),'start_date',b.start_date,'end_date',b.end_date,
    'location',coalesce(b.location,''),'number_of_days',b.number_of_days,
    'driver_or_operator',b.driver_or_operator,'status',b.status,'notes',b.notes,
    'created_at',b.created_at,'updated_at',b.updated_at)
$$;
revoke all on function calendar_internal.item(public.bookings) from public,anon,authenticated;

create function public.calendar_workspace() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare cid uuid := calendar_internal.company();
begin
  if cid is null then raise insufficient_privilege; end if;
  return jsonb_build_object(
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

create function public.save_calendar_booking(p_booking jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  cid uuid := calendar_internal.company();
  b public.bookings;
  saved public.bookings;
  fleet public.resources;
  code text;
begin
  if cid is null or p_booking is null or jsonb_typeof(p_booking)<>'object'
     or p_booking ?| array['company_id','lead_id','lead_number','assigned_staff_email','booking_number','created_at']
  then raise insufficient_privilege; end if;
  b := jsonb_populate_record(null::public.bookings,p_booking);
  if nullif(btrim(b.customer_name),'') is null or b.start_date is null or b.end_date is null
    or not isfinite(b.start_date) or not isfinite(b.end_date) or b.end_date<b.start_date
    or b.status is null or b.status not in ('TENTATIVE','CONFIRMED','CANCELLED','COMPLETED')
    then raise exception 'Check customer, status and booking dates'; end if;
  select * into fleet from public.resources where id=b.resource_id and is_active is not false
    and (company_id is null or company_id=cid);
  if not found then raise exception 'Choose an available resource'; end if;
  -- Serialize number assignment and conflict checks with concurrent calendar writes.
  lock table public.bookings in share row exclusive mode;
  if b.id is not null and not exists (select from public.bookings x
    where x.company_id=cid and x.id=b.id and x.updated_at is not distinct from b.updated_at)
    then raise exception 'Booking unavailable or changed. Refresh the calendar.'; end if;
  if b.status in ('CONFIRMED','TENTATIVE') and exists (
    select from public.bookings x where x.resource_id=fleet.id and x.id is distinct from b.id
      and x.status in ('CONFIRMED','TENTATIVE') and x.start_date<=b.end_date and x.end_date>=b.start_date
  ) then raise exception 'Resource unavailable on those dates'; end if;
  if b.id is null then
    select 'BKG-'||(greatest(1000,max(substring(booking_number from '^BKG-([0-9]+)$')::bigint))+1)::text
      into code from public.bookings;
    insert into public.bookings(company_id,booking_number,customer_name,company_name,customer_phone,
      resource_id,resource_name,service_required,vehicle_service_type,start_date,end_date,number_of_days,
      location,driver_or_operator,status,notes,assigned_staff_email,created_at,updated_at)
    values (cid,code,btrim(b.customer_name),b.company_name,b.customer_phone,fleet.id,fleet.name,
      fleet.category,b.vehicle_service_type,b.start_date,b.end_date,b.end_date-b.start_date+1,
      b.location,b.driver_or_operator,b.status,b.notes,(select email from auth.users where id=auth.uid()),now(),clock_timestamp())
    returning * into saved;
  else
    update public.bookings set customer_name=btrim(b.customer_name),company_name=b.company_name,
      customer_phone=b.customer_phone,resource_id=fleet.id,resource_name=fleet.name,
      service_required=fleet.category,vehicle_service_type=b.vehicle_service_type,
      start_date=b.start_date,end_date=b.end_date,number_of_days=b.end_date-b.start_date+1,
      location=b.location,driver_or_operator=b.driver_or_operator,status=b.status,notes=b.notes,updated_at=clock_timestamp()
    where id=b.id and company_id=cid returning * into saved;
    if not found then raise insufficient_privilege; end if;
  end if;
  return calendar_internal.item(saved);
end $$;
revoke all on function public.save_calendar_booking(jsonb) from public,anon;
grant execute on function public.save_calendar_booking(jsonb) to authenticated;
