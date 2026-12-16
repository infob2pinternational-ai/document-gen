// Staff review the draft before opening WhatsApp. This does not post a payment.
import type { Booking } from '../types';
import { normalizeIndianPhone } from './whatsappShare';

const ddmmyyyy = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');

export type BookingPayment =
  | { status: 'paid' | 'pending' | 'omit' }
  | { status: 'advance'; balance: number };

export function validBalance(balance: number): boolean {
  return Number.isFinite(balance) && balance > 0 && Number.isSafeInteger(Math.round(balance * 100))
    && Number(balance.toFixed(2)) === balance;
}

function paymentLabel(payment: BookingPayment): string {
  if (payment.status === 'paid') return 'Paid';
  if (payment.status === 'pending') return 'Pending';
  if (payment.status !== 'advance') return '';
  if (!validBalance(payment.balance)) throw new Error('Enter the outstanding balance in rupees.');
  const amount = payment.balance.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(payment.balance) ? 0 : 2, maximumFractionDigits: 2
  });
  return `Advance Received – Balance ₹${amount} due`;
}

function callbackNumber(phone: string) {
  const digits = normalizeIndianPhone(phone);
  const match = /^91(\d{5})(\d{5})$/.exec(digits);
  return match ? `+91 ${match[1]} ${match[2]}` : '';
}

export function canSendBookingConfirmation(b: Pick<Booking, 'customer_phone' | 'status'>): boolean {
  const digits = (b.customer_phone || '').replace(/\D/g, '');
  return digits.length >= 10 && (b.status === 'CONFIRMED' || b.status === 'TENTATIVE');
}

export function buildBookingConfirmationMessage(
  b: Booking, companyName: string, companyPhone = '', payment: BookingPayment = { status: 'omit' }
): { message: string; cleanPhone: string } {
  const company = companyName.trim() || 'B2P';
  const phone = callbackNumber(companyPhone);
  const days = (Date.parse(b.end_date) - Date.parse(b.start_date)) / 86400000 + 1;
  const dates = b.start_date === b.end_date
    ? `${ddmmyyyy(b.start_date)} (1 Day)`
    : `${ddmmyyyy(b.start_date)} to ${ddmmyyyy(b.end_date)} (${days} Days)`;
  const confirmed = b.status === 'CONFIRMED';
  const service = b.service_required === 'LED Wall' || b.service_required === 'Lookwalker'
    ? b.service_required : b.vehicle_service_type || b.resource_name || b.service_required;
  const lines = [
    confirmed ? '*Booking Confirmed ✅*' : '*Booking Reserved* (awaiting your confirmation)',
    '',
    `Dear ${b.customer_name.trim()},`,
    '',
    `Greetings from *${company}*! ${confirmed ? 'Your booking has been confirmed.' : 'We have reserved the following for you.'} Here are your details:`,
    '',
    `- *Booking No.:* ${b.booking_number}`,
    `- *Service:* ${service}`,
    `- *Date:* ${dates}`,
    `- *Location:* ${b.location || 'To be confirmed'}`
  ];
  const label = confirmed ? paymentLabel(payment) : '';
  if (label) lines.push(`- *Payment Status:* ${label}`);
  lines.push(
    '',
    confirmed
      ? `If you need to make any changes to your dates or schedule, please reply to this message${phone ? ' or call us at *' + phone + '*' : ''}.`
      : 'Please reply to confirm, or let us know if you need any changes.',
    '',
    `Thank you for choosing ${company}!`,
    '',
    'Warm regards,',
    `*Team ${company}*`
  );
  return { message: lines.join('\n'), cleanPhone: normalizeIndianPhone(b.customer_phone || '') };
}
