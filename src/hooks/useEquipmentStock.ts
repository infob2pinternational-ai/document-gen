import { useEffect, useState } from 'react';
import { supabase } from '../services/supabaseClient';

export type Stock = { capacity: number | null; used: number; peak_date: string; unmeasured: boolean };
const display = (n: number) => Number(n.toFixed(2));
const dateLabel = (iso: string) => iso.split('-').reverse().join('/');
const unit = (category: string) => category === 'LED Wall' ? 'sq ft' : 'Lookwalkers';

export function stockMessage(category: string, amount: number, stock?: Stock) {
  const capacity = stock?.capacity ?? (category === 'LED Wall' ? 200 : null);
  if (capacity == null || !amount) return '';
  const free = display(Math.max(0,capacity - (stock?.used ?? 0)));
  if (amount <= free) return '';
  const day = stock ? ' on ' + dateLabel(stock.peak_date) : '';
  return 'Only ' + free + ' ' + unit(category) + ' available' + day + '. Short by ' +
    display(amount-free) + ' ' + unit(category) + '.';
}

// Only aggregate stock leaves the database, including on the restricted calendar.
export function useEquipmentStock(category: string, start: string, end: string, exclude?: string, revision?: unknown) {
  const key = [category,start,end,exclude].join('/');
  const [result,setResult] = useState<{key:string; stock?:Stock}>();
  const enabled = Boolean(category && start && end && start <= end);
  useEffect(() => {
    if (!enabled || !supabase) return;
    let current = true;
    const client = supabase;
    const timer = setTimeout(async () => {
      try {
        const {data,error} = await client.rpc('calendar_equipment_stock',{
          p_category:category, p_start:start, p_end:end, p_exclude:exclude || null
        });
        if (current) setResult({key,stock: error || !data ? undefined : data});
      } catch {
        if (current) setResult({key});
      }
    },150);
    return () => {current=false;clearTimeout(timer);};
  },[key,enabled,category,start,end,exclude,revision]);
  const stock = enabled && result?.key === key ? result.stock : undefined;
  let description = '';
  if (enabled) {
    if (stock) {
      const free = display(Math.max(0,(stock.capacity ?? 0) - stock.used));
      description = stock.capacity == null ? 'Enter the number requested by the client.' :
        free + ' of ' + stock.capacity + ' ' + unit(category) + ' available for these dates.';
    } else if (supabase && result?.key !== key) description = 'Checking availability…';
    else if (supabase) description = 'Live availability unavailable. Stock will be checked on save.';
    else if (category === 'LED Wall') description = 'LED wall stock · 200 sq ft';
  }
  return {stock,description};
}
