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

test('list previews drop the old "open Bizylead" hint', () => {
  assert.equal(inbox.withoutMediaHint('🎤 Voice note (open Bizylead to view)'), '🎤 Voice note');
  assert.equal(inbox.withoutMediaHint('📷 Photo (open Bizylead to view)'), '📷 Photo');
  assert.equal(inbox.withoutMediaHint('Hello'), 'Hello');
  assert.equal(inbox.withoutMediaHint(null), '');
});

test('a WhatsApp chat becomes a "not called yet" Daily Entry with its latest message as the note', () => {
  assert.equal(inbox.dailyEntryPhone('919495110271'), '9495110271');
  assert.equal(inbox.dailyEntryPhone('+91 94951 10271'), '9495110271');
  assert.equal(inbox.dailyEntryPhone('14155552671'), '14155552671', 'other countries keep their code');
  const entry = inbox.dailyEntryFromChat(
    { customer_name: 'Mohandas Galaxy', company_name: null, phone: '919495110271' },
    [
      { sender_type: 'customer', text: 'LED wall rate?', timestamp: '2026-11-29T10:00:00Z' },
      { sender_type: 'staff', text: 'Sure', timestamp: '2026-11-29T11:00:00Z' },
      { sender_type: 'customer', text: '🎤 Voice note (open Bizylead to view)', timestamp: '2026-11-29T12:00:00Z' },
      { sender_type: 'customer', text: 'older', timestamp: '2026-11-28T10:00:00Z' },
    ],
    { companyId: 'c1', entryDate: '2026-12-02', userId: 'u1', userEmail: 'siva@example.com' }
  );
  assert.deepEqual(entry, {
    company_id: 'c1', entry_date: '2026-12-02', company_name: 'Mohandas Galaxy', contact_person: 'Mohandas Galaxy',
    phone: '9495110271', call_status: 'Not Called Yet', feedback: 'WhatsApp enquiry: 🎤 Voice note',
    requirements: [], requirement_other: null,
    created_by: 'u1', created_by_email: 'siva@example.com', created_by_name: 'siva'
  });
  const withServices = inbox.dailyEntryFromChat({ customer_name: 'A', company_name: null, phone: '919000000000' }, [],
    { companyId: 'c1', entryDate: '2026-12-02', services: ['led_wall_display_rental', 'other', 'led_wall_display_rental'], otherService: '  Stage setup ' });
  assert.deepEqual(withServices.requirements, ['led_wall_display_rental', 'other']);
  assert.equal(withServices.requirement_other, 'Stage setup');
  assert.equal(inbox.dailyEntryFromChat({ customer_name: 'A', phone: '1' }, [], { companyId: 'c1', entryDate: 'd', services: ['brand_promotion'], otherService: 'x' }).requirement_other, null,
    'an "other" description is only kept when Other is ticked');
  const bare = inbox.dailyEntryFromChat({ customer_name: '', company_name: 'Acme', phone: '919000000000' }, [], { companyId: 'c1', entryDate: '2026-12-02' });
  assert.equal(bare.company_name, 'Acme');
  assert.equal(bare.contact_person, null);
  assert.equal(bare.feedback, 'WhatsApp enquiry');
});

test('Save as Lead notes are the customer\'s own recent messages, oldest first, not our last reply', () => {
  const notes = inbox.leadNotesFromChat([
    { sender_type: 'customer', text: 'LED wall rate?', timestamp: '2026-11-29T10:00:00Z' },
    { sender_type: 'staff', text: '110 per sq.ft', timestamp: '2026-11-29T11:00:00Z' },
    { sender_type: 'customer', text: '📷 Photo (open Bizylead to view)', timestamp: '2026-11-29T12:00:00Z' },
    { sender_type: 'customer', text: 'Need it on 20 Dec in Kochi', timestamp: '2026-11-29T11:30:00Z' },
    { sender_type: 'system', text: 'Chat assigned', timestamp: '2026-11-29T13:00:00Z' },
  ]);
  assert.equal(notes, 'LED wall rate?\nNeed it on 20 Dec in Kochi\n📷 Photo');
  assert.equal(inbox.leadNotesFromChat([{ sender_type: 'staff', text: 'Hi', timestamp: '2026-11-29T10:00:00Z' }]), '');
  const many = Array.from({ length: 8 }, (_, i) => ({ sender_type: 'customer', text: `m${i}`, timestamp: `2026-11-29T10:0${i}:00Z` }));
  assert.equal(inbox.leadNotesFromChat(many), 'm3\nm4\nm5\nm6\nm7', 'only the last five');
});

test('entry pending is independent of read and resolve, and excludes completed or outbound chats', () => {
  const chat = { pending_since: '2026-12-13T12:00:00Z', unread_count: 0, status: 'resolved' };
  const matches = c => inbox.conversationMatchesFilter(c, 'pending', me);
  assert.ok(matches(chat));
  for (const call_result of ['busy', 'no_answer', 'not_reachable', 'callback']) {
    assert.ok(matches({ ...chat, call_result }));
  }
  for (const patch of [{ pending_since: null }, { daily_entry_date: '2026-12-13' }, { lead_id: 'lead' }]) {
    assert.equal(matches({ ...chat, ...patch }), false);
    assert.equal(inbox.pendingSummary({ ...chat, ...patch }), null);
  }
});

test('callbacks become due on time and pending age survives staff activity', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');
  const chat = { pending_since: '2026-12-13T12:00:00Z', call_result: 'callback',
    callback_at: new Date(now).toISOString(), call_actor: me, call_at: new Date(now - 1000).toISOString() };
  assert.deepEqual(inbox.pendingSummary(chat, now - 1), { due: false, overdue: false, label: 'Call Back Later' });
  assert.deepEqual(inbox.pendingSummary(chat, now), { due: true, overdue: true, label: 'Call back now' });
  assert.equal(inbox.pendingStaff(chat), me.toLowerCase());
  assert.equal(inbox.pendingStaff({ ...chat, assigned_staff_email: 'Other@example.com' }), 'other@example.com');
  assert.equal(inbox.pendingStaff({ ...chat, call_result: null }), '');
});
