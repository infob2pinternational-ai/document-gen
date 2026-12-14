import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, asAdmin, one, U, A } from './helpers/field-sales-db.mjs';

const migration = name => readFileSync(new URL('../database/migrations/' + name + '.sql', import.meta.url),'utf8');
test('evening report isolates staff, restricts dispatch and consumes one live ticket per date', async () => {
  const db = await setup();
  try {
    await asAdmin(db);
    await db.exec(migration('20261214000003_whatsapp_entry_pending'));
    await db.exec(migration('20261214000004_owner_evening_report'));
    await db.query("UPDATE auth.users SET email='arundasb2pinternational@gmail.com' WHERE id=$1",[U.salesA]);
    await db.query("UPDATE auth.users SET email='sivasatheesan33@gmail.com' WHERE id=$1",[U.staffA]);
    await db.query(`INSERT INTO telecalling_entries(company_id,company_name,call_status,feedback,phone,created_by) VALUES
        ($1,'A','Interested / Details Shared','no respond','9000000111',$2),
        ($1,'B','Connected','unrelated','9000000222',$3)`, [A,U.staffA,U.staffB]);
    const snapshot = async () => (await one(db,'SELECT owner_evening.snapshot() AS s')).s;
    const data = await snapshot();
    assert.equal(data.shiva.entries, 1);
    assert.equal(data.shiva.review, 1);
    assert.equal(data.shiva.connected, 0);
    assert.equal(data.arun.total, 0);
    await db.query("UPDATE auth.users SET banned_until=now()+interval '1 day' WHERE id=$1",[U.staffA]);
    assert.equal((await snapshot()).shiva, null);
    for (const role of ['anon','authenticated']) {
      assert.equal((await one(db, "SELECT has_schema_privilege($1,'owner_evening','USAGE') AS ok",[role])).ok,false);
      assert.equal((await one(db,"SELECT has_function_privilege($1,'public.take_owner_evening_report(uuid)','EXECUTE') AS ok",[role])).ok,false);
    }
    await assert.rejects(db.query("SELECT owner_evening.request_report($1::date-1,false)",[data.day]), /Not due/);
    // Simulate internal jobs without enabling network calls, regardless of the test clock.
    const ticket = async (preview,age=0) => (await one(db,`INSERT INTO owner_evening.requests(report_date,preview,created_at)
      VALUES ($1,$2,now()-make_interval(mins=>$3)) RETURNING ticket`,[data.day,preview,age])).ticket;
    const take = async token => (await one(db,'SELECT public.take_owner_evening_report($1) AS job',[token])).job;
    assert.equal(await take(await ticket(false,6)),null);
    const dry = await ticket(true);
    assert.equal((await take(dry)).preview,true);
    assert.equal(await take(dry),null);
    assert.equal((await one(db,'SELECT owner_evening.receipt($1) AS r',[data.day])).r,null);
    assert.equal((await take(await ticket(false))).preview,false);
    assert.equal((await take(await ticket(false))).duplicate,true);
    await db.query(`UPDATE owner_report_dispatches SET status='sent',message_ids='["demo"]' WHERE report_type='arun_shiva'`);
    await db.exec(`INSERT INTO whatsapp_webhooks_log (event_type,payload)
      VALUES ('bizylead_webhook','{"event":"status","data":{"messageId":"other","status":"failed"}}'),
             ('bizylead_webhook','{"event":"status","data":{"messageId":"demo","status":"delivered"}}')`);
    assert.equal((await one(db,'SELECT owner_evening.receipt($1) AS r',[data.day])).r.receipt,'delivered');
  } finally { await db.close(); }
});
