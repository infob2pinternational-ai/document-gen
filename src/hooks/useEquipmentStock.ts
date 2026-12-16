import { useEffect, useState } from 'react';
import { supabase } from '../services/supabaseClient';

export type Stock = { capacity: number | null; used: number; peak_date: string; unmeasured: boolean };
const display = (n: number) => Number(n.toFixed(2));
const dateLabel = (iso: string) => iso.split('-').reverse().join('/');
const unit = (category: string, n: number) => category === 'LED Wall' ? 'sq ft' : n === 1 ? 'Lookwalker' : 'Lookwalkers';

export function shortage(category: string, amount: number, stock?: Stock) {
  const capacity = stock?.capacity ?? (category === 'LED Wall' ? 200 : 2);
  return display(Math.max(0,(stock?.used ?? 0) + amount - capacity));
}

export function stockMessage(category: string, amount: number, stock?: Stock) {
  const missing = shortage(category, amount, stock);
  if (!amount || !missing) return '';
  const free = display(Math.max(0, amount - missing));
  const day = stock ? ' on ' + dateLabel(stock.peak_date) : '';
  return 'Only ' + free + ' ' + unit(category,free) + ' available' + day + '. Short by ' +
    missing + ' ' + unit(category,missing) + ' in total.';
}

async function readStock(category: string, start: string, end: string, exclude?: string): Promise<Stock | undefined> {
  if (!supabase) return;
  const {data,error} = await supabase.rpc('calendar_equipment_stock',{
    p_category:category, p_start:start, p_end:end, p_exclude:exclude || null
  });
  if (error || !data || data.capacity == null) throw new Error('Could not check stock. Please try again.');
  return data;
}

// Only aggregate stock leaves the database, including on the restricted calendar.
export function useEquipmentStock(category: string, start: string, end: string, exclude?: string, revision?: unknown) {
  const key = [category,start,end,exclude].join('/');
  const [result,setResult] = useState<{key:string; stock?:Stock}>();
  const enabled = Boolean(category && start && end && start <= end);
  useEffect(() => {
    if (!enabled || !supabase) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const stock = await readStock(category,start,end,exclude);
        if (current) setResult({key,stock});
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
        free + ' of ' + stock.capacity + ' ' + unit(category,stock.capacity) + ' available for these dates.';
    } else if (supabase && result?.key !== key) description = 'Checking availability…';
    else if (supabase) description = 'Live availability unavailable. Stock will be checked on save.';
    else description = category === 'LED Wall' ? 'LED wall stock · 200 sq ft' : 'Lookwalker stock · 2 units';
  }
  async function refresh() {
    const latest = await readStock(category,start,end,exclude);
    if (latest) setResult({key,stock:latest});
    return latest;
  }
  return {stock,description,refresh};
}
