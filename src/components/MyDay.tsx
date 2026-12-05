import React, { useEffect, useMemo, useState } from 'react';
import type { Document } from '../types';
import { officeService } from '../services/officeService';
import { telecallingService } from '../services/telecallingService';
import { getKolkataToday } from '../utils/dateUtils';
import { buildDaySections, dayGreeting, type DaySection, type DayItem } from '../utils/myDay';
import { AlertTriangle, ChevronDown, ChevronRight, Sun, X } from 'lucide-react';
import { confettiBurst } from '../utils/confetti';

/** Items shown per section before "Show all". Keeps the screen short. */
const PREVIEW_COUNT = 3;

interface DayDataProps {
  userEmail: string;
  /** Owner and IT admin see all work; staff see their own follow-ups and quotations. */
  isOwnerOrAdmin: boolean;
  companyId?: string;
  documents: Document[];
}

/** The day's work, gathered from the screens and refreshed every 30 seconds. */
export function useDaySections({ userEmail, isOwnerOrAdmin, companyId, documents }: DayDataProps) {
  const today = getKolkataToday();
  const [tick, setTick] = useState(0);
  const [callbackEntries, setCallbackEntries] = useState<{ id: string; company_name: string; phone: string; call_status: string; entry_date: string }[]>([]);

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

  return { today, sections, total, greeting };
}

const formatToday = (today: string) => {
  const [y, m, d] = today.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};

const rowStyle: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem',
  padding: '0.5rem 0.25rem', background: 'transparent', border: 'none',
  borderTop: '1px solid var(--border-color)', cursor: 'pointer', textAlign: 'left', width: '100%'
};

interface MyDayProps extends DayDataProps {
  setCurrentTab: (tab: string) => void;
}

export const MyDay: React.FC<MyDayProps> = ({ setCurrentTab, ...data }) => {
  const { today, sections, total, greeting } = useDaySections(data);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const open = (item: DayItem) => setCurrentTab(item.tab);

  return (
    <div className="animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '1rem', maxWidth: '900px' }}>
      <div className="glass-panel" style={{ padding: '0.85rem 1.25rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <Sun size={22} color="#f59e0b" />
        <div>
          <h1 style={{ fontSize: '1.2rem', fontWeight: 800, margin: 0, color: 'var(--text-primary)' }}>{greeting.headline}</h1>
          <p style={{ margin: '0.15rem 0 0', fontSize: '0.8125rem', color: 'var(--text-secondary)' }}>
            {total === 0 ? 'Nothing is waiting for you today.' : `${total} thing${total === 1 ? '' : 's'} today · ${formatToday(today)}`}
          </p>
        </div>
      </div>

      {sections.length === 0 && (
        <div className="glass-panel" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
          No follow-ups, quotations, callbacks or bookings for today.
        </div>
      )}

      {sections.map(section => {
        const isOpen = !!expanded[section.id];
        const shown = isOpen ? section.items : section.items.slice(0, PREVIEW_COUNT);
        const hidden = section.items.length - shown.length;
        return (
          <div key={section.id} className="glass-panel" style={{ padding: '0.8rem 1.15rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
            <h2 style={{ fontSize: '0.9rem', fontWeight: 700, margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              {section.items.some(i => i.urgent) && <AlertTriangle size={14} color="#dc2626" />}
              {section.title}
              <span className="badge badge-neutral" style={{ marginLeft: '0.25rem' }}>{section.items.length}</span>
            </h2>
            {shown.map(item => (
              <button key={item.id} type="button" onClick={() => open(item)} style={rowStyle}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '0.85rem', fontWeight: 600, color: item.urgent ? '#dc2626' : 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.title}
                  </div>
                  {item.subtitle && (
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.subtitle}</div>
                  )}
                </div>
                <ChevronRight size={15} color="var(--text-muted)" style={{ flexShrink: 0 }} />
              </button>
            ))}
            {section.items.length > PREVIEW_COUNT && (
              <button
                type="button"
                onClick={() => setExpanded(prev => ({ ...prev, [section.id]: !isOpen }))}
                style={{ ...rowStyle, justifyContent: 'center', color: '#2563eb', fontSize: '0.78rem', fontWeight: 600 }}
              >
                {isOpen ? 'Show less' : `Show ${hidden} more`}
                <ChevronDown size={14} style={{ transform: isOpen ? 'rotate(180deg)' : 'none' }} />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
};

const POPUP_KEY_PREFIX = 'docgen_day_popup_';

// Popup motion: the card rises in, the sun bobs, rows slide in one after another.
// Turned off for people who ask the system for reduced motion.
const POPUP_CSS = `
@keyframes dayPopupBackdrop { from { opacity: 0; } to { opacity: 1; } }
@keyframes dayPopupIn { 0% { opacity: 0; transform: translateY(24px) scale(0.92); } 60% { opacity: 1; transform: translateY(-4px) scale(1.02); } 100% { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes dayPopupOut { to { opacity: 0; transform: translateY(12px) scale(0.95); } }
@keyframes daySunBob { 0%, 100% { transform: translateY(0) rotate(0deg); } 50% { transform: translateY(-4px) rotate(18deg); } }
@keyframes dayRowIn { from { opacity: 0; transform: translateX(-10px); } to { opacity: 1; transform: translateX(0); } }
.day-popup-backdrop { animation: dayPopupBackdrop 0.25s ease-out both; }
.day-popup-card { animation: dayPopupIn 0.5s cubic-bezier(0.2, 0.8, 0.3, 1.2) both; }
.day-popup-card.closing { animation: dayPopupOut 0.22s ease-in forwards; }
.day-popup-sun { display: inline-flex; animation: daySunBob 2.4s ease-in-out infinite; }
.day-popup-row { opacity: 0; animation: dayRowIn 0.35s ease-out forwards; }
@media (prefers-reduced-motion: reduce) {
  .day-popup-backdrop, .day-popup-card, .day-popup-card.closing, .day-popup-sun, .day-popup-row { animation: none !important; opacity: 1 !important; }
}
`;

/** True until the person has closed the day popup today. Storage problems mean the popup is simply shown. */
function shouldShowDayPopup(email: string, today: string): boolean {
  try {
    return localStorage.getItem(`${POPUP_KEY_PREFIX}${email.toLowerCase()}`) !== today;
  } catch {
    return true;
  }
}

function markDayPopupShown(email: string, today: string) {
  try {
    localStorage.setItem(`${POPUP_KEY_PREFIX}${email.toLowerCase()}`, today);
  } catch {
    // Not stored: the popup may show again next time, which is acceptable.
  }
}

interface DayStartPopupProps extends DayDataProps {
  onOpenMyDay: () => void;
}

/** One-time popup per person per day: the greeting and what needs doing, with a way into My Day. */
export const DayStartPopup: React.FC<DayStartPopupProps> = ({ onOpenMyDay, ...data }) => {
  const { today, sections, total, greeting } = useDaySections(data);
  const [visible, setVisible] = useState(false);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (data.userEmail && shouldShowDayPopup(data.userEmail, today)) setVisible(true);
    // Decide once per day when the person arrives; later refreshes must not reopen it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.userEmail, today]);

  if (!visible) return null;

  // Plays the closing animation, then removes the popup. Remembered for today straight away.
  const close = () => {
    if (closing) return;
    markDayPopupShown(data.userEmail, today);
    setClosing(true);
    window.setTimeout(() => setVisible(false), 220);
  };

  const gotIt = (event: React.MouseEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    confettiBurst(box.left + box.width / 2, box.top + box.height / 2);
    close();
  };

  return (
    <div className="modal-overlay day-popup-backdrop" style={{ zIndex: 2100 }} onClick={close}>
      <style>{POPUP_CSS}</style>
      <div
        className={`modal-content day-popup-card${closing ? ' closing' : ''}`}
        role="dialog"
        aria-label="Today's work"
        onClick={e => e.stopPropagation()}
        style={{ maxWidth: '420px', width: '92%', margin: 'auto', padding: '1.5rem 1.5rem 1.25rem' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
          <div>
            <h2 style={{ fontSize: '1.2rem', fontWeight: 800, margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span className="day-popup-sun"><Sun size={22} color="#f59e0b" /></span>
              {greeting.headline}
            </h2>
            <p style={{ margin: '0.3rem 0 0', fontSize: '0.875rem', color: 'var(--text-secondary)' }}>{greeting.line}</p>
          </div>
          <button type="button" onClick={close} className="btn-ghost" aria-label="Close" style={{ padding: '0.3rem' }}>
            <X size={18} />
          </button>
        </div>

        {total > 0 && (
          <ul style={{ listStyle: 'none', padding: 0, margin: '1rem 0 0', display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
            {sections.map((s: DaySection, index: number) => (
              <li key={s.id} className="day-popup-row" style={{ animationDelay: `${0.25 + index * 0.07}s`, display: 'flex', justifyContent: 'space-between', fontSize: '0.875rem', color: s.items.some(i => i.urgent) ? '#dc2626' : 'var(--text-primary)' }}>
                <span>{s.title}</span>
                <strong>{s.items.length}</strong>
              </li>
            ))}
          </ul>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1.25rem' }}>
          <button type="button" onClick={gotIt} className="btn-secondary" style={{ fontSize: '0.85rem' }}>Got it 🎉</button>
          {total > 0 && (
            <button type="button" className="btn-primary" style={{ fontSize: '0.85rem' }} onClick={() => { close(); onOpenMyDay(); }}>
              Open My Day
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
