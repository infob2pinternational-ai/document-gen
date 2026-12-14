// Runs only against the isolated PostgreSQL fixture, never a hosted CRM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, as, asAdmin, U, A, EMAIL, LEAD_A, one, count } from './helpers/field-sales-db.mjs';

const migration = readFileSync(new URL('../database/migrations/20261214000003_whatsapp_entry_pending.sql', import.meta.url), 'utf8');

test('WhatsApp call results, access controls, dismissal, repeat enquiry and entry matching', async () => {
  const db = await setup();
  try {
    await asAdmin(db);
    const { id } = await one(db, `INSERT INTO whatsapp_conversations(company_id,customer_name,phone,unread_count)
      VALUES ($1,'Sample','919000001234',1) RETURNING id`, [A]);
    const inbound = () => db.query(`INSERT INTO whatsapp_messages(conversation_id,company_id,sender_name,sender_type)
      VALUES ($1,$2,'Sample','customer')`, [id, A]);
    const chat = () => one(db, `SELECT *, last_customer_at::text AS inbound, call_at::text AS previous
      FROM whatsapp_entry_inbox WHERE id=$1`, [id]);
    const record = (row, status, at = null) => db.query('SELECT record_whatsapp_call($1,$2,$3,$4,$5)',
      [id, status, at, row.inbound, row.previous]);
    await db.exec(migration);
    await as(db, U.staffA);
    assert.equal((await chat()).pending_since, null);
    await inbound();
    await db.query("UPDATE whatsapp_conversations SET unread_count=0,status='resolved' WHERE id=$1", [id]);
    const initial = await chat();
    assert.ok(initial.pending_since);
    const before = await count(db, 'telecalling_entries');
    await assert.rejects(record(initial, 'callback'), { code: '22023' });
    await assert.rejects(record(initial, 'callback', '2000-01-01'), { code: '22023' });
    await assert.rejects(record(initial, 'invalid'), { code: '22023' });
    await record(initial, 'busy');
    assert.equal((await chat()).call_actor, EMAIL.staffA);
    await assert.rejects(record(initial, 'not_required'), { code: 'PT409' });
    await assert.rejects(db.query("UPDATE whatsapp_call_state SET actor_email='forged'"), { code: '42501' });
    const busy = await chat();
    for (const user of [U.staffB, U.salesA, U.nobody]) {
      await as(db, user);
      assert.equal(await chat(), undefined);
      assert.equal(await count(db, 'whatsapp_call_state'), 0);
      await assert.rejects(record(busy, 'busy'), { code: '42501' });
    }
    await as(db, null);
    await assert.rejects(chat(), { code: '42501' });
    await assert.rejects(record(busy, 'busy'), { code: '42501' });
    await as(db, U.owner);
    await record(busy, 'callback', '2099-01-01');
    assert.ok((await chat()).callback_at);
    await record(await chat(), 'not_required');
    assert.equal((await chat()).pending_since, null);
    await inbound();
    assert.ok((await chat()).pending_since);
    assert.equal((await chat()).call_result, null);
    await record(await chat(), 'not_required');
    await record(await chat(), 'restore');
    assert.ok((await chat()).pending_since);
    await as(db, U.staffA);
    assert.equal(await count(db, 'telecalling_entries'), before);
    await db.query('UPDATE whatsapp_conversations SET lead_id=$1 WHERE id=$2', [LEAD_A, id]);
    assert.equal((await chat()).pending_since, null);
    await db.query('UPDATE whatsapp_conversations SET lead_id=NULL WHERE id=$1', [id]);
    await db.query(`INSERT INTO telecalling_entries(company_id,company_name,phone,other_phone,call_status,feedback)
      VALUES ($1,'Example','8000001234','+91 90000 01234','Connected','Details recorded')`, [A]);
    assert.equal((await chat()).pending_since, null);
    assert.equal((await chat()).daily_entry_status, 'Connected');
  } finally {
    await db.close();
  }
});
