-- Null preserves existing reservations whose area or count has never been recorded.
alter table public.bookings add column equipment_quantity numeric;

-- Stock is shared by the fleet. Sum concurrent allocations on each date, not
-- the quantities of every job that touches any part of a multi-day range.
create function calendar_internal.equipment_stock(p_category text, p_start date, p_end date, p_exclude uuid)
returns jsonb language sql stable set search_path='' as $$
  with limits as (
    select case p_category when 'LED Wall' then 200::numeric else null::numeric end capacity
  ), allocations as (
    select greatest(b.start_date,p_start) as starts, least(b.end_date,p_end) as ends,
           coalesce(b.equipment_quantity,limits.capacity,0) qty, b.equipment_quantity is null as unknown_qty
    from public.bookings b join public.resources r on r.id=b.resource_id cross join limits
    where r.category=p_category and b.id is distinct from p_exclude
      and b.status in ('TENTATIVE','CONFIRMED') and b.start_date<=p_end and b.end_date>=p_start
  ), changes as (
    select p_start as day, 0::numeric as delta
    union all select starts,qty from allocations
    union all select ends+1,-qty from allocations where ends<p_end
  ), peak as (
    select day, sum(sum(delta)) over(order by day) as used
    from changes group by day order by used desc,day limit 1
  )
  select jsonb_build_object('capacity',capacity,'used',used,'peak_date',day,
    'unmeasured',exists(select 1 from allocations where unknown_qty))
  from peak cross join limits
$$;
revoke all on function calendar_internal.equipment_stock(text,date,date,uuid) from public,anon,authenticated;

-- Return totals only. The excluded booking must belong to this editor's company.
create function public.calendar_equipment_stock(p_category text,p_start date,p_end date,p_exclude uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare cid uuid:=calendar_internal.company();
begin
  if cid is null and coalesce(public.current_app_role(),'') not in ('owner','admin','staff')
    then raise insufficient_privilege; end if;
  if p_category is null or p_category not in ('LED Wall','Lookwalker') or p_start is null or p_end is null
    or not isfinite(p_start) or not isfinite(p_end) or p_end<p_start then raise exception 'Check resource and dates'; end if;
  if p_exclude is not null and not exists(select 1 from public.bookings b where b.id=p_exclude
    and (cid is null or b.company_id=cid)) then raise insufficient_privilege; end if;
  return calendar_internal.equipment_stock(p_category,p_start,p_end,p_exclude);
end $$;
revoke all on function public.calendar_equipment_stock(text,date,date,uuid) from public,anon;
grant execute on function public.calendar_equipment_stock(text,date,date,uuid) to authenticated;

create function calendar_internal.check_equipment_quantity() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  category_name text;
  stock jsonb;
  available numeric;
  unit_name text;
begin
  select category into category_name from public.resources where id=new.resource_id;
  if category_name is null or category_name not in ('LED Wall','Lookwalker') then
    new.equipment_quantity:=null;
    return new;
  end if;
  if new.status in ('CANCELLED','COMPLETED') and new.equipment_quantity is null then return new; end if;
  if new.equipment_quantity is null or new.equipment_quantity<=0 or new.equipment_quantity>='Infinity'::numeric
    or (category_name='Lookwalker' and new.equipment_quantity<>trunc(new.equipment_quantity))
    or (category_name='LED Wall' and new.equipment_quantity<>round(new.equipment_quantity,2)) then
    raise exception 'Enter a positive LED wall area in sq ft or a whole number of Lookwalkers';
  end if;
  if new.status not in ('TENTATIVE','CONFIRMED') then return new; end if;
  if new.end_date<new.start_date or not isfinite(new.start_date) or not isfinite(new.end_date)
    then raise exception 'Check booking dates'; end if;
  -- Both the office upsert and calendar-only save run this check. Always
  -- re-read availability after locking to guard simultaneous reservations.
  perform pg_advisory_xact_lock(17043,case category_name when 'LED Wall' then 1 else 2 end);
  stock:=calendar_internal.equipment_stock(category_name,new.start_date,new.end_date,new.id);
  available:=(stock->>'capacity')::numeric-(stock->>'used')::numeric;
  unit_name:=case category_name when 'LED Wall' then 'sq ft' else 'Lookwalkers' end;
  if new.equipment_quantity>available then
    raise exception 'Only % % available on %. Short by % %.',greatest(0,available),unit_name,
      stock->>'peak_date',new.equipment_quantity-available,unit_name;
  end if;
  return new;
end $$;
revoke all on function calendar_internal.check_equipment_quantity() from public,anon,authenticated;
create trigger booking_equipment_stock before insert or update of resource_id,equipment_quantity,status,start_date,end_date
on public.bookings for each row execute function calendar_internal.check_equipment_quantity();

create or replace function calendar_internal.item(b public.bookings) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object(
    'id',b.id,'company_id',b.company_id,'booking_number',coalesce(b.booking_number,''),
    'customer_name',coalesce(b.customer_name,''),'customer_phone',b.customer_phone,
    'company_name',b.company_name,'service_required',b.service_required,
    'vehicle_service_type',b.vehicle_service_type,'resource_id',b.resource_id,
    'resource_name',coalesce(b.resource_name,''),'start_date',b.start_date,'end_date',b.end_date,
    'equipment_quantity',b.equipment_quantity,'location',coalesce(b.location,''),'number_of_days',b.number_of_days,
    'driver_or_operator',b.driver_or_operator,'status',b.status,'notes',b.notes,
    'created_at',b.created_at,'updated_at',b.updated_at)
$$;
revoke all on function calendar_internal.item(public.bookings) from public,anon,authenticated;

create or replace function public.save_calendar_booking(p_booking jsonb) returns jsonb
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
  if coalesce(fleet.category,'') not in ('LED Wall','Lookwalker') and b.status in ('CONFIRMED','TENTATIVE') and exists (
    select from public.bookings x where x.resource_id=fleet.id and x.id is distinct from b.id
      and x.status in ('CONFIRMED','TENTATIVE') and x.start_date<=b.end_date and x.end_date>=b.start_date
  ) then raise exception 'Resource unavailable on those dates'; end if;
  if b.id is null then
    select 'BKG-'||(greatest(1000,max(substring(booking_number from '^BKG-([0-9]+)$')::bigint))+1)::text
      into code from public.bookings;
    insert into public.bookings(company_id,booking_number,customer_name,company_name,customer_phone,
      resource_id,resource_name,service_required,vehicle_service_type,equipment_quantity,start_date,end_date,number_of_days,
      location,driver_or_operator,status,notes,assigned_staff_email,created_at,updated_at)
    values (cid,code,btrim(b.customer_name),b.company_name,b.customer_phone,fleet.id,fleet.name,
      fleet.category,b.vehicle_service_type,b.equipment_quantity,b.start_date,b.end_date,b.end_date-b.start_date+1,
      b.location,b.driver_or_operator,b.status,b.notes,(select email from auth.users where id=auth.uid()),now(),clock_timestamp())
    returning * into saved;
  else
    update public.bookings set customer_name=btrim(b.customer_name),company_name=b.company_name,
      customer_phone=b.customer_phone,resource_id=fleet.id,resource_name=fleet.name,
      service_required=fleet.category,vehicle_service_type=b.vehicle_service_type,equipment_quantity=b.equipment_quantity,
      start_date=b.start_date,end_date=b.end_date,number_of_days=b.end_date-b.start_date+1,
      location=b.location,driver_or_operator=b.driver_or_operator,status=b.status,notes=b.notes,updated_at=clock_timestamp()
    where id=b.id and company_id=cid returning * into saved;
    if not found then raise insufficient_privilege; end if;
  end if;
  return calendar_internal.item(saved);
end $$;
revoke all on function public.save_calendar_booking(jsonb) from public,anon;
grant execute on function public.save_calendar_booking(jsonb) to authenticated;
