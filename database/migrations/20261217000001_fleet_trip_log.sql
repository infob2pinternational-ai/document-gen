-- Fleet data has its own profile boundary. Never expose connector credentials,
-- service identity or workbook configuration to a browser.
create schema fleet_internal;
revoke all on schema fleet_internal from public, anon, authenticated;
create table fleet_internal.settings (
 singleton boolean primary key default true check (singleton),
 company_id uuid not null references public.profiles(id),
 vehicles jsonb not null,
 workbook text not null,
 endpoint text not null,
 ticket uuid, requested_at timestamptz, lease uuid, leased_at timestamptz,
 identity_email text, last_result text, last_attempt timestamptz
);
create table fleet_internal.trips (
 id uuid primary key, company_id uuid not null references public.profiles(id),
 vehicle text not null, trip_date date not null check (isfinite(trip_date)),
 customer text not null default '', driver text not null default '', location text not null default '', shift text not null default '',
 halt_start numeric(11,2), client_start numeric(11,2), client_end numeric(11,2), halt_end numeric(11,2),
 diesel_cost numeric(12,2), petrol_cost numeric(12,2), diesel_litres numeric(9,3), petrol_litres numeric(9,3),
 revision integer not null default 1, synced_revision integer not null default 0,
 updated_by uuid not null, updated_at timestamptz not null default now(),
 check (least(halt_start,client_start,client_end,halt_end,diesel_cost,petrol_cost,diesel_litres,petrol_litres)>=0),
 check (greatest(halt_start,client_start,client_end,halt_end,diesel_cost,petrol_cost,diesel_litres,petrol_litres) < 'Infinity'::numeric),
 check (halt_start <= least(client_start,client_end,halt_end) and client_start <= least(client_end,halt_end) and client_end<=halt_end),
 check (char_length(customer)<=150 and char_length(driver)<=100 and char_length(location)<=180 and char_length(shift)<=80),
 check (num_nonnulls(halt_start,client_start,client_end,halt_end)>0 or greatest(diesel_cost,petrol_cost,diesel_litres,petrol_litres)>0 is true)
);
create index fleet_trip_dates on fleet_internal.trips(company_id,trip_date desc);
create index fleet_trip_outbox on fleet_internal.trips(updated_at) where synced_revision<revision;
alter table fleet_internal.settings enable row level security;
alter table fleet_internal.trips enable row level security;
revoke all on all tables in schema fleet_internal from public,anon,authenticated;

create function fleet_internal.allowed(cid uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from fleet_internal.settings s where s.company_id=cid
   and public.current_app_role() in ('owner','admin','staff')
   and public.can_access_company(cid) and not public.is_calendar_only())
$$;

-- Each worker ticket can be claimed once. Failed network delivery never rolls back a trip.
create function fleet_internal.dispatch(force_check boolean default false) returns bigint
language plpgsql security definer set search_path='' as $$
declare s fleet_internal.settings; req bigint;
begin
 if not force_check and not exists(select from fleet_internal.trips where synced_revision<revision) then return null; end if;
 update fleet_internal.settings set ticket=gen_random_uuid(),requested_at=now()
 where (lease is null or leased_at<now()-interval '3 minutes')
 and (ticket is null or requested_at<now()-interval '60 seconds')
 returning * into s;
 if not found then return null; end if;
 select net.http_post(url:=s.endpoint,body:=jsonb_build_object('ticket',s.ticket),timeout_milliseconds:=55000) into req;
 return req;
exception when others then return null;
end $$;

create function public.fleet_month(p_company uuid,p_date date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare first_day date:=date_trunc('month',p_date::timestamp)::date;
begin
 if not fleet_internal.allowed(p_company) then raise insufficient_privilege; end if;
 return (select jsonb_build_object('vehicles',s.vehicles,'connection',s.last_result,'trips',coalesce((
   select jsonb_agg(to_jsonb(t)-'updated_by'-'company_id' order by trip_date desc, updated_at desc)
   from fleet_internal.trips t where t.company_id=p_company and trip_date>=first_day and trip_date<first_day+interval '1 month'
 ),'[]'::jsonb)) from fleet_internal.settings s where company_id=p_company);
end $$;

create function public.save_fleet_trip(p_company uuid,p_trip jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare b fleet_internal.trips; saved uuid;
begin
 if not fleet_internal.allowed(p_company) then raise insufficient_privilege; end if;
 b:=jsonb_populate_record(null::fleet_internal.trips,p_trip);
 if not exists(select from fleet_internal.settings s where s.company_id=p_company and s.vehicles ? b.vehicle)
 then raise exception 'Choose a fleet vehicle'; end if;
 if b.id is null or b.revision is null or b.revision<0 then raise exception 'Missing trip version'; end if;
 if b.revision=0 then
   insert into fleet_internal.trips(id,company_id,vehicle,trip_date,customer,driver,location,shift,halt_start,client_start,client_end,halt_end,
     diesel_cost,petrol_cost,diesel_litres,petrol_litres,updated_by)
   values(b.id,p_company,b.vehicle,b.trip_date,coalesce(b.customer,''),coalesce(b.driver,''),coalesce(b.location,''),coalesce(b.shift,''),
     b.halt_start,b.client_start,b.client_end,b.halt_end,b.diesel_cost,b.petrol_cost,b.diesel_litres,b.petrol_litres,auth.uid())
   on conflict(id) do nothing returning id into saved;
 else
   update fleet_internal.trips t set trip_date=b.trip_date,customer=coalesce(b.customer,''),driver=coalesce(b.driver,''),
    location=coalesce(b.location,''),shift=coalesce(b.shift,''),halt_start=b.halt_start,client_start=b.client_start,
    client_end=b.client_end,halt_end=b.halt_end,diesel_cost=b.diesel_cost,petrol_cost=b.petrol_cost,
    diesel_litres=b.diesel_litres,petrol_litres=b.petrol_litres,revision=t.revision+1,updated_at=clock_timestamp(),updated_by=auth.uid()
    where t.id=b.id and t.company_id=p_company and t.vehicle=b.vehicle and t.revision=b.revision returning id into saved;
 end if;
 if saved is null then raise exception 'Trip already saved or changed. Refresh the fleet log.'; end if;
 perform fleet_internal.dispatch();
 return saved;
end $$;

create function public.fleet_claim(p_ticket uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare s fleet_internal.settings;
begin
 update fleet_internal.settings set ticket=null,lease=gen_random_uuid(),leased_at=now()
 where ticket=p_ticket and requested_at>now()-interval '90 seconds' returning * into s;
 if not found then return null; end if;
 return jsonb_build_object('lease',s.lease,'workbook',s.workbook,'vehicles',s.vehicles,'trips',coalesce((
  select jsonb_agg(to_jsonb(q)-'company_id'-'updated_by') from
   (select * from fleet_internal.trips where company_id=s.company_id and synced_revision<revision order by updated_at limit 30) q
 ),'[]'::jsonb));
end $$;

create function public.fleet_finish(p_lease uuid,p_rows jsonb,p_status text,p_identity text) returns boolean
language plpgsql security definer set search_path='' as $$
declare cid uuid;
begin
 update fleet_internal.settings set lease=null,leased_at=null,last_attempt=now(),last_result=p_status,
 identity_email=coalesce(p_identity,identity_email) where lease=p_lease returning company_id into cid;
 if not found then return false; end if;
 if p_status='connected' then
   update fleet_internal.trips t set synced_revision=r.revision
   from jsonb_to_recordset(p_rows) as r(id uuid,revision integer)
   where t.id=r.id and t.company_id=cid and t.revision=r.revision;
   perform fleet_internal.dispatch();
 end if;
 return true;
end $$;
revoke all on all functions in schema fleet_internal from public,anon,authenticated;
revoke all on function public.fleet_month(uuid,date),public.save_fleet_trip(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.fleet_month(uuid,date),public.save_fleet_trip(uuid,jsonb) to authenticated;
revoke all on function public.fleet_claim(uuid),public.fleet_finish(uuid,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.fleet_claim(uuid),public.fleet_finish(uuid,jsonb,text,text) to service_role;
