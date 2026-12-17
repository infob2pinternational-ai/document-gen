import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock3, Fuel, Plus, RefreshCw, Truck, X } from 'lucide-react';
import { supabase } from '../services/supabaseClient';
import { getKolkataToday } from '../utils/dateUtils';
import './fleet.css';

const readings = [
  ['halt_start','Halt start'], ['client_start','Client start'],
  ['client_end','Client end'], ['halt_end','Halt end']
] as const;
const fuel = [['diesel','Vehicle diesel'],['petrol','Generator petrol']] as const;
type Meter = typeof readings[number][0];
type Field = Meter | 'diesel_cost' | 'diesel_litres' | 'petrol_cost' | 'petrol_litres';
type Trip = {
  id:string; revision:number; synced_revision:number; vehicle:string; trip_date:string;
  // Round-trip existing customer, shift and litre values when editing older records.
  customer:string; location:string; driver:string; shift:string;
} & Record<Field,number|null>;
type Vehicles = Record<string,{ name:string; sheetId:number; displayOrder?:number }>;
function vehicleOptions(vehicles:Vehicles) {
  return Object.entries(vehicles)
    .sort(([,a],[,b])=>(a.displayOrder??99)-(b.displayOrder??99))
    .map(([id,vehicle])=><option key={id} value={id}>{vehicle.name}</option>);
}
type Log = { vehicles:Vehicles; trips:Trip[]; connection:string|null };
const rupees = (n:number) => '₹' + n.toLocaleString('en-IN',{maximumFractionDigits:2});
const km = (n:number) => n.toLocaleString('en-IN',{maximumFractionDigits:2})+' km';
const distance = (a:number|null,b:number|null) => a===null || b===null ? null : Number((b-a).toFixed(2));
const expense = (t:Trip) => (t.diesel_cost || 0)+(t.petrol_cost || 0);
const complete = (t:Trip) => readings.every(([key])=>t[key]!==null);
const dateText = (d:string) => d.split('-').reverse().join('/');

function startTrip(vehicle:string,trip_date:string):Trip {
  return { id:crypto.randomUUID(),revision:0,synced_revision:0,vehicle,trip_date,
    customer:'',location:'',driver:'',shift:'',halt_start:null,client_start:null,client_end:null,halt_end:null,
    diesel_cost:null,petrol_cost:null,diesel_litres:null,petrol_litres:null };
}

export function tripError(t:Trip) {
  if (!t.vehicle || !t.trip_date) return 'Choose a vehicle and date.';
  let last:number|null=null;
  for (const [key,label] of readings) {
    const value=t[key];
    if(value==null) continue;
    if(value<0 || (last!==null && value<last)) return label+' must be at least '+km(last??0)+'.';
    last=value;
  }
  const amounts=[t.diesel_cost,t.petrol_cost,t.diesel_litres,t.petrol_litres];
  if(amounts.some(v=>v!==null && v<0)) return 'Fuel entries cannot be negative.';
  if(last===null && !amounts.some(v=>v!==null && v>0)) return 'Enter at least one kilometre reading or fuel purchase.';
  return '';
}

function TripEditor({initial,vehicles,companyId,onSaved,onClose}:{
  initial:Trip;vehicles:Vehicles;companyId:string;onSaved:(trip:Trip)=>void;onClose:()=>void;
}) {
  const [t,set]=useState(initial);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const ref=useRef<HTMLDialogElement>(null);
  const pending=useRef(false);
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[]);
  const update=(k:keyof Trip,v:string|number|null)=>{set(old=>({...old,[k]:v}));setError('')};
  const total=distance(t.halt_start,t.halt_end);
  const client=distance(t.client_start,t.client_end);
  const input=(key:Meter | 'diesel_cost' | 'petrol_cost',label:string)=><label key={key}>{label}
    <input type="number" min="0" step="0.01" inputMode="decimal" value={t[key]??''} placeholder="—"
      onChange={e=>update(key,e.target.value===''?null:Number(e.target.value))}/>
  </label>;
  const submit=async(e:React.FormEvent)=>{
    e.preventDefault();
    if(pending.current) return;
    const warning=tripError(t);
    if(warning || !supabase) {setError(warning || 'Please sign in again.');return;}
    pending.current=true;setSaving(true);setError('');
    try {
      const {data,error}=await supabase.rpc('save_fleet_trip',{p_company:companyId,p_trip:t});
      if(error || data!==t.id) {
        setError(error?.code==='P0001' ? error.message : 'Could not save the trip. Check the details and your access.');
        return;
      }
      onSaved(t);
    }catch{setError('Connection interrupted. Refresh to check whether this trip was saved.')}
    finally{pending.current=false;setSaving(false)}
  };
  return <dialog ref={ref} className="fleet-editor" aria-label={t.revision?'Edit trip':'New trip'}
    onCancel={e=>{e.preventDefault();if(!saving)onClose()}}>
    <form onSubmit={submit}>
      <div className="fl-actions"><h2>{t.revision?'Edit trip':'New trip'}</h2>
        <button type="button" className="btn-ghost" aria-label="Close trip" disabled={saving} onClick={onClose}><X size={18}/></button>
      </div>
      <fieldset disabled={saving}>
        <div className="fl-grid">
          <label>Vehicle<select required disabled={!!t.revision} value={t.vehicle} onChange={e=>update('vehicle',e.target.value)}>
            <option value="">Choose vehicle</option>
            {vehicleOptions(vehicles)}
          </select></label>
          <label>Trip date<input type="date" required value={t.trip_date} onChange={e=>update('trip_date',e.target.value)}/></label>
          {([['driver','Driver',100],['location','Location',180]] as const)
            .map(([key,label,max])=><label key={key}>{label}<input type="text" maxLength={max} value={t[key]}
              onChange={e=>update(key,e.target.value)}/></label>)}
        </div>
        <h3>Odometer readings (km)</h3>
        <div className="fl-grid">{readings.map(([k,label])=>input(k,label))}</div>
        <p className="fl-summary">Total {total===null?'—':km(total)} · Client {client===null?'—':km(client)}
          {total!==null && client!==null && ' · Other '+km(total-client)}</p>
        <h3><Fuel size={16}/> Fuel purchases</h3>
        <div className="fl-grid">
          {fuel.map(([prefix,label])=>input(`${prefix}_cost`,label+' (₹)'))}
        </div>
        <p className="fl-summary">Total fuel cost <strong>{rupees(expense(t))}</strong></p>
      </fieldset>
      <small>Save any reading or fuel purchase now. Edit this trip later to complete it.</small>
      {error && <p role="alert">{error}</p>}
      <div className="fl-actions" style={{justifyContent:'flex-end',marginTop:16}}>
        <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={saving}>{saving?'Saving…':t.revision?'Update trip':'Save trip'}</button>
      </div>
    </form>
  </dialog>;
}

export default function FleetManagement({companyId}:{companyId:string}) {
  const [month,setMonth]=useState(getKolkataToday().slice(0,7));
  const [vehicle,select]=useState('');
  const [log,setLog]=useState<Log>();
  const [edit,setEdit]=useState<Trip>();
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const generation=useRef(0);
  const refresh=useCallback(async()=>{
    const gen=++generation.current;
    try{
      if(!supabase) throw Error();
      const {data,error}=await supabase.rpc('fleet_month',{p_company:companyId,p_date:month+'-01'});
      if(gen!==generation.current)return;
      if(error||!data)throw Error();
      setLog(data);setError('');
    }catch{if(gen===generation.current)setError('Cannot load the fleet log. Check access and refresh.')}
  },[companyId,month]);
  useEffect(()=>{void refresh();window.addEventListener('focus',refresh);
    return ()=>{generation.current++;window.removeEventListener('focus',refresh)}},[refresh]);
  const pending=log?.trips.some(t=>t.synced_revision<t.revision);
  useEffect(()=>{
    if(!pending)return;
    const timer=setInterval(()=>{if(!document.hidden)void refresh()},log?.connection==='connected'?8000:30000);
    return ()=>clearInterval(timer);
  },[pending,refresh,log?.connection]);
  const trips=log?.trips.filter(t=>!vehicle||t.vehicle===vehicle)??[];
  const vehicles=log?.vehicles??{};
  const sum=(f:(t:Trip)=>number)=>trips.reduce((n,t)=>n+f(t),0);
  const changeMonth=(value:string)=>{if(!value||value===month)return;setLog(undefined);setMonth(value);setNotice('')};
  const saved=(t:Trip)=>{setEdit(undefined);changeMonth(t.trip_date.slice(0,7));setNotice('Trip saved for '+t.vehicle+'.');if(month===t.trip_date.slice(0,7))void refresh()};
  return <section className="fleet-log">
    <div className="fl-actions">
      <div><h2><Truck size={24}/> Fleet Management</h2><small>B2P International · Trip and fuel log</small></div>
      <button className="btn-primary" disabled={!log || !!error} onClick={()=>setEdit(startTrip(vehicle,getKolkataToday()))}><Plus size={16}/> New trip</button>
    </div>
    <div className="fl-actions fl-filters">
      <select value={vehicle} aria-label="Filter vehicles" onChange={e=>select(e.target.value)}>
        <option value="">All vehicles</option>
        {vehicleOptions(vehicles)}
      </select>
      <input type="month" aria-label="Trip month" value={month} onChange={e=>changeMonth(e.target.value)}/>
      <button className="btn-secondary" onClick={()=>void refresh()}><RefreshCw size={15}/> Refresh</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {!log && !error && <p>Loading trips…</p>}
    {log && <>
      <div className="fl-totals">
        {[[trips.length,'Trips'],[km(sum(t=>distance(t.halt_start,t.halt_end)??0)),'Total km'],
          [km(sum(t=>distance(t.client_start,t.client_end)??0)),'Client km'],
          [rupees(sum(t=>t.diesel_cost??0)),'Vehicle diesel'],[rupees(sum(t=>t.petrol_cost??0)),'Generator petrol'],
          [rupees(sum(expense)),'Fuel total']].map(([n,title])=><div key={title}><small>{title}</small><strong>{n}</strong></div>)}
      </div>
      <div className="fl-actions"><small>Distances use paired readings only. Earlier manual entries remain in Google Sheets.</small>
        <small>{log.connection==='connected'?'Google Sheets connected':'Google Sheets unavailable · Saved trips will retry'}</small></div>
      {!trips.length?<p className="fl-empty">No CRM trips for this selection. Choose New trip to record a reading or fuel purchase.</p>:
      <div className="table-container"><table><thead><tr>{['Date / Vehicle','Driver / Location','Halt start','Client start','Client end','Halt end','Diesel','Petrol','Google Sheets',''].map(title=><th key={title}>{title}</th>)}</tr></thead>
      <tbody>{trips.map(t=><tr key={t.id}>
        <td><strong>{dateText(t.trip_date)}</strong><small>{vehicles[t.vehicle]?.name ?? t.vehicle}</small></td>
        <td>{t.driver||'—'}<small>{t.location}</small>
          {(t.customer || t.shift) && <small>{[t.customer,t.shift].filter(Boolean).join(' · ')}</small>}
        </td>
        {readings.map(([k])=><td key={k}>{t[k]??'—'}</td>)}
        {fuel.map(([k])=>{const cost=t[`${k}_cost`],litres=t[`${k}_litres`];return <td key={k}>{cost===null?'—':rupees(cost)}<small>{litres!==null && litres+' L'}</small></td>})}
        <td>{t.revision===t.synced_revision?<span><CheckCircle2 size={14}/> Synced</span>:<span><Clock3 size={14}/> Pending</span>}</td>
        <td><button className="btn-secondary" onClick={()=>setEdit(t)}>{complete(t)?'Edit':'Continue'}</button></td>
      </tr>)}</tbody></table></div>}
    </>}
    {edit && <TripEditor initial={edit} companyId={companyId} vehicles={vehicles} onClose={()=>setEdit(undefined)} onSaved={saved}/>}
  </section>;
}
