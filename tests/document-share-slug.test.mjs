// Share links by document number (/doc/Qt-2026-277): the database gives each
// document a URL-safe share_slug, clashes between companies get -2, and the
// public lookup by slug returns approved documents only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
let PGlite;
try { ({ PGlite } = await import('@electric-sql/pglite')); } catch { /* optional */ }

const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('share slug per document number, approved-only public lookup', { skip: !PGlite }, async () => {
  const db = new PGlite();
  const owner = '11111111-1111-4111-8111-111111111111';
  const staff = '22222222-2222-4222-8222-222222222222';
  const intl = '44444444-4444-4444-8444-444444444441';
  const media = '44444444-4444-4444-8444-444444444442';
  const login = async (uid, role = 'authenticated') => {
    await db.exec('RESET ROLE');
    await db.query("SELECT set_config('test.uid',$1,false)", [uid]);
    await db.exec(`SET ROLE ${role}`);
  };
  const value = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.value;
  try {
    await db.exec(read('./fixtures/production-document-schema.sql'));
    await db.query('INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ($1,$2,now()),($3,$4,now())',
      [owner, 'sarathjohnpanengadan@gmail.com', staff, 'sivasatheesan33@gmail.com']);
    await db.query('INSERT INTO profiles(id,name) VALUES($1,$2),($3,$4)', [intl, 'B2P International', media, 'B2P Inter-Media Solutions']);
    for (const f of ['20260918000000_live_crm_fields.sql', '20260921000003_document_security_and_leads.sql']) {
      await db.exec(read('../database/migrations/' + f));
    }
    const oldId = '55555555-5555-4555-8555-555555555550';
    await db.query("INSERT INTO documents(id,company_id,document_type,document_number,sequence_number,customer_name,status) VALUES($1,$2,'invoice','INV/1024',1024,'Old','approved')", [oldId, intl]);
    await db.exec(read('../database/migrations/20261204000001_document_share_slug.sql'));
    assert.equal(await value('SELECT share_slug AS value FROM documents WHERE id=$1', [oldId]), 'INV-1024', 'existing documents are backfilled');

    const item = { id: '66666666-6666-4666-8666-666666666666', description: 'Item', quantity: 1, rate: 100, amount: 100 };
    const save = d => value('SELECT save_document_bundle($1,$2,NULL) AS value', [JSON.stringify(d), JSON.stringify([{ ...item, id: crypto.randomUUID() }])]);
    const q = { id: '55555555-5555-4555-8555-555555555551', company_id: intl, document_type: 'quotation', document_number: 'Qt-2026-277', sequence_number: 277, customer_name: 'A', total: 100, subtotal: 100 };
    const clash = { id: '55555555-5555-4555-8555-555555555552', company_id: media, document_type: 'invoice', document_number: 'INV/1024', sequence_number: 1024, customer_name: 'B', total: 50, subtotal: 50 };
    await login(staff);
    await save(q);
    await save(clash);
    await login(owner);
    assert.equal(await value('SELECT share_slug AS value FROM documents WHERE id=$1', [q.id]), 'Qt-2026-277');
    assert.equal(await value('SELECT share_slug AS value FROM documents WHERE id=$1', [clash.id]), 'INV-1024-2', 'same number in the other company');

    await login('', 'anon');
    assert.equal(await value('SELECT get_public_document(NULL,$1) AS value', ['Qt-2026-277']), null, 'not approved yet');
    await login(owner);
    await value('SELECT review_document($1,true) AS value', [q.id]);
    await value('SELECT review_document($1,true) AS value', [clash.id]);
    await login('', 'anon');
    assert.equal((await value('SELECT get_public_document(NULL,$1) AS value', ['Qt-2026-277'])).document.id, q.id);
    assert.equal((await value('SELECT get_public_document(NULL,$1) AS value', ['INV-1024'])).document.id, oldId);
    assert.equal((await value('SELECT get_public_document(NULL,$1) AS value', ['INV-1024-2'])).document.id, clash.id);
    assert.equal((await value('SELECT get_public_document($1,NULL) AS value', [q.id])).document.id, q.id, 'id links still work');
    assert.equal(await value('SELECT get_public_document(NULL,NULL) AS value'), null);

    // Editing a document keeps its slug; changing its number moves the slug.
    await login(staff);
    await save({ ...q, customer_name: 'A2' });
    await login(owner);
    assert.equal(await value('SELECT share_slug AS value FROM documents WHERE id=$1', [q.id]), 'Qt-2026-277');
    await login(staff);
    await save({ ...q, document_number: 'Qt-2026-280' });
    await login(owner);
    assert.equal(await value('SELECT share_slug AS value FROM documents WHERE id=$1', [q.id]), 'Qt-2026-280');
  } finally {
    await db.close();
  }
});
