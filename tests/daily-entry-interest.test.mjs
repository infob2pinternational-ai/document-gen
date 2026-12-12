import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup,visit,save,review,U,A,B,as,asAdmin,one } from './helpers/field-sales-db.mjs';

test('Daily Entry ratings are scoped to the company and approved visit, including repeat calls',async()=>{
  const db=await setup();
  try {
    await asAdmin(db);
    for(const file of ['20261112000001_field_visit_daily_calling_handoff','20261212000001_field_visit_interest','20261212000002_field_business_matching','20261212000003_daily_entry_interest']){
      await db.exec(readFileSync(new URL('../database/migrations/'+file+'.sql',import.meta.url),'utf8'));
    }
    const ids=[];
    for(const [i,level] of ['Hot','Warm','Cold',null].entries()){
      await as(db,U.salesA);
      const v=visit(i+1,{interest_level:level});
      await save(db,v);
      await as(db,U.owner);
      ids.push((await review(db,v.id,'approve')).telecalling_entry_id);
    }
    const ratings=async company=>(await db.query('select * from daily_entry_interest($1,$2::uuid[]) order by array_position($2::uuid[],entry_id)',[company,ids])).rows;
    await as(db,U.staffA);
    assert.deepEqual((await ratings(A)).map(x=>x.interest_level),['Hot','Warm','Cold',null]);
    await as(db,U.staffB);
    assert.deepEqual(await ratings(A),[]);
    assert.deepEqual(await ratings(B),[]);
    await as(db,U.salesA);
    assert.deepEqual(await ratings(A),[]);
    const key=(await one(db,'select business_key from field_visits where id=$1',[visit(1).id])).business_key;
    const again=visit(5,{business_name:visit(1).business_name,phone:visit(1).phone,interest_level:'Cold',visit_kind:'revisit',business_key:key});
    await save(db,again);
    await as(db,U.owner);
    assert.equal((await ratings(A))[0].interest_level,'Hot');
    await review(db,again.id,'approve');
    assert.equal((await ratings(A))[0].interest_level,'Cold');
  } finally { await db.close(); }
});
