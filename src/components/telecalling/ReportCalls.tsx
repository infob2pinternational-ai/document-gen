import React from 'react';
import { isUnresolvedStatus, type TelecallingEntry } from '../../types';
import { requirementLabel } from '../../services/fieldVisitService';
import { FieldSalesBadge, useFieldRatings } from './FieldSalesBadge';
import './reportCalls.css';

interface Props {
  companyId: string;
  entries: TelecallingEntry[];
  daily?: boolean;
  actions: (entry: TelecallingEntry) => React.ReactNode;
}

export function ReportCalls({ companyId, entries, daily, actions }: Props) {
  const ratings = useFieldRatings(companyId, entries);
  return (
    <div className="report-calls">
      {entries.map(e => {
        const when = daily && e.created_at
          ? new Date(e.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })
          : e.entry_date;
        const services = (e.requirements ?? []).map(key => key === 'other' && e.requirement_other
          ? e.requirement_other : requirementLabel(key));
        if (e.requirement_other && !e.requirements?.includes('other')) services.push(e.requirement_other);
        return (
          <article key={e.id} className={`report-call ${e.field_visit_id ? 'from-field' : isUnresolvedStatus(e.call_status) ? 'unresolved' : ''}`}>
            <div className="rc-company">
              <strong>{e.company_name}</strong>
              <FieldSalesBadge entry={e} rating={ratings.get(e.id)} />
              <div className="rc-meta">{[when, e.location].filter(Boolean).join(' · ')}</div>
            </div>
            <div className="rc-contact"><strong>{e.contact_person}</strong><div>{e.phone}</div></div>
            <div className="rc-note">
              {e.feedback || (!services.length && '—')}
              {services.length > 0 && <div className="rc-meta" aria-label="Services needed">Services: {services.join(', ')}</div>}
            </div>
            <div className="rc-result">
              <span style={{
                padding: '2px 8px',
                borderRadius: '4px',
                fontSize: '0.75rem',
                fontWeight: 700,
                background: e.call_status === 'Appointment Confirmed' ? '#dcfce7' :
                            e.call_status === 'Interested / Details Shared' ? '#dbeafe' :
                            e.call_status === 'Follow-up Required' ? '#fef3c7' :
                            e.call_status === 'Call Back' ? '#ffedd5' :
                            e.call_status === 'No Interest' ? '#fce7f3' :
                            e.call_status === 'Wrong / Invalid Number' ? '#ffe4e6' : '#f1f5f9',
                color: e.call_status === 'Appointment Confirmed' ? '#166534' :
                       e.call_status === 'Interested / Details Shared' ? '#1e40af' :
                       e.call_status === 'Follow-up Required' ? '#92400e' :
                       e.call_status === 'Call Back' ? '#c2410c' :
                       e.call_status === 'No Interest' ? '#9d174d' :
                       e.call_status === 'Wrong / Invalid Number' ? '#be123c' : '#475569'
              }}>
                {e.call_status}
              </span>
              <div className="rc-meta">Telecaller · {e.created_by_name || e.created_by_email?.split('@')[0] || 'Staff'}</div>
            </div>
            <div className="rc-actions no-print">{actions(e)}</div>
          </article>
        );
      })}
    </div>
  );
}
