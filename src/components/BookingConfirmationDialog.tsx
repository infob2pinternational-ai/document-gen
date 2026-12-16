import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import type { Booking, CompanyProfile } from '../types';
import { buildBookingConfirmationMessage, canSendBookingConfirmation, validBalance } from '../utils/bookingWhatsApp';
import type { BookingPayment } from '../utils/bookingWhatsApp';

type Profile = Pick<CompanyProfile, 'id' | 'name' | 'phone'>;
type Props = {
  booking: Booking;
  saved: boolean;
  profiles: Profile[];
  activeProfile?: Profile | null;
  onClose: () => void;
};

export function BookingConfirmationDialog({ booking, saved, profiles, activeProfile, onClose }: Props) {
  const [status, setStatus] = useState<BookingPayment['status'] | ''>('');
  const [balance, setBalance] = useState('');
  // The fleet is shared. A booking in the list may belong to another profile.
  const profile = !booking.company_id || booking.company_id === 'default' || booking.company_id === activeProfile?.id
    ? activeProfile : profiles.find(p => p.id === booking.company_id);
  const confirmed = booking.status === 'CONFIRMED';
  const eligible = canSendBookingConfirmation(booking);
  const valid = validBalance(Number(balance));
  const payment: BookingPayment = status === 'advance'
    ? valid ? { status, balance: Number(balance) } : { status: 'omit' }
    : { status: status || 'omit' };
  const ready = !confirmed || (!!status && (status !== 'advance' || valid));
  const draft = eligible && profile?.name
    ? buildBookingConfirmationMessage(booking, profile.name, profile.phone, payment) : null;

  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose]);

  return <div className="modal-overlay" style={{ zIndex: 2050 }} onClick={onClose}>
    <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="booking-share-title"
      onClick={e => e.stopPropagation()} style={{ maxWidth: 510, padding: '1.25rem', gap: '0.8rem' }}>
      <h3 id="booking-share-title" style={{ margin: 0, fontSize: '1.1rem' }}>
        {saved ? `Booking ${booking.booking_number} saved` : 'Review WhatsApp message'}
      </h3>
      {draft ? <>
        {confirmed && <div>
          <label className="form-label" htmlFor="bk-payment">Payment status</label>
          <select id="bk-payment" autoFocus value={status} required style={{ width: '100%' }}
            onChange={e => { setStatus(e.target.value as typeof status); setBalance(''); }}>
            <option value="" disabled>Select payment status</option>
            <option value="paid">Paid</option>
            <option value="advance">Advance received</option>
            <option value="pending">Pending</option>
            <option value="omit">Leave out payment status</option>
          </select>
          {status === 'advance' && <div style={{ marginTop: '0.6rem' }}>
            <label className="form-label" htmlFor="bk-balance">Balance due (₹)</label>
            <input id="bk-balance" type="number" min="0.01" step="0.01" inputMode="decimal" required
              style={{ width: '100%' }} value={balance} onChange={e => setBalance(e.target.value)} />
            {balance && !valid && <small role="alert">Enter a positive balance with up to two decimal places.</small>}
          </div>}
          <small style={{ color: 'var(--text-secondary)' }}>For this message only. Payment records stay unchanged.</small>
        </div>}
        <div style={{ borderRadius: 10, background: 'var(--bg-canvas)', padding: '0.9rem', fontSize: '0.85rem',
          lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {draft.message.split(/(\*[^*\n]+\*)/g).map((part,i) =>
            i % 2 ? <strong key={i}>{part.slice(1,-1)}</strong> : part)}
        </div>
      </> : <p style={{ margin: 0 }}>
        {eligible ? 'Company profile unavailable. Refresh before sharing this booking.' :
          confirmed || booking.status === 'TENTATIVE' ? 'Add the customer’s phone number to send a WhatsApp message.' :
          'No confirmation is sent for completed or cancelled bookings.'}
      </p>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
        <button type="button" className="btn-secondary" onClick={onClose}>{draft ? 'Not now' : 'Close'}</button>
        {draft && <button type="button" className="btn-primary" disabled={!ready}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', opacity: ready ? 1 : 0.55 }}
          onClick={() => {
            if (!ready) return;
            window.open(`https://wa.me/${draft.cleanPhone}?text=${encodeURIComponent(draft.message)}`, '_blank', 'noopener,noreferrer');
            onClose();
          }}><MessageCircle size={16} /> Open WhatsApp</button>}
      </div>
    </div>
  </div>;
}
