// Field staff follow-up reminders: which visits are due, the notification
// each salesperson gets, and that the daily job only runs for the scheduler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReminders, dueVisits, indiaToday } from '../server/followupReminders.js';

const TODAY = '2026-12-05';
const visit = (over = {}) => ({ id: Math.random().toString(36).slice(2), business_name: 'Shop', phone: '9847012345', salesperson_id: 'u1', follow_up_date: TODAY, status: 'submitted', ...over });

test('India date is used, not the server clock date', () => {
  assert.equal(indiaToday(new Date('2026-12-04T19:00:00Z')), '2026-12-05', '00:30 in India is already the next day');
  assert.equal(indiaToday(new Date('2026-12-05T17:00:00Z')), '2026-12-05');
});

test('only today, only with a salesperson, rejected visits dropped', () => {
  const visits = [
    visit({ business_name: 'Due' }),
    visit({ business_name: 'Tomorrow', follow_up_date: '2026-12-06' }),
    visit({ business_name: 'Rejected', status: 'rejected' }),
    visit({ business_name: 'Nobody', salesperson_id: null }),
    visit({ business_name: 'Converted', status: 'converted' })
  ];
  assert.deepEqual(dueVisits(visits, TODAY).map(v => v.business_name), ['Due', 'Converted']);
});

test('one notification per salesperson, listing their clients', () => {
  const reminders = buildReminders([
    visit({ business_name: 'Sree Kalyan', phone: '9847000001' }),
    visit({ business_name: 'Malabar Hotels', phone: '' }),
    visit({ business_name: 'Other person', salesperson_id: 'u2' })
  ], TODAY);
  assert.equal(reminders.length, 2);
  const mine = reminders.find(r => r.userId === 'u1');
  assert.equal(mine.title, 'Follow-ups today (2)');
  assert.equal(mine.body, 'Sree Kalyan · 9847000001, Malabar Hotels. Tap to open your visits.');
  assert.equal(reminders.find(r => r.userId === 'u2').title, 'Follow-up today');
});

test('long lists are shortened', () => {
  const reminders = buildReminders(['A', 'B', 'C', 'D', 'E'].map(n => visit({ business_name: n, phone: '' })), TODAY);
  assert.equal(reminders[0].body, 'A, B, C and 2 more. Tap to open your visits.');
});

test('the daily job refuses callers without the scheduler secret', async () => {
  process.env.FIREBASE_PROJECT_ID = 'p'; process.env.FIREBASE_CLIENT_EMAIL = 'e'; process.env.FIREBASE_PRIVATE_KEY = 'k';
  process.env.CRON_SECRET = 'right-secret';
  const { default: handler } = await import('../api/followup-reminders.js');
  const call = async headers => {
    const res = { code: 0, body: null, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ method: 'GET', query: {}, headers }, res);
    return res.code;
  };
  assert.equal(await call({}), 401);
  assert.equal(await call({ authorization: 'Bearer wrong' }), 401);
  const res = { code: 0, setHeader() {}, status(c) { this.code = c; return this; }, json() { return this; } };
  await handler({ method: 'DELETE', query: {}, headers: {} }, res);
  assert.equal(res.code, 405);
});
