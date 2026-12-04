import React, { useEffect, useMemo, useState } from 'react';
import type { Document } from '../types';
import { officeService } from '../services/officeService';
import { telecallingService } from '../services/telecallingService';
import { getKolkataToday } from '../utils/dateUtils';
import { buildDaySections, dayGreeting, type DayItem } from '../utils/myDay';
import { AlertTriangle, ChevronRight, Sun } from 'lucide-react';

interface MyDayProps {
  userEmail: string;
  /** Owner and IT admin see all work; staff see their own follow-ups and quotations. */
  isOwnerOrAdmin: boolean;
  companyId?: string;
  documents: Document[];
  setCurrentTab: (tab: string) => void;
}

const formatToday = (today: string) => {
  const [y, m, d] = today.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};

export const MyDay: React.FC<MyDayProps> = ({ userEmail, isOwnerOrAdmin, companyId, documents, setCurrentTab }) => {
  const today = getKolkataToday();
  const [tick, setTick] = useState(0);
  const [callbackEntries, setCallbackEntries] = useState<{ id: string; company_name: string; phone: string; call_status: string; entry_date: string }[]>([]);

  // Refresh the list when the underlying screens change (follow-ups, quotations, chats, bookings).
  useEffect(() => {
    const timer = setInterval(() => setTick(t => t + 1), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!companyId) { setCallbackEntries([]); return; }
    telecallingService.getEntriesForDate(companyId, today)
      .then(entries => { if (!cancelled) setCallbackEntries(entries as any); })
      .catch(() => { if (!cancelled) setCallbackEntries([]); });
    return () => { cancelled = true; };
  }, [companyId, today, tick]);

  const sections = useMemo(() => buildDaySections({
    today,
    scopeEmail: isOwnerOrAdmin ? undefined : userEmail,
    isOwnerOrAdmin,
    followUps: officeService.getFollowUps('all', companyId),
    quotations: officeService.getQuotations(companyId),
    bookings: officeService.getBookings(),
    documents: isOwnerOrAdmin ? documents : [],
    callbackEntries,
    unreadChats: officeService.getConversations() as any
  }), [today, isOwnerOrAdmin, userEmail, companyId, documents, callbackEntries, tick]);

  const total = sections.reduce((n, s) => n + s.items.length, 0);
  const indiaHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const greeting = dayGreeting(indiaHour, userEmail, total);

  const open = (item: DayItem) => setCurrentTab(item.tab);

  return (
    <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', maxWidth: '900px' }}>
      <div className="glass-panel" style={{ padding: '1rem 1.5rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <Sun size={22} color="#f59e0b" />
        <div>
          <h1 style={{ fontSize: '1.25rem', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>{greeting.headline}</h1>
          <p style={{ margin: '0.2rem 0 0', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>{greeting.line}</p>
          <p style={{ margin: '0.15rem 0 0', fontSize: '0.75rem', color: 'var(--text-muted)' }}>{formatToday(today)}</p>
        </div>
      </div>

      {sections.length === 0 && (
        <div className="glass-panel" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
          No follow-ups, quotations, callbacks or bookings for today.
        </div>
      )}

      {sections.map(section => (
        <div key={section.id} className="glass-panel" style={{ padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <h2 style={{ fontSize: '0.95rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            {section.items.some(i => i.urgent) && <AlertTriangle size={15} color="#dc2626" />}
            {section.title}
            <span className="badge badge-neutral" style={{ marginLeft: '0.25rem' }}>{section.items.length}</span>
          </h2>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {section.items.map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => open(item)}
                style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem',
                  padding: '0.6rem 0.25rem', background: 'transparent', border: 'none',
                  borderTop: '1px solid var(--border-color)', cursor: 'pointer', textAlign: 'left', width: '100%'
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.875rem', fontWeight: 600, color: item.urgent ? '#dc2626' : 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.title}
                  </div>
                  {item.subtitle && (
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.subtitle}</div>
                  )}
                </div>
                <ChevronRight size={16} color="var(--text-muted)" style={{ flexShrink: 0 }} />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};
