import { useEffect, useState } from 'react';
import { supabase } from '../../services/supabaseClient';
import type { TelecallingEntry } from '../../types';

const ratingColors = { Hot: '#b91c1c', Warm: '#ac4800', Cold: '#1d4ed8' };
type Rating = keyof typeof ratingColors | 'Not rated' | 'Unavailable';

export function useFieldRatings(companyId: string, entries?: TelecallingEntry[]) {
  const [ratings, setRatings] = useState<Map<string, Rating>>(new Map());
  useEffect(() => {
    let active = true;
    const ids = (entries ?? []).filter(e => e.field_visit_id && e.company_id === companyId).map(e => e.id);
    setRatings(new Map());
    if (!companyId || !ids.length) return;
    const load = async () => {
      const next = new Map<string, Rating>(ids.map(id => [id, 'Unavailable']));
      try {
        if (!supabase) return;
        for (let i = 0; active && i < ids.length; i += 400) {
          const { data, error } = await supabase.rpc('daily_entry_interest', {
            p_company: companyId, p_entries: ids.slice(i, i + 400)
          });
          if (error) throw error;
          for (const row of data ?? []) next.set(row.entry_id, row.interest_level ?? 'Not rated');
        }
      } catch {
        // A failed lookup must not block calling or appear as an unrated visit.
      } finally {
        if (active) setRatings(next);
      }
    };
    void load();
    return () => { active = false; };
  }, [companyId, entries]);
  return ratings;
}

export const FieldSalesBadge = ({ entry, rating }: { entry: TelecallingEntry; rating?: Rating }) => {
  if (!entry.field_visit_id) return null;
  const color = rating && rating in ratingColors ? ratingColors[rating as keyof typeof ratingColors] : '#526277';
  return (
    <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 4, marginLeft: 4, verticalAlign: 'middle',
      fontSize: '0.7rem', fontWeight: 700, color: '#fff', lineHeight: 1.35 }}>
      <span title={entry.salesperson_email ? 'Field visit by ' + entry.salesperson_email : 'From Field Visits'}
        style={{ background: '#0f766e', padding: '2px 6px', borderRadius: 5 }}>Field Sales</span>
      <span title="Customer interest from the approved field visit"
        aria-label={`Customer interest: ${rating ?? 'Loading'}`}
        style={{ background: color, padding: '2px 6px', borderRadius: 5 }}>{rating ?? '…'}</span>
    </span>
  );
};
