// Booking confirmation sent to the customer on WhatsApp. The message opens in
// WhatsApp (wa.me) for staff to send, the same way documents are shared.
import type { Booking } from '../types';
import { normalizeIndianPhone } from './whatsappShare';

const ddmmyyyy = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');

/** Only live bookings with a phone number can be confirmed to the customer. */
export function canSendBookingConfirmation(b: Pick<Booking, 'customer_phone' | 'status'>): boolean {
  const digits = (b.customer_phone || '').replace(/\D/g, '');
  return digits.length >= 10 && (b.status === 'CONFIRMED' || b.status === 'TENTATIVE');
}

export function buildBookingConfirmationMessage(b: Booking, companyName: string): { message: string; cleanPhone: string } {
  const company = companyName || 'B2P';
  const days = b.number_of_days || 1;
  const dates = b.start_date === b.end_date
    ? `${ddmmyyyy(b.start_date)} (1 day)`
    : `${ddmmyyyy(b.start_date)} to ${ddmmyyyy(b.end_date)} (${days} days)`;
  const confirmed = b.status === 'CONFIRMED';

  const lines = [
    confirmed ? '*Booking Confirmed* ✅' : '*Booking Reserved* (awaiting your confirmation)',
    '',
    `Dear ${b.customer_name},`,
    '',
    `Greetings from ${company}. ${confirmed ? 'Your booking is confirmed.' : 'We have reserved the following for you.'}`,
    '',
    `Booking No.: ${b.booking_number}`,
    `Service: ${b.vehicle_service_type || b.resource_name}`,
    `Dates: ${dates}`,
    `Location: ${b.location || '-'}`
  ];
  if (b.driver_or_operator) lines.push(`Driver / Crew: ${b.driver_or_operator}`);
  lines.push(
    '',
    confirmed
      ? 'For any changes to the dates or route, please reply here or call us.'
      : 'Please reply to confirm, or let us know if you need any changes.',
    '',
    `Thank you for choosing ${company}.`,
    '',
    'Warm Regards,',
    company
  );

  return { message: lines.join('\n'), cleanPhone: normalizeIndianPhone(b.customer_phone || '') };
}

export function sendBookingConfirmation(b: Booking, companyName: string): void {
  const { message, cleanPhone } = buildBookingConfirmationMessage(b, companyName);
  window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`, '_blank');
}
