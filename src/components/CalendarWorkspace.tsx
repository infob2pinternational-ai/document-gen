import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Palette } from 'lucide-react';
import { THEME_OPTIONS, type AppTheme, type Booking, type Resource } from '../types';
import { ThemeSelectorModal } from './ThemeSelectorModal';
import { supabase } from '../services/supabaseClient';
import { BookingCalendar } from './BookingCalendar';

type Schedule = {companyName: string; bookings: Booking[]; resources: Resource[]};

export async function saveCalendarBooking(input: Partial<Booking>, version?: string) {
  if (!supabase) throw new Error('Sign in again.');
  const {id, customer_name, company_name, customer_phone, resource_id, vehicle_service_type, equipment_quantity, stock_confirmation,
    start_date, end_date, location, driver_or_operator, status, notes} = input;
  const {data,error} = await supabase.rpc('save_calendar_booking', {p_booking: {
    id, customer_name, company_name, customer_phone, resource_id, vehicle_service_type, equipment_quantity, stock_confirmation,
    start_date, end_date, location, driver_or_operator, status, notes, updated_at: version
  }});
  if (error || !data?.id) {
    return {success:false, error:error?.code==='P0001' ? error.message : 'Could not save. Refresh and check access.'};
  }
  return {success:true, booking:data as Booking};
}

// Keep Calendar preferences separate from the office theme on shared devices.
const themeKey = 'docgen_calendar_theme';

function readCalendarTheme(): AppTheme {
  try {
    const saved = localStorage.getItem(themeKey);
    return THEME_OPTIONS.find(option => option.id === saved)?.id ?? 'light';
  } catch {
    return 'light';
  }
}

function CalendarThemePicker() {
  const [theme, setTheme] = useState<AppTheme>(readCalendarTheme);
  const [open, setOpen] = useState(false);
  const label = THEME_OPTIONS.find(option => option.id === theme)?.name;

  // Apply to the document so the booking form and theme picker portals match.
  useLayoutEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute('data-theme');
    root.setAttribute('data-theme', theme);
    return () => {
      if (previous === null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', previous);
    };
  }, [theme]);

  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  return <>
    <button type="button" className="btn-secondary" title={`Current theme: ${label}`}
      aria-expanded={open} onClick={() => setOpen(true)}>
      <Palette size={16} aria-hidden="true" /> Theme
    </button>
    <ThemeSelectorModal isOpen={open} currentTheme={theme} onClose={() => setOpen(false)}
      onSelectTheme={next => {
        setTheme(next);
        try { localStorage.setItem(themeKey, next); } catch { /* Keep the selection for this session. */ }
      }} />
  </>;
}

// Never read the shared office cache, including when a device changes users.
export function CalendarWorkspace({onLogout}: {onLogout: () => void}) {
  const [schedule,setSchedule] = useState<Schedule>();
  const [error,setError] = useState(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      if (!supabase) throw new Error();
      const {data,error} = await supabase.rpc('calendar_workspace');
      if (request !== generation.current) return;
      if (error || !data?.companyName) throw new Error();
      setSchedule(data);
      setError(false);
    } catch {
      if (request !== generation.current) return;
      setSchedule(undefined);
      setError(true);
    }
  },[]);
  useEffect(() => {
    void refresh();
    window.addEventListener('focus',refresh);
    return () => { generation.current++; window.removeEventListener('focus',refresh); };
  },[refresh]);
  return <main style={{height:'100dvh',overflow:'auto',padding:'clamp(12px,3vw,32px)',background:'var(--bg-canvas)',color:'var(--text-primary)'}}>
    <header style={{display:'flex',alignItems:'center',flexWrap:'wrap',gap:12,marginBottom:20}}>
      <strong style={{marginRight:'auto'}}>{schedule?.companyName || 'B2P ONE'} · Calendar</strong>
      <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:8}}>
        <CalendarThemePicker />
        <button className="btn-secondary" onClick={refresh}>Refresh</button>
        <button className="btn-secondary" onClick={onLogout}>Sign out</button>
      </div>
    </header>
    {error ? <p role="alert">Calendar unavailable. Check access and refresh.</p> :
      schedule ? <BookingCalendar workspace={schedule} onRefresh={refresh} saveReservation={saveCalendarBooking} /> :
        <p>Loading calendar…</p>}
  </main>;
}
