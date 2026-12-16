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
const { buildBookingConfirmationMessage, canSendBookingConfirmation, validBalance } = await import(asModule(code));

const booking = {
  id: 'b1', booking_number: 'BKG-1003', customer_name: 'Arun Kumar', customer_phone: '90000 00000',
  resource_name: '3 Side LED Van', vehicle_service_type: '3 Side LED Van', start_date: '2026-12-05', end_date: '2026-12-06',
  number_of_days: 2, location: 'Kochi', driver_or_operator: 'Ravi', status: 'CONFIRMED', notes: 'internal note'
};

test('confirmed booking follows the customer template with no internal details', () => {
  const wall = { ...booking, service_required: 'LED Wall', location: 'Kerala', start_date: '2026-12-19', end_date: '2026-12-19' };
  const { message, cleanPhone } = buildBookingConfirmationMessage(wall, 'B2P International', '9000011111', { status: 'paid' });
  assert.equal(cleanPhone, '919000000000');
  assert.equal(message, `*Booking Confirmed ✅*

Dear Arun Kumar,

Greetings from *B2P International*! Your booking has been confirmed. Here are your details:

- *Booking No.:* BKG-1003
- *Service:* LED Wall
- *Date:* 19/12/2026 (1 Day)
- *Location:* Kerala
- *Payment Status:* Paid

If you need to make any changes to your dates or schedule, please reply to this message or call us at *+91 90000 11111*.

Thank you for choosing B2P International!

Warm regards,
*Team B2P International*`);
});

test('multi-day advance uses the balance supplied by staff and the profile callback number', () => {
  const { message } = buildBookingConfirmationMessage(booking, 'B2P Inter-Media Solutions', '+91 90000 22222',
    { status: 'advance', balance: 125000.5 });
  for (const part of ['*Service:* 3 Side LED Van', '*Date:* 05/12/2026 to 06/12/2026 (2 Days)',
    '*Payment Status:* Advance Received – Balance ₹1,25,000.50 due', '*+91 90000 22222*', '*Team B2P Inter-Media Solutions*']) {
    assert.ok(message.includes(part), part);
  }
  assert.doesNotMatch(message, /Ravi|internal note|International/);
  for (const balance of [0,-1,NaN,Infinity,0.001]) {
    assert.equal(validBalance(balance),false);
    assert.throws(()=>buildBookingConfirmationMessage(booking,'Example','',{status:'advance', balance}));
  }
});

test('payment is never assumed and missing callback numbers leave no placeholder', () => {
  const { message } = buildBookingConfirmationMessage(booking, 'Example');
  assert.doesNotMatch(message, /Payment Status|call us|XXXXX|₹X|undefined/);
  assert.match(buildBookingConfirmationMessage(booking,'Example','',{status:'pending'}).message, /Payment Status:\* Pending/);
});

test('tentative bookings do not claim confirmation or payment', () => {
  const { message } = buildBookingConfirmationMessage({ ...booking, end_date: '2026-12-05', status: 'TENTATIVE' },
    'B2P Inter-Media Solutions', '', { status: 'paid' });
  assert.ok(message.includes('*Booking Reserved* (awaiting your confirmation)'));
  assert.ok(message.includes('*Date:* 05/12/2026 (1 Day)'));
  assert.ok(message.includes('Please reply to confirm'));
  assert.doesNotMatch(message,/Booking Confirmed|Payment Status|Driver|Crew/);
});

test('only live bookings with a phone number can be confirmed', () => {
  assert.equal(canSendBookingConfirmation(booking), true);
  assert.equal(canSendBookingConfirmation({ ...booking, status: 'TENTATIVE' }), true);
  assert.equal(canSendBookingConfirmation({ ...booking, status: 'CANCELLED' }), false);
  assert.equal(canSendBookingConfirmation({ ...booking, status: 'COMPLETED' }), false);
  assert.equal(canSendBookingConfirmation({ ...booking, customer_phone: '' }), false);
  assert.equal(canSendBookingConfirmation({ ...booking, customer_phone: '12345' }), false);
});
