import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import handler from '../api/owner-evening-report.js';
import { formatOwnerEveningReport } from '../server/ownerEveningReport.js';
import { OWNER_WHATSAPP_NUMBER } from '../server/detailedStaffReport.js';

const original = { ...process.env };
const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const k of Object.keys(process.env)) if (!(k in original)) delete process.env[k];
  Object.assign(process.env, original);
});
const report = {
  day: '2026-12-14',
  arun: { today: 0, total: 20, approved: 3, pending: 17, earlier: 2, last: '2026-12-12', actions: 0 },
  shiva: { entries: 10, connected: 3, interested: 7, leads: 0, completed: 0, overdue: 4, review: 1,
    quotes: 1, quoteValue: 123456, invoices: 0, invoiceValue: 0, sent: 1,
    updates: [['Demo', 'Call tomorrow\n9999999999']], unsent: ['Demo Ltd', 1111] },
  whatsapp: { messages: 10, chats: 7, entered: 2, activePending: 5, activeRead: 4, pending: 145, old: 137, read: 38 }
};
const job = { report, recipient: OWNER_WHATSAPP_NUMBER, preview: false, id: 'arun_shiva_' + report.day };
async function exercise(claim, provider, supplied = randomUUID()) {
  Object.assign(process.env, { SUPABASE_URL: 'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fake',
    BIZYLEAD_API_KEY: 'fake', BIZYLEAD_PHONE_NUMBER_ID: 'test-phone', BIZYLEAD_BASE_URL: 'https://provider.invalid' });
  const sends = [], changes = [];
  globalThis.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (url.endsWith('/rpc/take_owner_evening_report')) {
      assert.deepEqual(body, { p_ticket: supplied });
      return Response.json(claim);
    }
    if (url === 'https://provider.invalid/messages') {
      sends.push(body);
      return provider();
    }
    assert.match(url, /owner_report_dispatches\?id=eq.arun_shiva_2026-12-14&report_type=eq.arun_shiva&status=eq.in_progress/);
    changes.push(body);
    return Response.json([{}]);
  };
  const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.data = value; }, end() {} };
  await handler({ method: 'POST', body: { ticket: supplied, to: 'other', preview: false, text: 'forged' } }, res);
  return { res, sends, changes };
}

test('compact summary keeps shared totals separate, removes contact numbers and handles inactive accounts', () => {
  const text = formatOwnerEveningReport(report);
  for (const label of ['Arun', 'Shiva', '₹1,23,456', 'Entry Pending — 145', '5 (4 read)', 'Call tomorrow', '12 Dec 2026']) assert.ok(text.includes(label));
  assert.doesNotMatch(text, /9999999999|brutt/i);
  assert.doesNotMatch(formatOwnerEveningReport({ ...report, shiva: null }), /Demo|₹1,23,456/);
});

test('forged, expired, duplicate and preview tickets cannot send or expose report data', async () => {
  for (const [claim, code] of [[null, 403], [{duplicate:true}, 200], [{ ...job, preview:true }, 200], [{ ...job, recipient:'wrong' }, 503]]) {
    const {res, sends, changes} = await exercise(claim);
    assert.equal(res.code, code);
    assert.equal(sends.length + changes.length, 0);
    assert.doesNotMatch(JSON.stringify(res), /Demo|SHIVA/);
  }
  assert.equal((await exercise(job, null, 'bad')).res.code, 403);
});

test('one owner message, fixed destination, tracks actual provider ID as sent only', async () => {
  const {res, sends, changes} = await exercise(job, () => Response.json({ messageId:'wamid.example' }));
  assert.equal(res.code, 200);
  assert.equal(sends.length, 1);
  assert.equal(sends[0].to, OWNER_WHATSAPP_NUMBER);
  assert.equal(sends[0].text, formatOwnerEveningReport(report));
  assert.deepEqual(changes[0].message_ids, ['wamid.example']);
  assert.equal(changes[0].status, 'sent');
});

test('provider refusal or uncertainty is never retried or reported as delivered', async () => {
  for (const [provider, state] of [
    [() => Response.json({error:{code:131047}},{status:400}),'failed'],
    [() => Response.json({success:true}),'requires_manual_review'],
    [() => { throw new Error('timeout'); },'requires_manual_review']
  ]) {
    const {res,sends,changes} = await exercise(job,provider);
    assert.equal(res.code,502);
    assert.equal(sends.length,1);
    assert.equal(changes[0].status,state);
  }
});
