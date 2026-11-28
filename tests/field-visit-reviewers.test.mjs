// Named office staff as field visit reviewers
// (database/migrations/20261128000001_field_visit_staff_reviewers.sql).
// Runs against PGlite with the same base as the other Field Sales tests, plus the
// Daily Calling handoff. Never touches Supabase or production.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, visit, save, review, convert, U, A, B, as, asAdmin, one, count, ENGINE } from './helpers/field-sales-db.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const HANDOFF = read('../database/migrations/20261112000001_field_visit_daily_calling_handoff.sql');
const REVIEWERS = read('../database/migrations/20261128000001_field_visit_staff_reviewers.sql');
const ROLLBACK = read('../database/rollback/20261128000001_field_visit_staff_reviewers_rollback.sql');

async function withReviewers() {
  const db = await setup();
  await asAdmin(db);
  await db.exec(HANDOFF);
  await db.exec(REVIEWERS);
  return db;
}
async function addReviewer(db, uid, active = true) {
  await asAdmin(db);
  await db.query('INSERT INTO public.field_visit_reviewers (user_id, active) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET active = excluded.active', [uid, active]);
}
async function submitted(db, n, overrides = {}, salesperson = U.salesA) {
  await as(db, salesperson);
  return (await save(db, visit(n, overrides))).visit.id;
}
const canReview = async db => (await one(db, 'SELECT public.can_review_field_visits() AS r')).r;
const visible = async db => Number((await one(db, 'SELECT count(*) AS n FROM public.field_visits')).n);

test(`[${ENGINE}] a staff account that is not on the list still cannot see or review field visits`, async () => {
  const db = await withReviewers();
  try {
    const id = await submitted(db, 1);
    await as(db, U.staffA);
    assert.equal(await canReview(db), false);
    assert.equal(await visible(db), 0);
    await assert.rejects(review(db, id, 'approve'), /Only the owner, an admin or a field visit reviewer/);
  } finally { await db.close(); }
});

test(`[${ENGINE}] a listed staff reviewer sees their company's visits and can approve, handing the visit to Daily Calling`, async () => {
  const db = await withReviewers();
  try {
    const id = await submitted(db, 1);
    await addReviewer(db, U.staffA);
    await as(db, U.staffA);
    assert.equal(await canReview(db), true);
    assert.equal(await visible(db), 1);
    const result = await review(db, id, 'approve');
    assert.equal(result.result, 'approved');
    assert.ok(result.telecalling_entry_id, 'approval handed the visit to Daily Calling');
    await asAdmin(db);
    assert.equal(await count(db, 'public.telecalling_entries', `field_visit_id = '${id}'`), 1);
    const event = await one(db, "SELECT actor_role, actor_id FROM public.field_visit_events WHERE visit_id = $1 AND action = 'approved'", [id]);
    assert.deepEqual(event, { actor_role: 'staff', actor_id: U.staffA }, 'the audit trail names the staff reviewer');
  } finally { await db.close(); }
});

test(`[${ENGINE}] a reviewer can reject and request corrections (with the note still required)`, async () => {
  const db = await withReviewers();
  try {
    const first = await submitted(db, 1);
    const second = await submitted(db, 2);
    await addReviewer(db, U.staffA);
    await as(db, U.staffA);
    await assert.rejects(review(db, first, 'reject'), /A note is required/);
    assert.equal((await review(db, first, 'reject', 'Duplicate of an existing customer')).result, 'rejected');
    assert.equal((await review(db, second, 'request_correction', 'Phone number incomplete')).result, 'correction_requested');
  } finally { await db.close(); }
});

test(`[${ENGINE}] a reviewer only reaches companies they belong to`, async () => {
  const db = await withReviewers();
  try {
    const otherCompany = await submitted(db, 1, { company_id: B }, U.salesB);
    await addReviewer(db, U.staffA);                       // staffA belongs to company A only
    await as(db, U.staffA);
    assert.equal(await visible(db), 0, 'company B visit not visible');
    await assert.rejects(review(db, otherCompany, 'approve'), /Field visit not found/);
    await assert.rejects(one(db, 'SELECT * FROM public.field_visit_assignees($1)', [B]), /Field visit access denied/);
    assert.ok((await db.query('SELECT * FROM public.field_visit_assignees($1)', [A])).rows.length > 0);
  } finally { await db.close(); }
});

test(`[${ENGINE}] a reviewer still cannot convert a visit straight into a lead (owner/admin only)`, async () => {
  const db = await withReviewers();
  try {
    const id = await submitted(db, 1);
    await addReviewer(db, U.staffA);
    await as(db, U.staffA);
    await review(db, id, 'approve');
    await assert.rejects(convert(db, id), /Only the owner or an admin can convert field visits/);
  } finally { await db.close(); }
});

test(`[${ENGINE}] the reviewer list itself cannot be read or changed from the app`, async () => {
  const db = await withReviewers();
  try {
    await addReviewer(db, U.staffA);
    for (const uid of [U.staffA, U.owner, U.salesA, null]) {
      await as(db, uid);
      await assert.rejects(db.query('SELECT * FROM public.field_visit_reviewers'), /permission denied/i);
      await assert.rejects(db.query('INSERT INTO public.field_visit_reviewers (user_id) VALUES ($1)', [U.staffB]), /permission denied/i);
    }
    await as(db, null);
    await assert.rejects(canReview(db), /permission denied/i, 'anonymous callers cannot even ask');
  } finally { await db.close(); }
});

test(`[${ENGINE}] a Field Sales account on the list gets nothing, and a deactivated reviewer loses access`, async () => {
  const db = await withReviewers();
  try {
    const id = await submitted(db, 1);
    await addReviewer(db, U.salesA2);                      // role 'sales', not 'staff'
    await as(db, U.salesA2);
    assert.equal(await canReview(db), false);
    await assert.rejects(review(db, id, 'approve'), /Only the owner, an admin or a field visit reviewer/);

    await addReviewer(db, U.staffA);
    await addReviewer(db, U.staffA, false);
    await as(db, U.staffA);
    assert.equal(await canReview(db), false);
    assert.equal(await visible(db), 0);
  } finally { await db.close(); }
});

test(`[${ENGINE}] owner and admin keep exactly the access they had`, async () => {
  const db = await withReviewers();
  try {
    const one1 = await submitted(db, 1);
    const one2 = await submitted(db, 2);
    for (const [uid, id] of [[U.owner, one1], [U.admin, one2]]) {
      await as(db, uid);
      assert.equal(await canReview(db), true);
      assert.equal((await review(db, id, 'approve')).result, 'approved');
    }
  } finally { await db.close(); }
});

test(`[${ENGINE}] the migration is safe to re-run, and the rollback restores owner/admin-only review`, async () => {
  const db = await withReviewers();
  try {
    const id = await submitted(db, 1);
    await addReviewer(db, U.staffA);
    await asAdmin(db);
    await db.exec(REVIEWERS);                               // re-run: no error, reviewer kept
    await as(db, U.staffA);
    assert.equal(await canReview(db), true);

    await asAdmin(db);
    await db.exec(ROLLBACK);
    assert.equal((await one(db, "SELECT to_regclass('public.field_visit_reviewers') IS NULL AS gone")).gone, true);
    await as(db, U.staffA);
    assert.equal(await visible(db), 0);
    await assert.rejects(review(db, id, 'approve'), /Only the owner or an admin can review field visits/);
    await as(db, U.owner);
    assert.equal((await review(db, id, 'approve')).result, 'approved');
  } finally { await db.close(); }
});
