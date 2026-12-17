import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const migration=readFileSync(new URL('../database/migrations/20261216000001_calendar_only.sql',import.meta.url),'utf8');
const equipmentMigration=readFileSync(new URL('../database/migrations/20261216000002_equipment_quantities.sql',import.meta.url),'utf8');
test('calendar editor can create and edit in one profile, never delete, open office data or read other schedules',async()=>{
 const db=new PGlite();
 const uid='00000000-0000-4000-b000-000000000001', a='00000000-0000-4000-b000-000000000002',
 b='00000000-0000-4000-b000-000000000003', van='00000000-0000-4000-b000-000000000004',
 other='00000000-0000-4000-b000-000000000005';
 const read=async(q,args)=> (await db.query(q,args)).rows[0]?.v;
 const save=x=>read('select public.save_calendar_booking($1::jsonb) v',[JSON.stringify(x)]);
 const view=()=>read('select public.calendar_workspace() v');
 try {
 await db.exec(`
 create role authenticated; create role anon; create schema auth;
 create function auth.uid() returns uuid language sql as $$ select current_setting('test.uid')::uuid $$;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
 create table public.profiles(id uuid primary key,name text);
 create table public.app_members(user_id uuid,active boolean);
 create table public.resources(id uuid,company_id uuid,name text,category text,is_active boolean);
 create table public.bookings(id uuid primary key default gen_random_uuid(), company_id uuid, resource_id uuid,resource_name text,
 customer_name text,customer_phone text,company_name text,service_required text,vehicle_service_type text,location text,
 driver_or_operator text,status text,start_date date,end_date date,notes text,booking_number text,assigned_staff_email text,
 number_of_days integer,created_at timestamptz,updated_at timestamptz,lead_id uuid);
 create table public.expenses(id int);
 grant select,insert,update,delete on public.bookings,public.resources,public.expenses to authenticated;
 alter table public.expenses enable row level security;
 alter table public.bookings enable row level security;
 alter table public.resources enable row level security;
 create policy legacy on public.expenses for all to authenticated using(true) with check(true);
 create policy legacy on public.bookings for all to authenticated using(true) with check(true);
 create policy legacy on public.resources for all to authenticated using(true) with check(true);
 insert into public.expenses values(1);
 insert into auth.users values('${uid}','person@example.test');
 insert into profiles values('${a}','International'),('${b}','Other');
 insert into resources values('${van}',null,'Van','LED Van Advertising',true),('${b}','${b}','Private','LED Wall',true);
 insert into bookings(id,company_id,resource_id,customer_name,start_date,end_date,status,booking_number)
 values('${other}','${b}','${van}','Private','2026-12-17','2026-12-18','CONFIRMED','BKG-1001');
 `);
 await db.exec(migration);
 await db.exec("create function public.current_app_role() returns text language sql as $$ select null::text $$");
 // Older live jobs must hold capacity without inventing a quantity or rewriting history.
 await db.exec(`insert into resources values ('00000000-0000-4000-b000-000000000008','${b}','Legacy','LED Wall',true);
 insert into bookings(company_id,resource_id,start_date,end_date,status) values('${b}','00000000-0000-4000-b000-000000000008','2026-12-16','2026-12-16','CONFIRMED');`);
 await db.exec(equipmentMigration);
 await db.exec(readFileSync(new URL('../database/migrations/20261216000003_confirm_equipment_shortages.sql',import.meta.url),'utf8'));
 await db.exec(`create role service_role;create schema net;
 create function net.http_post(url text,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$select 1::bigint$$;
 create function public.can_access_company(uuid) returns boolean language sql as $$ select false $$;`);
 await db.exec(readFileSync(new URL('../database/migrations/20261217000001_fleet_trip_log.sql',import.meta.url),'utf8'));
 await db.exec(readFileSync(new URL('../database/migrations/20261217000003_calendar_fleet_access.sql',import.meta.url),'utf8'));
 await db.exec(`insert into fleet_internal.settings(company_id,vehicles,workbook,endpoint)
 values('${a}','{"1234":{"name":"Test van"}}','test','test');`);
 await db.exec(`insert into calendar_internal.editors values('${uid}','${a}',true);
 set test.uid='${uid}'; set role authenticated;`);
 assert.equal(await read('select is_calendar_only() v'),true);
 await assert.rejects(view(),e=>e.code==='42501');
 await db.exec("reset role;update auth.users set email_confirmed_at=now();set role authenticated;");
 const legacy=await read("select calendar_equipment_stock('LED Wall','2026-12-16','2026-12-16') v");
 assert.equal(legacy.used,200);
 assert.equal(legacy.unmeasured,true);
 const initial=await view();
 assert.equal(initial.companyName,'International');
 assert.equal(initial.resources.length,1);
 assert.equal(initial.bookings.length,0);
 const fleet=cid=>read("select fleet_month($1,'2026-12-17') v",[cid]);
 const trip={id:other,vehicle:'1234',trip_date:'2026-12-17',revision:0,halt_start:100};
 const log=(cid,t)=>read("select save_fleet_trip($1,$2) v",[cid,JSON.stringify(t)]);
 assert.equal(initial.fleetCompanyId,null);
 await assert.rejects(fleet(a),e=>e.code==='42501');
 await assert.rejects(log(a,trip),e=>e.code==='42501');
 await db.exec(`reset role; update calendar_internal.editors set fleet_company_id='${b}'; set role authenticated`);
 await assert.rejects(fleet(a),e=>e.code==='42501');
 await db.exec(`reset role; update calendar_internal.editors set fleet_company_id=company_id; set role authenticated`);
 assert.equal((await view()).fleetCompanyId,a);
 assert.equal(await log(a,trip),trip.id);
 await log(a,{...trip,revision:1,diesel_cost:120});
 assert.equal((await fleet(a)).trips[0].diesel_cost,120);
 await assert.rejects(fleet(b),e=>e.code==='42501');
 await assert.rejects(log(b,trip),e=>e.code==='42501');
 await assert.rejects(db.exec('delete from fleet_internal.trips'),e=>e.code==='42501');
 await assert.rejects(read("select fleet_claim(null) v"),e=>e.code==='42501');
 await db.exec('reset role;update calendar_internal.editors set fleet_company_id=null;set role authenticated');
 assert.equal((await view()).fleetCompanyId,null);
 await assert.rejects(fleet(a),e=>e.code==='42501');
 await db.exec('reset role;update calendar_internal.editors set fleet_company_id=company_id;set role authenticated');
 for(const t of ['bookings','resources','expenses']){
  assert.equal(await read('select count(*)::int v from '+t),0);
  assert.equal((await db.query('delete from '+t+' returning *')).rows.length,0);
 }
 await assert.rejects(db.exec('insert into bookings default values'),e=>e.code==='42501');
 const input={resource_id:van,customer_name:'New',start_date:'2026-12-19',end_date:'2026-12-20',status:'CONFIRMED'};
 await assert.rejects(save({...input,company_id:b}),e=>e.code==='42501');
 await assert.rejects(save({...input,resource_id:b}),/available resource/);
 await assert.rejects(save({...input,id:other}),/unavailable/);
 await assert.rejects(save({...input,start_date:'2026-12-18'}),/Resource unavailable on those dates/);
 const created=await save(input);
 assert.equal(created.company_id,a);
 assert.equal(created.number_of_days,2);
 assert.equal(created.booking_number,'BKG-1002');
 const edit={...input,id:created.id,updated_at:created.updated_at,customer_name:'Edited'};
 const updated=await save(edit);
 assert.equal(updated.customer_name,'Edited');
 assert.equal(updated.id,created.id);
 await assert.rejects(save(edit),/changed/);
 assert.deepEqual((await view()).bookings,[updated]);
 const wall='00000000-0000-4000-b000-000000000006', walker='00000000-0000-4000-b000-000000000007';
 await db.exec(`reset role;
 insert into resources values ('${wall}',null,'LED Wall','LED Wall',true),('${walker}',null,'Lookwalker','Lookwalker',true);
 set role authenticated;`);
 const area={...input,resource_id:wall,equipment_quantity:120};
 const stock=(except=null)=>read("select calendar_equipment_stock('LED Wall','2026-12-19','2026-12-20',$1) v",[except]);
 await assert.rejects(save({...area,equipment_quantity:null}),/positive/);
 await assert.rejects(save({...area,equipment_quantity:201}),/Short by 1 /);
 await assert.rejects(stock(other),e=>e.code==='42501');
 const first=await save({...area,end_date:'2026-12-19'});
 const second=await save({...area,start_date:'2026-12-20',status:'TENTATIVE'});
 assert.equal((await stock()).used,120,'separate dates must not add together');
 const rest=await save({...area,equipment_quantity:80});
 assert.equal((await stock()).used,200);
 assert.equal((await stock(rest.id)).used,120);
 assert.equal((await view()).bookings.find(x=>x.id===rest.id).equipment_quantity,80);
 await assert.rejects(save({...area,equipment_quantity:1}),/Short by 1 /);
 const changed=await save({...area,id:rest.id,updated_at:rest.updated_at,equipment_quantity:50});
 assert.equal(changed.equipment_quantity,50);
 assert.equal((await stock()).used,170);
 await save({...area,id:first.id,updated_at:first.updated_at,status:'CANCELLED'});
 await save({...area,id:second.id,updated_at:second.updated_at,status:'COMPLETED'});
 assert.equal((await stock()).used,50);
 const units={...input,resource_id:walker,equipment_quantity:2};
 await assert.rejects(save({...units,equipment_quantity:1.5}),/whole number/);
 await assert.rejects(save({...units,equipment_quantity:0}),/positive/);
 const group=await save(units);
 assert.equal(group.equipment_quantity,2);
 const walkers=()=>read("select calendar_equipment_stock('Lookwalker','2026-12-19','2026-12-20') v");
 assert.equal((await walkers()).capacity,2);
 const ack={category:'Lookwalker',start:input.start_date,end:input.end_date,quantity:1,peak_date:input.start_date,short_by:1};
 const extra={...units,equipment_quantity:1};
 await assert.rejects(save(extra),/Short by 1 /);
 const over=await save({...extra,stock_confirmation:ack});
 assert.equal((await walkers()).used,3);
 await assert.rejects(save({...extra,stock_confirmation:ack}),/Short by 2 /);
 await assert.rejects(save({...extra,id:over.id,updated_at:over.updated_at}),/Short by 1 /);
 await save({...extra,id:over.id,updated_at:over.updated_at,status:'CANCELLED'});
 assert.equal((await walkers()).used,2);
 await db.exec('reset role');
 await assert.rejects(db.query(`insert into bookings(company_id,resource_id,start_date,end_date,status,equipment_quantity)
 values($1,$2,'2026-12-20','2026-12-21','CONFIRMED',151)`,[b,wall]),/Short by 1 /);
 await db.query(`insert into bookings(company_id,resource_id,start_date,end_date,status,equipment_quantity)
 values($1,$2,'2026-12-20','2026-12-21','CONFIRMED',150)`,[b,wall]);
 await db.exec('set role authenticated');
 assert.equal((await stock()).used,200);
 assert.equal((await stock()).peak_date,'2026-12-20');
 assert.ok((await view()).bookings.every(item=>item.company_id===a));
 await assert.rejects(save({...area,equipment_quantity:1}),/Short by 1 /);
 const wallAck={...ack,category:'LED Wall',peak_date:'2026-12-20',quantity:10.5,short_by:10.5};
 await assert.rejects(save({...area,equipment_quantity:10.5,stock_confirmation:{...wallAck,peak_date:'2026-12-19'}}),/Short by 10.5 /);
 const extraWall=await save({...area,equipment_quantity:10.5,stock_confirmation:wallAck});
 assert.equal((await stock()).used,210.5);
 // Exercise the office upsert, including both insert and update triggers.
 await db.exec('reset role');
 const upsert=(confirmation)=>db.query(`insert into bookings(id,company_id,resource_id,start_date,end_date,status,equipment_quantity,stock_confirmation)
 values($1,$2,$3,'2026-12-19','2026-12-20','CONFIRMED',1,$4)
 on conflict(id) do update set status=excluded.status,equipment_quantity=excluded.equipment_quantity,stock_confirmation=excluded.stock_confirmation`,
 [over.id,a,walker,confirmation]);
 await assert.rejects(upsert(null),/Short by 1 /);
 await upsert(ack);
 assert.equal(await read("select count(*)::int v from bookings where stock_confirmation is not null"),2);
 // Releasing one reservation does not affect others, even on shared dates.
 await db.exec('set role authenticated');
 assert.equal((await db.query('delete from bookings where id=$1 returning id',[extraWall.id])).rows.length,0);
 assert.equal((await stock()).used,210.5);
 await db.exec('reset role');
 assert.equal((await db.query('delete from bookings where id=$1 and updated_at=$2 returning id',[extraWall.id,extraWall.updated_at])).rows.length,1);
 await db.exec('set role authenticated');
 assert.equal((await stock()).used,200);
 assert.equal((await walkers()).used,3);
 await db.exec("reset role;update calendar_internal.editors set active=false;set role authenticated;");
 await assert.rejects(view(),e=>e.code==='42501');
 await assert.rejects(save(input),e=>e.code==='42501');
 await assert.rejects(fleet(a),e=>e.code==='42501');
 await assert.rejects(log(a,trip),e=>e.code==='42501');
 assert.equal(await read('select count(*)::int v from bookings'),0);
 await db.exec("set test.uid='"+other+"'");
 assert.equal(await read('select count(*)::int v from bookings'),9);
 await assert.rejects(stock(),e=>e.code==='42501');
 assert.equal(await read('select count(*)::int v from expenses'),1);
 await assert.rejects(view(),e=>e.code==='42501');
 await db.exec('reset role;set role anon;');
 await assert.rejects(view(),e=>e.code==='42501');
 }finally{await db.close();}
});

test('calendar-only users cannot invoke daily report actions',async()=>{
 const {default:handler}=await import('../api/daily-report.js');
 const original=globalThis.fetch;
 const old={...process.env};
 try {
   process.env.SUPABASE_URL='https://fixture.invalid';
   process.env.SUPABASE_ANON_KEY='fixture';
   globalThis.fetch=async url=>{
     assert.match(url,/rpc\/current_app_role$/);
     return {ok:true,json:async()=>null};
   };
   for(const action of ['sync-snapshot','generate','test-ping','send-report']){
     let code;
     const res={status(c){code=c;return {json(){}};}};
     await handler({method:'POST',query:{action},headers:{authorization:'Bearer fixture'}},res);
     assert.equal(code,403);
   }
 }finally{
   globalThis.fetch=original;
   for(const k of ['SUPABASE_URL','SUPABASE_ANON_KEY']){
     if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];
   }
 }
});
