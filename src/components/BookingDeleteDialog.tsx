import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { Booking } from '../types';

type Props = {
  booking: Booking;
  company?: string;
  onDelete: () => Promise<void>;
  onClose: () => void;
};

const date = (iso: string) => iso.split('-').reverse().join('/');

export function BookingDeleteDialog({ booking, company, onDelete, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  const confirm = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await onDelete();
    } catch (err) {
      pending.current = false;
      setBusy(false);
      setError(err instanceof Error ? err.message : 'Unable to delete. Refresh the calendar and try again.');
    }
  };

  return <dialog ref={dialog} aria-labelledby="delete-booking-title" aria-describedby="delete-booking-details"
    onCancel={event => { event.preventDefault(); if (!pending.current) onClose(); }}
    style={{ margin: 'auto', width: 'min(420px, 92vw)', padding: '1.3rem', color: 'var(--text-primary)',
      background: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-lg)',
      boxShadow: '0 0 0 100vmax rgba(15,23,42,0.45)', overflowWrap: 'anywhere' }}>
    <h3 id="delete-booking-title" style={{ margin: 0 }}>Delete booking {booking.booking_number}?</h3>
    <div id="delete-booking-details" style={{ fontSize: '0.9rem', lineHeight: 1.5, margin: '1rem 0' }}>
      {company && <div>{company}</div>}
      <strong>{booking.customer_name}</strong> · {booking.resource_name}
      <div>{date(booking.start_date)}{booking.start_date !== booking.end_date && ' – ' + date(booking.end_date)}</div>
      <p style={{ marginTop: '0.8rem' }}>This removes the entire booking and releases any reserved stock or vehicle. You can’t undo this.</p>
    </div>
    {error && <p role="alert" style={{ marginBottom: '1rem', color: 'var(--accent-danger)' }}>{error}</p>}
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', justifyContent: 'flex-end' }}>
      <button type="button" className="btn-secondary" autoFocus disabled={busy} onClick={onClose}>Keep booking</button>
      <button type="button" className="btn-primary" disabled={busy} onClick={confirm}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: '#b91c1c', borderColor: '#b91c1c', color: 'white' }}>
        <Trash2 size={16} /> {busy ? 'Deleting…' : 'Delete booking'}
      </button>
    </div>
  </dialog>;
}
