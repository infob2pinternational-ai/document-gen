import { useState } from 'react';
import { CalendarClock, Phone, X } from 'lucide-react';
import { whatsappService } from '../services/whatsappService';
import { CALL_LABELS, callTime, pendingSummary, staffLabel, type CallOutcome, type InboxConversation } from '../utils/whatsappInbox';

export function WhatsAppCallStatus({ chat, refresh }: { chat: InboxConversation; refresh: () => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<{ kind: 'callback' | 'not_required'; snapshot: InboxConversation } | null>(null);
  const [when, setWhen] = useState('');
  const [error, setError] = useState('');
  const pending = pendingSummary(chat);
  if (!pending && chat.call_result !== 'not_required') return null;

  const record = async (result: CallOutcome) => {
    if (saving) return;
    const date = new Date(when);
    if (result === 'callback' && !(date.getTime() > Date.now())) {
      setError('Choose a future date and time.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await whatsappService.recordCall(dialog?.snapshot ?? chat, result, result === 'callback' ? date.toISOString() : undefined);
      setDialog(null);
    } catch (err) {
      setDialog(null);
      setError(err instanceof Error ? err.message : 'Could not save call status.');
    } finally {
      await refresh();
      setSaving(false);
    }
  };

  return (
    <div className="wa-calls">
      <div className="wa-call-summary" role="status">
        <Phone size={13} />
        <strong className={pending?.due || pending?.overdue ? 'wa-overdue' : ''}>
          {pending ? 'Entry Pending' : 'Not Required'}{pending?.overdue && ' · 24h+'}
        </strong>
        {chat.call_result && chat.call_at && <>
          {pending && <strong>{pending.label}</strong>}
          {pending && chat.callback_at && <strong>{callTime(chat.callback_at)}</strong>}
          <span title={chat.call_actor || ''}>{staffLabel(chat.call_actor)} · {callTime(chat.call_at)}</span>
        </>}
        {!pending && <button type="button" className="wa-call-option" disabled={saving} onClick={() => record('restore')}>Undo</button>}
      </div>
      {pending && (
        <div className="wa-call-options" role="group" aria-label="Quick call status">
          {(['busy', 'not_reachable', 'no_answer', 'callback', 'not_required'] as const).map(key => (
            <button type="button" key={key} className="wa-call-option" disabled={saving}
              onClick={() => {
                setError('');
                if (key === 'callback' || key === 'not_required') setDialog({ kind: key, snapshot: chat });
                else void record(key);
              }}>
              {key === 'callback' && <CalendarClock size={13} />}{CALL_LABELS[key]}
            </button>
          ))}
        </div>
      )}
      {error && !dialog && <span className="wa-overdue" role="alert">{error}</span>}
      {dialog && (
        <div className="wa-modal-backdrop">
          <form className="wa-modal" role="dialog" aria-modal="true" aria-labelledby="wa-call-title"
            onSubmit={e => { e.preventDefault(); void record(dialog.kind); }}
            onKeyDown={e => { if (e.key === 'Escape' && !saving) setDialog(null); }}>
            <div className="wa-modal-head">
              <h3 id="wa-call-title">{CALL_LABELS[dialog.kind]}</h3>
              <button type="button" className="wa-icon-btn" aria-label="Close" disabled={saving} onClick={() => setDialog(null)}><X size={18} /></button>
            </div>
            {dialog.kind === 'callback' ? (
              <div className="wa-field">
                <label htmlFor="wa-callback">Call {chat.customer_name} again (local time)</label>
                <input id="wa-callback" type="datetime-local" value={when} autoFocus required onChange={e => setWhen(e.target.value)} />
                <p>The reminder will appear in Entry Pending in this inbox.</p>
              </div>
            ) : <p>Remove {chat.customer_name} from Entry Pending for the team? Their next message will bring this chat back.</p>}
            {error && <p className="wa-overdue" role="alert">{error}</p>}
            <div className="wa-call-actions">
              <button type="button" autoFocus={dialog.kind === 'not_required'} className="wa-btn" disabled={saving} onClick={() => setDialog(null)}>Cancel</button>
              <button type="submit" className="wa-btn wa-btn-primary" disabled={saving}>{dialog.kind === 'callback' ? 'Set reminder' : 'Mark Not Required'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
