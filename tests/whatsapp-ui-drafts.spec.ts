import {test,expect,type Page} from '@playwright/test';
const company='a0000000-0000-4000-a000-000000000001';
const foreign='b0000000-0000-4000-b000-000000000002';
const conversation='c1000000-0000-4000-a000-000000000001';
const input=(page:Page)=>page.getByRole('textbox',{name:'Message',exact:true});
async function open(page:Page){
 await page.routeWebSocket('**/*',socket=>socket.close());
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(!['127.0.0.1','localhost'].includes(url.hostname))return route.abort();
  if(url.pathname.endsWith('/services/apiAuth.ts'))return route.fulfill({contentType:'application/javascript',body:'export async function authenticatedHeaders(){return {"Content-Type":"application/json",Authorization:"Bearer synthetic-only"};}'});
  if(url.pathname.includes('whatsapp-media'))throw new Error('UI-only release must never request media capabilities');
  return route.fallback();
 });
 await page.addInitScript(({company,foreign,conversation})=>{
  if(sessionStorage.getItem('__ui_seeded'))return;sessionStorage.setItem('__ui_seeded','1');
  const row=(id:string,company_id:string,name:string)=>({id,company_id,customer_name:name,phone:'0000000000',last_message:'Synthetic history',last_message_at:'2026-10-14T00:00:00Z',status:'open',unread_count:0,created_at:'2026-10-14T00:00:00Z',updated_at:'2026-10-14T00:00:00Z'});
  localStorage.setItem('docgen_whatsapp_conversations',JSON.stringify([row(conversation,company,'Draft fixture 1'),row('c1000000-0000-4000-a000-000000000002',company,'Draft fixture 2'),row('c1000000-0000-4000-b000-000000000003',foreign,'Foreign draft fixture')]));
 },{company,foreign,conversation});
 await page.goto('/billing/verification/whatsapp-draft-fixture.html');await expect(input(page)).toBeVisible();
}
test('exact text survives reload and conversation switching without sending',async({page})=>{
 let sends=0;await page.route('**/api/whatsapp?*',r=>{sends++;return r.abort();});await open(page);
 await input(page).fill('  Synthetic draft\nsecond line  ');await page.reload();await expect(input(page)).toHaveValue('  Synthetic draft\nsecond line  ');
 await page.getByRole('button',{name:'Open conversation with Draft fixture 2',exact:true}).click();await expect(input(page)).toHaveValue('');
 await page.getByRole('button',{name:'Open conversation with Draft fixture 1',exact:true}).click();await expect(input(page)).toHaveValue('  Synthetic draft\nsecond line  ');expect(sends).toBe(0);
});
test('drafts stay scoped to company and user, while the conversation list is the same in every company profile',async({page})=>{
 await open(page);await input(page).fill('Original user draft');await page.getByRole('button',{name:'Switch synthetic user'}).click();await expect(input(page)).toHaveValue('');await input(page).fill('Second user draft');
 await page.getByRole('button',{name:'Switch synthetic user'}).click();await expect(input(page)).toHaveValue('Original user draft');
 await page.getByRole('button',{name:'Switch synthetic company'}).click();await expect(input(page)).toHaveValue('');
 // One WhatsApp number: switching company profile keeps every conversation visible, including the other company's.
 await expect(page.getByRole('button',{name:'Open conversation with Draft fixture 1',exact:true})).toHaveCount(1);
 await expect(page.getByRole('button',{name:'Open conversation with Foreign draft fixture',exact:true})).toHaveCount(1);
 await page.getByRole('button',{name:'Switch synthetic company'}).click();await expect(input(page)).toHaveValue('Original user draft');
});
test('existing API payload and acceptance work without a persisted response or new fields',async({page})=>{
 let sends=0;await open(page);await page.route('**/api/whatsapp?*',async route=>{
  sends++;expect(new URL(route.request().url()).pathname).toBe('/api/whatsapp');const body=route.request().postDataJSON();
  expect(Object.keys(body).sort()).toEqual(['company_id','conversation_id','phone','sender_email','sender_name','text','type'].sort());
  expect(body.company_id).toBe(company);expect(body.conversation_id).toBe(conversation);expect(body.type).toBe('text');
  await new Promise(r=>setTimeout(r,400));await route.fulfill({contentType:'application/json',body:JSON.stringify({success:true,messageId:'wamid.synthetic-ui'})});
 });
 await input(page).fill('Synthetic acceptance');await input(page).press('Enter');await input(page).press('Enter');
 await expect(input(page)).toHaveValue('');expect(sends).toBe(1);await page.reload();await expect(input(page)).toHaveValue('');
 await expect(page.getByTestId('whatsapp-message-feed')).toContainText('Synthetic acceptance');
});
for(const mode of ['rejected','network-loss'])test(mode+' keeps draft after reload without automatic retry',async({page})=>{
 let sends=0;await open(page);await page.route('**/api/whatsapp?*',route=>{sends++;return mode==='rejected'?route.fulfill({status:400,contentType:'application/json',body:'{"error":"Synthetic rejection"}'}):route.abort('timedout');});
 await input(page).fill('Preserved draft');await input(page).press('Enter');await expect(page.getByText(/Check delivery before manually retrying/)).toBeVisible();await expect(input(page)).toHaveValue('Preserved draft');
 await page.reload();await expect(input(page)).toHaveValue('Preserved draft');expect(sends).toBe(1);
});
test('storage errors retain in-memory text and explicit discard clears saved text',async({page})=>{
 await open(page);await input(page).fill('Saved draft');await page.getByRole('button',{name:'Discard draft'}).click();await page.reload();await expect(input(page)).toHaveValue('');
 await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.startsWith('docgen_whatsapp_ui_draft_v1:'))throw new Error('Synthetic storage failure');return original.call(this,k,v);};});
 await input(page).fill('Memory only draft');await expect(page.getByText(/Draft storage is unavailable/)).toBeVisible();
 await page.getByRole('button',{name:'Open conversation with Draft fixture 2',exact:true}).click();await page.getByRole('button',{name:'Open conversation with Draft fixture 1',exact:true}).click();await expect(input(page)).toHaveValue('Memory only draft');
});
test('chats can be resolved and reopened, filters follow, and the 24-hour notice shows',async({page})=>{
 await open(page);
 const list=page.getByTestId('whatsapp-conversations');
 await expect(page.getByRole('button',{name:/^Open \(3\)$/})).toBeVisible();
 await expect(page.getByTestId('whatsapp-24h-warning')).toBeVisible();
 await page.getByRole('button',{name:'Resolve',exact:true}).click();
 await expect(page.getByText('Chat marked as resolved.')).toBeVisible();
 await expect(page.getByRole('button',{name:/^Open \(2\)$/})).toBeVisible();
 await page.getByRole('button',{name:/^Resolved \(1\)$/}).click();
 await expect(list.getByText('Resolved',{exact:true})).toHaveCount(1);
 if(process.env.WA_SHOT)await page.screenshot({path:process.env.WA_SHOT});
 await page.getByRole('button',{name:'Reopen',exact:true}).click();
 await expect(page.getByRole('button',{name:/^Open \(3\)$/})).toBeVisible();
});
test('a customer voice note can be played inside the chat',async({page})=>{
 const voice='d1000000-0000-4000-a000-000000000001';
 await page.addInitScript(({conversation,company,voice})=>{
  if(sessionStorage.getItem('__media_seeded'))return;sessionStorage.setItem('__media_seeded','1');
  localStorage.setItem('docgen_whatsapp_messages',JSON.stringify({[conversation]:[{id:voice,conversation_id:conversation,company_id:company,sender_type:'customer',sender_name:'Customer',
   text:'🎤 Voice note (open Bizylead to view)',message_type:'document',attachment_type:'document',status:'delivered',timestamp:'2026-10-14T00:00:00Z',created_at:'2026-10-14T00:00:00Z',
   raw_payload:{media:{id:'1139555442469796',kind:'audio'}}}]}));
 },{conversation,company,voice});
 await open(page);
 let asked='';
 await page.route('**/api/whatsapp-media?*',route=>{asked=route.request().url();return route.fulfill({contentType:'audio/ogg',body:Buffer.from('OggS')});});
 const feed=page.getByTestId('whatsapp-message-feed');
 await expect(feed.getByText('🎤 Voice note',{exact:true})).toBeVisible();
 await expect(feed.getByText(/open Bizylead/)).toHaveCount(0);
 await feed.getByRole('button',{name:'Play voice note'}).click();
 await expect(feed.locator('audio')).toHaveCount(1);
 expect(asked).toContain('message_id='+voice);
});
test('replies sent from Bizylead show as placeholders, but never next to the same real reply',async({page})=>{
 await page.addInitScript(({conversation,company})=>{
  if(sessionStorage.getItem('__placeholder_seeded'))return;sessionStorage.setItem('__placeholder_seeded','1');
  const row=(id:string,wa:string,text:string,placeholder:boolean,ts:string)=>({id,conversation_id:conversation,company_id:company,wa_message_id:wa,sender_type:'staff',
   sender_name:placeholder?'Bizylead':'Staff',text,message_type:'text',status:'delivered',timestamp:ts,created_at:ts,raw_payload:placeholder?{sentFromBizylead:true}:null});
  localStorage.setItem('docgen_whatsapp_messages',JSON.stringify({[conversation]:[
   row('e1000000-0000-4000-a000-000000000001','wamid.SAME','Real reply from the CRM',false,'2026-10-14T00:00:00Z'),
   row('e1000000-0000-4000-a000-000000000002','wamid.SAME','Reply sent from Bizylead (text not available in the CRM)',true,'2026-10-14T00:00:01Z'),
   row('e1000000-0000-4000-a000-000000000003','wamid.OTHER','Reply sent from Bizylead (text not available in the CRM)',true,'2026-10-14T00:01:00Z'),
   row('e1000000-0000-4000-a000-000000000004','wamid.OTHER','Reply sent from Bizylead (text not available in the CRM)',true,'2026-10-14T00:01:01Z')]}));
 },{conversation,company});
 await open(page);
 const feed=page.getByTestId('whatsapp-message-feed');
 await expect(feed.getByText('Real reply from the CRM')).toBeVisible();
 await expect(feed.getByText(/Reply sent from Bizylead/)).toHaveCount(1);
});
test('a WhatsApp contact can be added to Daily Entry once, without creating a lead',async({page})=>{
 await page.route(url=>url.pathname.endsWith('/services/telecallingService.ts'),route=>route.fulfill({contentType:'application/javascript',body:`
  const entries=[];
  export const telecallingService={
   async createEntry(input){
    const entry={...input,id:'daily-1'};entries.push(entry);window.__dailyEntries=entries;
    // Mirror the live inbox view on the next poll of the local fixture.
    const key='docgen_whatsapp_conversations';
    const chats=JSON.parse(localStorage.getItem(key));
    Object.assign(chats[0],{pending_since:null,daily_entry_date:entry.entry_date,daily_entry_status:entry.call_status});
    localStorage.setItem(key,JSON.stringify(chats));
    return {success:true,entry};
   }
  };`}));
 await open(page);
 await page.evaluate(()=>{
   const key='docgen_whatsapp_conversations';
   const chats=JSON.parse(localStorage.getItem(key)!);
   chats[0].pending_since='2026-10-14T00:00:00Z';
   localStorage.setItem(key,JSON.stringify(chats));
 });
 await page.getByRole('button',{name:'Refresh',exact:true}).click();
 const pending=page.locator('.wa-pending-tab');
 await expect(pending).toContainText('1');
 await expect(page.getByRole('group',{name:'Quick call status'})).toBeVisible();
 const add=page.getByRole('button',{name:'Add to Daily Entry',exact:true}).first();
 await add.click();
 const dialog=page.getByRole('dialog',{name:/Add Draft fixture 1 to Daily Entry/});
 await expect(dialog).toBeVisible();
 await dialog.getByLabel('LED Wall Rental').check();
 await dialog.getByLabel('Custom').check();
 await dialog.getByLabel('Describe the custom requirement').fill('Stage lighting');
 await dialog.getByRole('button',{name:'Add to Daily Entry',exact:true}).click();
 await expect(dialog).toHaveCount(0);
 await expect(page.getByText(/Added to Daily Entry/)).toBeVisible();
 await expect(pending).toContainText('0');
 await expect(page.getByRole('group',{name:'Quick call status'})).toHaveCount(0);
 await expect(page.getByText('In Daily Entry',{exact:true})).toBeVisible();
 const saved=await page.evaluate(()=>(window as any).__dailyEntries);
 expect(saved).toHaveLength(1);
 expect(saved[0]).toMatchObject({phone:'0000000000',company_name:'Draft fixture 1',call_status:'Interested / Details Shared',created_by_email:'synthetic@example.invalid',
  requirements:['led_wall_display_rental','other'],requirement_other:'Stage lighting'});
 await page.getByRole('button',{name:'Open conversation with Draft fixture 2',exact:true}).click();
 await page.getByRole('button',{name:'Open conversation with Draft fixture 1',exact:true}).click();
 await expect(page.getByText('In Daily Entry',{exact:true})).toBeVisible();
});
