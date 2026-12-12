import React, { useEffect } from 'react';
import type { FieldVisit } from '../../services/fieldVisitService';
import { autoRegisterReminders } from '../../services/followUpReminders';

const indiaToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

interface Props {
  userId: string;
  visits: FieldVisit[];
  onOpenVisit?: (visit: FieldVisit) => void;
}

export const FollowUpReminderCard: React.FC<Props> = ({ userId, visits, onOpenVisit }) => {
  useEffect(() => {
    const register = () => autoRegisterReminders(userId);
    register();
    window.addEventListener('online', register);
    window.addEventListener('focus', register);
    return () => {
      window.removeEventListener('online', register);
      window.removeEventListener('focus', register);
    };
  }, [userId]);

  const today = indiaToday();
  const dueToday = visits.filter(v => v.follow_up_date === today && v.status !== 'rejected');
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
    </>
  );
};
