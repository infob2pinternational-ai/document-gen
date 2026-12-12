import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup,visit,save,review,U,A,B,as,asAdmin,one,count } from './helpers/field-sales-db.mjs';

test('business matching, repeat submissions, contacts, privacy and approval',async()=>{
 const db=await setup();
 try {
  await asAdmin(db);
  for(const file of ['20261112000001_field_visit_daily_calling_handoff','20261212000001_field_visit_interest','20261212000002_field_business_matching']){
    let sql=readFileSync(new URL('../database/migrations/'+file+'.sql',import.meta.url),'utf8');
    sql=sql.replaceAll('45b600ac-f996-413f-a467-a36a798b94a1',A).replaceAll('5fa77dcb-02a8-43f1-a212-3ce64ec474fd',B);
    await db.exec(sql);
  }
  await db.query("insert into customers(company_id,name,location,phone) values ($1,'Mill Road Bakery','Kochi','9444400001')",[A]);
  await db.query("insert into telecalling_entries(company_id,entry_date,company_name,phone,location,call_status) values ($1,current_date,'Old Traders','9444400002','Kochi','Not Called Yet')",[B]);
  const match=async v=>(await one(db,'select field_business_matches($1,$2,$3,$4,$5) r',[v.company_id,v.id,v.business_name,v.location,v.phone])).r;
  const history=async v=>(await one(db,'select field_business_history($1) r',[v.id])).r;
  const a=visit(51,{business_name:'ABC Furniture Pvt Ltd'});
  const b=visit(52,{business_name:'A B C Furnitures'});
  await as(db,U.salesA);
  assert.equal((await match(visit(70,{business_name:'Mill Road Bakery',location:'Kochi'})))[0].reason,'Name and location');
  assert.equal((await match(visit(71,{phone:'09876543210'})))[0].reason,'Phone number');
  assert.equal((await match(visit(72,{business_name:'Old Traders',location:'Kochi'})))[0].remote,true);
  assert.deepEqual(await match(a),[]);
  await save(db,a);
  assert.equal((await save(db,a)).result,'unchanged');
  const [m]=await match(b);
  assert.equal(m.reason,'Similar name and location');
  await assert.rejects(save(db,b),/Possible existing/);
  await assert.rejects(save(db,{...b,business_key:'unrelated',visit_kind:'contact'}),/Match changed/);
  const contact={...b,business_key:m.key,visit_kind:'contact'};
  await save(db,contact);
  assert.equal((await save(db,contact)).result,'unchanged');
  await assert.rejects(history(a),/Office access/);
  await assert.rejects(match({...b,company_id:B}),/denied/);
  await as(db,U.salesB);
  const other=visit(53,{business_name:'ABC Furniture',company_id:B});
  const [r]=await match(other);
  assert.equal(r.remote,true);
  assert.deepEqual(Object.keys(r).sort(),['key','remote']);
  assert.notEqual(r.key,m.key);
  await save(db,{...other,visit_kind:'revisit',business_key:r.key});
  await as(db,U.salesA);
  const repeat=visit(54,{business_name:'ABC Furniture',phone:'+91 '+a.phone,visit_kind:'revisit',business_key:m.key});
  await save(db,repeat);
  await save(db,visit(55,{business_name:'ABC Furniture',visit_kind:'branch',location:'Kochi'}));
  await save(db,visit(56,{business_name:'ABC Furniture',visit_kind:'separate'}));
  await as(db,U.owner);
  assert.equal((await history(a)).length,3);
  await review(db,a.id,'approve');
  await review(db,b.id,'approve');
  assert.equal((await review(db,repeat.id,'approve')).visit.calling_reused,true);
  assert.equal(await count(db,'telecalling_entries','field_visit_id is not null'),2);
  assert.equal((await history(a)).length,3);
  assert.equal((await history(other)).length,1);
 } finally { await db.close(); }
});
