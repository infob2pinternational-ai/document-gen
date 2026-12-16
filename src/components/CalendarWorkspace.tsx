import { useCallback, useEffect, useRef, useState } from 'react';
import type { Booking, Resource } from '../types';
import { supabase } from '../services/supabaseClient';
import { BookingCalendar } from './BookingCalendar';

type Schedule = {companyName: string; bookings: Booking[]; resources: Resource[]};

export async function saveCalendarBooking(input: Partial<Booking>, version?: string) {
  if (!supabase) throw new Error('Sign in again.');
  const {id, customer_name, company_name, customer_phone, resource_id, vehicle_service_type,
    start_date, end_date, location, driver_or_operator, status, notes} = input;
  const {data,error} = await supabase.rpc('save_calendar_booking', {p_booking: {
    id, customer_name, company_name, customer_phone, resource_id, vehicle_service_type,
    start_date, end_date, location, driver_or_operator, status, notes, updated_at: version
  }});
  if (error || !data?.id) {
    return {success:false, error:error?.code==='P0001' ? error.message : 'Could not save. Refresh and check access.'};
  }
  return {success:true, booking:data as Booking};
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
      <button className="btn-secondary" onClick={refresh}>Refresh</button>
      <button className="btn-secondary" onClick={onLogout}>Sign out</button>
    </header>
    {error ? <p role="alert">Calendar unavailable. Check access and refresh.</p> :
      schedule ? <BookingCalendar workspace={schedule} onRefresh={refresh} saveReservation={saveCalendarBooking} /> :
        <p>Loading calendar…</p>}
  </main>;
}
