import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const asModule = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const source = ts.transpileModule(readFileSync(new URL('../src/utils/whatsappInbox.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const inbox = await import(asModule(source));

const me = 'Me@Example.com';

test('open / mine / resolved / all filters', () => {
  const chats = [
    { id: 'a', status: 'open', assigned_staff_email: 'me@example.com' },
    { id: 'b', status: 'resolved', assigned_staff_email: 'me@example.com' },
    { id: 'c' },                                   // old row without a status counts as open
    { id: 'd', status: 'pending', assigned_staff_email: 'siva@example.com' }
  ];
  const ids = f => chats.filter(c => inbox.conversationMatchesFilter(c, f, me)).map(c => c.id);
  assert.deepEqual(ids('open'), ['a', 'c', 'd']);
  assert.deepEqual(ids('mine'), ['a']);            // resolved chats drop out of "Mine"
  assert.deepEqual(ids('resolved'), ['b']);
  assert.deepEqual(ids('all'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(chats.filter(c => inbox.conversationMatchesFilter(c, 'mine', '')).map(c => c.id), []);
});

test('24-hour reply window follows the customer\'s last message only', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  const msg = (sender_type, timestamp) => ({ sender_type, timestamp });
  assert.equal(inbox.replyWindowClosed([], now), 'never');
  assert.equal(inbox.replyWindowClosed([msg('staff', '2026-11-29T11:00:00Z')], now), 'never');
  assert.equal(inbox.replyWindowClosed([msg('customer', '2026-11-28T13:00:00Z')], now), null);
  // staff replies do not reopen the window
  const closed = inbox.replyWindowClosed([msg('customer', '2026-11-27T10:00:00Z'), msg('staff', '2026-11-29T11:00:00Z')], now);
  assert.equal(closed.toISOString(), '2026-11-28T10:00:00.000Z');
});

test('assignee list: me plus staff already seen, no duplicates or non-emails', () => {
  const list = inbox.assigneeOptions(me,
    [{ assigned_staff_email: 'siva@example.com' }, { assigned_staff_email: 'me@example.com' }, {}],
    [{ sender_type: 'staff', sender_email: 'anu@example.com' }, { sender_type: 'customer', sender_email: 'x@y.com' }, { sender_type: 'staff', sender_email: 'bot' }]);
  assert.deepEqual(list, ['anu@example.com', me, 'siva@example.com']);
  assert.equal(inbox.staffLabel('sivasatheesan@gmail.com'), 'sivasatheesan');
});

test('avatar initials and colour are stable per contact', () => {
  assert.equal(inbox.initials('Rahul Menon'), 'RM');
  assert.equal(inbox.initials('anjali'), 'AN');
  assert.equal(inbox.initials('Thrissur Pooram Committee'), 'TC');
  assert.equal(inbox.initials('+91 98460'), '99');
  assert.equal(inbox.initials(''), '#');
  assert.equal(inbox.avatarHue('Rahul Menon'), inbox.avatarHue('Rahul Menon'));
});

test('list and separator day labels', () => {
  const now = new Date(2026, 10, 29, 15, 0).getTime();
  const at = (d, h = 10) => new Date(2026, 10, d, h, 5).toISOString();
  assert.match(inbox.listTimeLabel(at(29), now), /10:05/);
  assert.equal(inbox.listTimeLabel(at(28), now), 'Yesterday');
  assert.equal(inbox.dayLabel(at(29), now), 'Today');
  assert.equal(inbox.dayLabel(at(28), now), 'Yesterday');
  assert.match(inbox.listTimeLabel(at(10), now), /10/);
  assert.equal(inbox.listTimeLabel('not a date', now), '');
  assert.ok(inbox.sameDay(at(29, 1), at(29, 23)));
  assert.ok(!inbox.sameDay(at(29), at(28)));
});
