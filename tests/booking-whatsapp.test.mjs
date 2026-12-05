// Booking confirmation on WhatsApp: who can be sent one, and what it says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const asModule = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
let code = ts.transpileModule(readFileSync(new URL('../src/utils/bookingWhatsApp.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } }).outputText;
code = code.replaceAll("'./whatsappShare'", JSON.stringify(asModule(
  "export function normalizeIndianPhone(p) { let c = p.replace(/\\D/g, ''); if (c.length === 10) c = '91' + c; return c; }")));
const { buildBookingConfirmationMessage, canSendBookingConfirmation } = await import(asModule(code));

const booking = {
  id: 'b1', booking_number: 'BKG-1003', customer_name: 'Arun Kumar', customer_phone: '98470 12345',
  resource_name: '3 Side LED Van', vehicle_service_type: '3 Side LED Van', start_date: '2026-12-05', end_date: '2026-12-06',
  number_of_days: 2, location: 'Kochi', driver_or_operator: 'Ravi', status: 'CONFIRMED', notes: 'internal note'
};

test('a confirmed booking message has the booking details and the company name', () => {
  const { message, cleanPhone } = buildBookingConfirmationMessage(booking, 'B2P International');
  assert.equal(cleanPhone, '919847012345');
  for (const part of ['*Booking Confirmed* ✅', 'Dear Arun Kumar,', 'Greetings from B2P International.', 'Booking No.: BKG-1003',
    'Service: 3 Side LED Van', 'Dates: 05/12/2026 to 06/12/2026 (2 days)', 'Location: Kochi', 'Driver / Crew: Ravi']) {
    assert.ok(message.includes(part), `missing: ${part}`);
  }
  assert.ok(!message.includes('internal note'), 'internal notes are never sent to the customer');
});

test('one-day and tentative bookings read correctly; no driver line when none is set', () => {
  const { message } = buildBookingConfirmationMessage({ ...booking, end_date: '2026-12-05', number_of_days: 1, status: 'TENTATIVE', driver_or_operator: '' }, 'B2P Inter-Media Solutions');
  assert.ok(message.includes('*Booking Reserved* (awaiting your confirmation)'));
  assert.ok(message.includes('Dates: 05/12/2026 (1 day)'));
  assert.ok(message.includes('Please reply to confirm'));
  assert.ok(!message.includes('Driver / Crew'));
});

test('only live bookings with a phone number can be confirmed', () => {
  assert.equal(canSendBookingConfirmation(booking), true);
  assert.equal(canSendBookingConfirmation({ ...booking, status: 'TENTATIVE' }), true);
  assert.equal(canSendBookingConfirmation({ ...booking, status: 'CANCELLED' }), false);
  assert.equal(canSendBookingConfirmation({ ...booking, status: 'COMPLETED' }), false);
  assert.equal(canSendBookingConfirmation({ ...booking, customer_phone: '' }), false);
  assert.equal(canSendBookingConfirmation({ ...booking, customer_phone: '12345' }), false);
});
