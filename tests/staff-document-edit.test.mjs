import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { A, B, U, as, asAdmin, count, id, one, setup } from './helpers/field-sales-db.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('Edit requires verified office access, matching company, and a known staff creator', async () => {
  const { outputText } = ts.transpileModule(read('../src/utils/documentAccess.ts'), {
    compilerOptions: { module: ts.ModuleKind.ESNext },
  });
  const { canEditDocument } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
  const doc = { company_id: A, user_id: U.staffA };
  assert.ok(canEditDocument(doc, A, U.staffA, 'staff'));
  assert.ok(!canEditDocument(doc, A, U.staffB, 'staff'));
  assert.ok(!canEditDocument({ company_id: A }, A, U.staffA, 'staff'));
  assert.ok(!canEditDocument(doc, A, undefined, 'staff'));
  assert.ok(!canEditDocument(doc, B, U.staffA, 'staff'));
  for (const role of [undefined, 'sales', 'unknown']) assert.ok(!canEditDocument(doc, A, U.staffA, role));
  for (const role of ['owner', 'admin']) assert.ok(canEditDocument(doc, A, U.owner, role));
});

test('staff corrections are owner-scoped, atomic and update the approved record in place', async () => {
  const db = await setup();
  try {
    await asAdmin(db);
    await db.query('INSERT INTO app_company_members VALUES ($1,$2),($3,$2)', [U.staffB, A, U.admin]);
    await db.exec(read('../database/migrations/20261204000001_document_share_slug.sql'));
    const migration = read('../database/migrations/20261214000001_staff_document_edits.sql');
    const save = async (doc, items, config = null) => (await one(db,
      'SELECT save_document_bundle($1,$2,$3) AS result',
      [JSON.stringify(doc), JSON.stringify(items), config && JSON.stringify(config)])).result;
    const doc = { id: id(310), company_id: A, document_type: 'quotation', document_number: 'Q/310',
      sequence_number: 310, customer_name: 'Original', customer_email: 'before@example.test', total: 80, advance: 20 };
    const line = { id: id(311), description: 'Rental', quantity: 2, rate: 40, amount: 80 };
    const edit = { ...doc, edit_id: doc.id, original_item_ids: [line.id], customer_email: null,
      user_id: U.staffB, created_by_email: 'forged@example.test', status: 'approved', approved_by_email: 'forged' };

    // Start with a real pre-migration approved row. Reapplying must leave it untouched.
    await as(db, U.staffA);
    const created = await save(doc, [line]);
    await as(db, U.owner);
    await db.query('SELECT review_document($1,true)', [doc.id]);
    await asAdmin(db);
    await db.exec(migration);
    await db.exec(migration);
    await as(db, U.staffB);
    assert.equal((await one(db, 'SELECT status FROM documents')).status, 'approved');
    await assert.rejects(save(edit, [line]), /edit denied/);
    await assert.rejects(save(doc, [line]), /edit denied/); // Older clients omit edit_id.
    await assert.rejects(save({ ...doc, company_id: B }, [line]), /edit denied/);
    for (const table of ['documents', 'document_items', 'comparison_document_data']) {
      await assert.rejects(db.query('UPDATE ' + table + ' SET id=id'), /permission denied/);
    }
    const other = { ...doc, id: id(312), document_number: 'Q/312' };
    const otherLine = { ...line, id: id(313) };
    await save(other, [otherLine]);
    await as(db, U.staffA);
    await assert.rejects(save({ ...edit, id: id(320), edit_id: id(320) }, [line]), /unavailable/);
    await assert.rejects(save({ ...edit, original_item_ids: [] }, [line]), /items changed/);
    await assert.rejects(save(edit, [{ ...line, description: 'Rollback' }, otherLine]), /Invalid line item/);
    await assert.rejects(save(edit, [line, line]), /Duplicate line item/);
    await assert.rejects(db.query('SELECT review_document($1,true)', [doc.id]), /Only the owner/);
    assert.equal((await one(db, 'SELECT description FROM document_items WHERE id=$1', [line.id])).description, 'Rental');
    assert.equal((await one(db, 'SELECT status FROM documents WHERE id=$1', [doc.id])).status, 'approved');

    for (let i = 0; i < 2; i++) {
      const updated = await save(edit, [{ ...line, description: 'Corrected' }]);
      assert.equal(updated.id, doc.id);
      assert.equal(updated.user_id, U.staffA);
      assert.equal(updated.created_by_email, created.created_by_email);
      assert.equal(updated.created_at, created.created_at);
      assert.equal(updated.customer_email, null);
      assert.equal(updated.advance, 20);
      assert.equal(updated.status, 'pending_approval');
      assert.equal(updated.approved_at, null);
      assert.equal(updated.approved_by_email, null);
    }
    assert.equal(await count(db, 'documents'), 2);
    assert.equal(await count(db, 'document_items'), 2);
    assert.equal((await one(db, 'SELECT description FROM document_items WHERE id=$1', [line.id])).description, 'Corrected');
    await as(db, null);
    assert.equal((await one(db, 'SELECT get_public_document($1,null) AS result', [doc.id])).result, null);
    await assert.rejects(save(doc, [line]), /permission denied/);
    await as(db, U.admin);
    assert.equal((await save(edit, [line])).user_id, U.staffA);

    await as(db, U.staffA);
    const quote = { ...doc, id: id(314), document_type: 'comparison_invoice', document_number: 'C/314' };
    const config = { options: [{ id: 'one', rows: [{ price: 80 }] }] };
    await save(quote, [], config);
    await as(db, U.owner);
    await db.query('SELECT review_document($1,true)', [quote.id]);
    await as(db, U.staffB);
    await assert.rejects(save(quote, [], config), /edit denied/);
    await as(db, U.staffA);
    await assert.rejects(save(quote, [], null), /Comparison options/);
    assert.equal((await save({ ...quote, edit_id: quote.id }, [], config)).status, 'pending_approval');
    assert.deepEqual((await one(db, 'SELECT options_data FROM comparison_document_data')).options_data, config);
    await asAdmin(db);
    await db.query('UPDATE app_members SET active=false WHERE user_id=$1', [U.staffA]);
    await as(db, U.staffA);
    await assert.rejects(save(edit, [line]), /access denied/);
    await as(db, U.salesA);
    await assert.rejects(save(doc, [line]), /access denied/);
  } finally {
    await db.close();
  }
});
