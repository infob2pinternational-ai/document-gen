import { createSign } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const oauthURL = 'https://oauth2.googleapis.com/token';
const request = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(9000) });

async function googleAccount() {
  const iss = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const key = process.env.FIREBASE_PRIVATE_KEY?.trim().replace(/^["']|["']$/g,'').replace(/\\n/g,'\n');
  if (!iss?.endsWith('.iam.gserviceaccount.com') || !key) throw Error('account');
  const iat = Math.floor(Date.now()/1000);
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const claims = { iss, iat, exp:iat+1200, aud:oauthURL,
    scope:'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email' };
  const part = encode({alg:'RS256',typ:'JWT'}) + '.' + encode(claims);
  const assertion = part + '.' + createSign('RSA-SHA256').update(part).sign(key,'base64url');
  const token = await request(oauthURL,{ method:'POST',body:new URLSearchParams({
    grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion
  }) });
  if (!token.ok) throw Error('account');
  const headers = { Authorization:'Bearer ' + (await token.json()).access_token };
  const info = await request('https://www.googleapis.com/oauth2/v2/userinfo',{headers});
  if (!info.ok) throw Error('account');
  const identity = await info.json();
  if (identity.email!==iss || !identity.verified_email) throw Error('identity');
  return {headers, email:identity.email};
}

const cell = value => value==null ? {} : { userEnteredValue: typeof value==='number'
  ? {numberValue:value} : {stringValue:String(value)} };

export function tripRow(t) {
  const total = t.diesel_cost==null && t.petrol_cost==null ? null
    : Number(((t.diesel_cost || 0)+(t.petrol_cost || 0)).toFixed(2));
  return {values:[t.trip_date.split('-').reverse().join('-'),t.customer,t.driver,t.shift,
    t.halt_start,t.client_start,t.client_end,t.halt_end,total,t.diesel_cost,t.petrol_cost,
    t.diesel_litres,t.petrol_litres,t.location,'B2P:'+t.id].map(cell)};
}

export function planWrites(job, ranges) {
  const requests = [];
  const refs = new Map();
  const tabs = Object.keys(job.vehicles);
  if (ranges.length!==tabs.length) throw Error('layout');
  for (const [index,tab] of tabs.entries()) {
    const rows = ranges[index].values || [];
    if (!rows.some(row=>row[0]==='B2P Trip ID')) throw Error('layout');
    for (const [n,row] of rows.entries()) {
      if (!row[0]?.startsWith('B2P:')) continue;
      if (refs.has(row[0])) throw Error('duplicate');
      refs.set(row[0],{tab,rowIndex:n});
    }
  }
  for (const t of job.trips) {
    const vehicle = job.vehicles[t.vehicle];
    const ref = refs.get('B2P:'+t.id);
    if (!vehicle || (ref && ref.tab!==t.vehicle) || (!ref && t.synced_revision>0)) throw Error('layout');
    const sheetId = vehicle.sheetId;
    const rows = [tripRow(t)];
    const fields = 'userEnteredValue';
    requests.push(ref
      ? {updateCells:{start:{sheetId,rowIndex:ref.rowIndex,columnIndex:0},rows,fields}}
      : {appendCells:{sheetId,rows,fields}});
  }
  return requests;
}

async function sync(job,headers) {
  const base = 'https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(job.workbook);
  async function call(path,body) {
    const response = await request(base+path,body
      ? {method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(body)}
      : {headers});
    const data = await response.json();
    if (data.error?.details?.some(d=>d.reason==='SERVICE_DISABLED')) throw Error('api_disabled');
    if (response.status===403 || response.status===404) throw Error('sharing');
    if (!response.ok) throw Error('unavailable');
    return data;
  }
  const params = new URLSearchParams();
  for (const tab of Object.keys(job.vehicles)) params.append('ranges',"'"+tab+"'!O1:O");
  const {valueRanges} = await call('/values:batchGet?'+params);
  const requests = planWrites(job,valueRanges);
  if (requests.length) await call(':batchUpdate',{requests});
}

export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method!=='POST') return res.status(405).end();
  const ticket = req.body?.ticket;
  if (typeof ticket!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(ticket)) return res.status(403).end();
  const db=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,
    {auth:{persistSession:false,autoRefreshToken:false}});
  // The browser cannot choose the spreadsheet, destination tab or payload.
  const {data:job,error} = await db.rpc('fleet_claim',{p_ticket:ticket});
  if(error || !job?.lease) return res.status(403).end();
  let status='connected', identity=null;
  try {
    const account=await googleAccount();
    identity=account.email;
    await sync(job,account.headers);
  } catch(e) {
    status=['account','identity','layout','duplicate','sharing','api_disabled'].includes(e.message) ? e.message : 'unavailable';
  }
  const result=await db.rpc('fleet_finish',{p_lease:job.lease,p_status:status,p_identity:identity,
    p_rows:status==='connected' ? job.trips.map(({id,revision})=>({id,revision})) : []});
  return res.status(result.data && status==='connected' ? 200 : 503).json({ok:!!result.data && status==='connected'});
}
