import React, { useState } from 'react';
import type { FieldVisit } from '../../services/fieldVisitService';
import { enableFollowUpReminders, needsHomeScreenOnIphone, reminderSupport, remindersOnHere } from '../../services/followUpReminders';

const indiaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

interface Props {
  userId: string;
  visits: FieldVisit[];
  onOpenVisit?: (visit: FieldVisit) => void;
}

/**
 * Field Visits home: today's follow-ups (from the follow-up date entered on a
 * visit) and the switch that turns on the 9 AM reminder notification for this phone.
 */
export const FollowUpReminderCard: React.FC<Props> = ({ userId, visits, onOpenVisit }) => {
  const [on, setOn] = useState(() => remindersOnHere(userId));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const today = indiaToday();
  const dueToday = visits.filter(v => v.follow_up_date === today && v.status !== 'rejected');
  const support = reminderSupport();
  const iphoneHint = needsHomeScreenOnIphone();

  const turnOn = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await enableFollowUpReminders(userId);
      setOn(true);
      setMessage({ kind: 'success', text: 'Reminders are on for this phone. A test notification has been sent.' });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Could not turn on reminders.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {dueToday.length > 0 && (
        <>
          <div className="fs-section-title">Follow-ups today ({dueToday.length})</div>
          <div className="fs-card" data-testid="followups-today">
            {dueToday.map(v => (
              <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <button type="button" className="fs-row" style={{ flex: 1 }} onClick={() => onOpenVisit?.(v)}>
                  <div className="fs-row-main">
                    <div className="fs-row-title">{v.business_name}</div>
                    <div className="fs-row-sub">{[v.phone, v.location].filter(Boolean).join(' · ')}</div>
                  </div>
                </button>
                {v.phone && <a className="btn-secondary fs-btn fs-btn-small" href={`tel:${v.phone}`}>Call</a>}
              </div>
            ))}
          </div>
        </>
      )}

      {!on && support !== 'unsupported' && (
        <div className="fs-banner" role="status" data-testid="reminder-setup">
          <span>
            Get a reminder on this phone at 9 AM on each follow-up date.
            {iphoneHint && ' On iPhone, first add this app to your home screen (Share → Add to Home Screen) and open it from there.'}
          </span>
          {!iphoneHint && (
            <button type="button" className="btn-primary fs-btn fs-btn-small" disabled={busy} onClick={turnOn}>
              {busy ? 'Turning on…' : 'Turn on reminders'}
            </button>
          )}
        </div>
      )}
      {message && (
        <div className={`fs-banner ${message.kind === 'error' ? 'error' : ''}`} role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</div>
      )}
    </>
  );
};
