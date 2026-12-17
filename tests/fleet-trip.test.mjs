import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {planWrites,tripRow} from '../api/fleet-sync.js';

const trip={id:'00000000-0000-4000-9000-000000000001',trip_date:'2026-12-17',driver:'=TEST()',vehicle:'1234',revision:0,
 halt_start:240,client_start:242.1,client_end:260,halt_end:275,diesel_cost:1400,petrol_cost:240,petrol_litres:2.5};
const company='00000000-0000-4000-9000-000000000002';

test('sheet routing, literal text, fuel split and idempotent writes',()=>{
 const row=tripRow(trip).values.map(c=>c.userEnteredValue);
 assert.deepEqual(row[2],{stringValue:'=TEST()'});
 assert.deepEqual(row.slice(8,13).map(c=>c?.numberValue),[1640,1400,240,undefined,2.5]);
 const job={trips:[trip],vehicles:{1234:{sheetId:0}}};
 const values=[[],['B2P Trip ID']];
 assert.equal(planWrites(job,[{values}])[0].appendCells.sheetId,0);
 values.push(['B2P:'+trip.id]);
 assert.equal(planWrites(job,[{values}])[0].updateCells.start.rowIndex,2);
 assert.throws(()=>planWrites(job,[{values:[...values,values[2]]}]),/duplicate/);
 assert.throws(()=>planWrites(job,[{values:[]}]),/layout/);
});

test('fleet profile and role isolation, incremental readings, edits, retry, version and worker checks',async()=>{
 const db=new PGlite();
 const one=async(sql,args=[])=> (await db.query(sql,args)).rows[0]?.v;
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema auth;create schema net;
 create function auth.uid() returns uuid language sql as $$select '${trip.id}'::uuid$$;
 create function public.current_app_role() returns text language sql as $$select current_setting('test.role')$$;
 create function public.can_access_company(uuid) returns boolean language sql as $$select true$$;
 create function public.is_calendar_only() returns boolean language sql as $$select current_setting('test.role')='calendar'$$;
 create function net.http_post(url text,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$select 99::bigint$$;
 create table profiles(id uuid primary key);insert into profiles values('${company}');`);
 await db.exec(readFileSync(new URL('../database/migrations/20261217000001_fleet_trip_log.sql',import.meta.url),'utf8'));
 await db.exec(`insert into fleet_internal.settings(company_id,vehicles,workbook,endpoint) values('${company}','{"1234":{"name":"Test"}}','test','test');
 set role authenticated;set test.role='calendar'`);
 const save=t=>one('select save_fleet_trip($1,$2) v',[company,JSON.stringify(t)]);
 const list=(cid=company)=>one("select fleet_month($1,'2026-12-17') v",[cid]);
 await assert.rejects(save(trip),e=>e.code==='42501');
 await db.exec("set test.role='staff'");
 await assert.rejects(list(trip.id),e=>e.code==='42501');
 await assert.rejects(one('select * from fleet_internal.trips'),e=>e.code==='42501');
 await assert.rejects(one('select fleet_claim(null)'),e=>e.code==='42501');
 await assert.rejects(save({...trip,vehicle:'unknown'}),/vehicle/);
 await assert.rejects(save({...trip,halt_end:210}),e=>e.code==='23514');
 await assert.rejects(save({...trip,diesel_cost:-1}),e=>e.code==='23514');
 await assert.rejects(save({id:trip.id,revision:0,trip_date:trip.trip_date,vehicle:trip.vehicle}),e=>e.code==='23514');
 await save({...trip,client_start:null,client_end:null,halt_end:null});
 await assert.rejects(save(trip),/already saved/);
 assert.equal((await list()).trips.length,1);
 await db.exec('reset role');
 const claim=()=>one('select fleet_claim(ticket) v from fleet_internal.settings');
 const job=await claim();
 assert.equal(job.trips.length,1);
 assert.equal(await claim(),null);
 await save({...trip,revision:1});
 const finish=job=>one("select fleet_finish($1,$2,'connected',null) v",[job.lease,JSON.stringify(job.trips)]);
 await finish(job);
 assert.equal((await list()).trips[0].synced_revision,0);
 const updated=await claim();
 await finish(updated);
 assert.equal((await list()).trips[0].synced_revision,2);
 assert.equal(await claim(),null);
 }finally{await db.close()}
});
