// My Day: which work appears, in which section, and for whom.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const asModule = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const transpile = p => ts.transpileModule(readFileSync(new URL(p, import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } }).outputText;
let code = transpile('../src/utils/myDay.ts');
code = code.replaceAll("'../types'", JSON.stringify(asModule('export const isUnresolvedStatus = s => ["Follow-up Required","Call Back","Not Called Yet"].includes(s);')));
const { buildDaySections } = await import(asModule(code));

const TODAY = '2026-12-04';
const base = {
  today: TODAY, isOwnerOrAdmin: true, followUps: [], quotations: [], bookings: [], documents: [],
  callbackEntries: [], unreadChats: []
};
const sec = (sections, id) => sections.find(s => s.id === id);

test('overdue and today follow-ups are split, and done ones are left out', () => {
  const s = buildDaySections({ ...base, followUps: [
    { id: 'a', customer_name: 'Old', due_date: '2026-12-01', due_time: '10:00', reason: 'call', status: 'PENDING', assigned_staff_email: 'x@b2p.com' },
    { id: 'b', customer_name: 'Today', due_date: TODAY, due_time: '09:00', reason: 'quote', status: 'PENDING', assigned_staff_email: 'x@b2p.com' },
    { id: 'c', customer_name: 'Done', due_date: TODAY, status: 'COMPLETED', assigned_staff_email: 'x@b2p.com' },
    { id: 'd', customer_name: 'Snoozed', due_date: TODAY, status: 'SNOOZED', assigned_staff_email: 'x@b2p.com' }
  ]});
  assert.deepEqual(sec(s, 'overdue').items.map(i => i.title), ['Old']);
  assert.equal(sec(s, 'overdue').items[0].urgent, true);
  assert.deepEqual(sec(s, 'followups').items.map(i => i.title), ['Today']);
});

test('staff see only their own follow-ups and quotations', () => {
  const input = { ...base, isOwnerOrAdmin: false, scopeEmail: 'staff@b2p.com',
    followUps: [
      { id: 'a', customer_name: 'Mine', due_date: TODAY, status: 'PENDING', assigned_staff_email: 'staff@b2p.com' },
      { id: 'b', customer_name: 'Theirs', due_date: TODAY, status: 'PENDING', assigned_staff_email: 'other@b2p.com' }
    ],
    quotations: [
      { id: 'q1', quotation_number: 'Qt-1', customer_name: 'Mine', approval_status: 'DRAFT', created_by_email: 'staff@b2p.com' },
      { id: 'q2', quotation_number: 'Qt-2', customer_name: 'Theirs', approval_status: 'DRAFT', created_by_email: 'other@b2p.com' }
    ] };
  const s = buildDaySections(input);
  assert.deepEqual(sec(s, 'followups').items.map(i => i.title), ['Mine']);
  assert.deepEqual(sec(s, 'quotations').items.map(i => i.title), ['Prepare quotation for Mine']);
});

test('quotations: drafts to prepare, approved ones to send, waiting ones only for owner', () => {
  const quotations = [
    { id: 'q1', quotation_number: 'Qt-1', customer_name: 'Draft', approval_status: 'DRAFT', created_by_email: 'a@b' },
    { id: 'q2', quotation_number: 'Qt-2', customer_name: 'Approved', approval_status: 'APPROVED', created_by_email: 'a@b' },
    { id: 'q3', quotation_number: 'Qt-3', customer_name: 'Sent', approval_status: 'APPROVED', sent_at: '2026-12-03', created_by_email: 'a@b' },
    { id: 'q4', quotation_number: 'Qt-4', customer_name: 'Waiting', approval_status: 'WAITING_APPROVAL', created_by_email: 'a@b' }
  ];
  const owner = buildDaySections({ ...base, quotations });
  assert.deepEqual(sec(owner, 'quotations').items.map(i => i.title),
    ['Prepare quotation for Draft', 'Send approved quotation to Approved', 'Approve quotation for Waiting']);
  const staff = buildDaySections({ ...base, isOwnerOrAdmin: false, scopeEmail: 'a@b', quotations });
  assert.ok(!staff.some(s => s.items.some(i => i.title.startsWith('Approve'))), 'staff do not see approvals');
});

test('callbacks only for today and only unresolved statuses', () => {
  const s = buildDaySections({ ...base, callbackEntries: [
    { id: 'e1', company_name: 'Shop A', phone: '1', call_status: 'Call Back', entry_date: TODAY },
    { id: 'e2', company_name: 'Shop B', phone: '2', call_status: 'Connected', entry_date: TODAY },
    { id: 'e3', company_name: 'Shop C', phone: '3', call_status: 'Call Back', entry_date: '2026-12-02' }
  ]});
  assert.deepEqual(sec(s, 'callbacks').items.map(i => i.title), ['Shop A']);
});

test('bookings running today, cancelled and finished ones left out', () => {
  const s = buildDaySections({ ...base, bookings: [
    { id: 'b1', resource_name: '3 Side LED Van', customer_name: 'A', booking_number: 'BKG-1', location: 'Kochi', start_date: '2026-12-03', end_date: '2026-12-05', status: 'CONFIRMED' },
    { id: 'b2', resource_name: 'LED Wall', customer_name: 'B', booking_number: 'BKG-2', start_date: TODAY, end_date: TODAY, status: 'CANCELLED' },
    { id: 'b3', resource_name: 'Lookwalker', customer_name: 'C', booking_number: 'BKG-3', start_date: '2026-12-10', end_date: '2026-12-11', status: 'CONFIRMED' }
  ]});
  assert.deepEqual(sec(s, 'bookings').items.map(i => i.title), ['3 Side LED Van · A']);
});

test('document approvals and unread chats', () => {
  const docs = [{ id: 'd1', document_number: 'INV/1', customer_name: 'X', status: 'pending_approval' }];
  const chats = [{ id: 'c1', customer_name: 'Ravi', unread_count: 2, last_message: 'hello' }, { id: 'c2', customer_name: 'Read', unread_count: 0 }];
  const owner = buildDaySections({ ...base, documents: docs, unreadChats: chats });
  assert.deepEqual(sec(owner, 'approvals').items.map(i => i.title), ['Approve INV/1']);
  assert.deepEqual(sec(owner, 'whatsapp').items.map(i => i.title), ['Ravi']);
  const staff = buildDaySections({ ...base, isOwnerOrAdmin: false, scopeEmail: 'a@b', documents: docs });
  assert.equal(sec(staff, 'approvals'), undefined);
});

test('empty sections are not shown', () => {
  assert.deepEqual(buildDaySections(base), []);
});

test('the greeting follows the time of day and uses the first name', async () => {
  const { dayGreeting } = await import(asModule(transpile('../src/utils/myDay.ts').replaceAll("'../types'", JSON.stringify(asModule('export const isUnresolvedStatus = () => false;')))));
  assert.deepEqual(dayGreeting(9, 'franson.puthukkara@gmail.com', 3), { headline: 'Good morning, Franson!', line: 'You have 3 things to take care of today. Have a wonderful day!' });
  assert.equal(dayGreeting(14, 'staff@b2p.com', 1).headline, 'Good afternoon, Staff!');
  assert.equal(dayGreeting(20, 'owner@b2p.com', 0).headline, 'Good evening, Sarath!');
  assert.equal(dayGreeting(8, 'sivasatheesan33@gmail.com', 0).headline, 'Good morning, Siva!', 'a known login uses its first name');
  assert.equal(dayGreeting(8, 'staff99@b2p.com', 0).headline, 'Good morning!', 'numbers in a login name are not used');
  assert.equal(dayGreeting(8, undefined, 0).line, 'Nothing is waiting for you today. Enjoy your day!');
});
