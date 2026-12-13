import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const asModule = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;

function transpile(filePath) {
  const code = readFileSync(new URL(filePath, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(code, {
    fileName: filePath,
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext }
  });
  return outputText;
}

async function load(path, replacements = {}) {
  let outputText = transpile(path);
  for (const [from, to] of Object.entries(replacements)) {
    const target = typeof to === 'string' && to.startsWith('data:') ? to : asModule(to);
    outputText = outputText.replaceAll(`'${from}'`, JSON.stringify(target));
    outputText = outputText.replaceAll(`"${from}"`, JSON.stringify(target));
  }
  return import(asModule(outputText));
}

test('IST week, month and timestamp boundaries agree at midnight', async () => {
  const {isDateInBounds, getDateRangeBounds} = await load('../src/services/metricsService.ts', {
    '../utils/dateUtils': transpile('../src/utils/dateUtils.ts').replace('function getKolkataToday() {', "function getKolkataToday() { return '2026-12-13';"),
    '../utils/staffUtils': transpile('../src/utils/staffUtils.ts')
  });
  const month = getDateRangeBounds({type:'this_month'});
  assert.deepEqual(month, {start:'2026-12-01',end:'2026-12-31'});
  assert.deepEqual(getDateRangeBounds({type:'this_week'}), {start:'2026-12-07',end:'2026-12-13'});
  assert.equal(isDateInBounds('2026-11-30T18:30:00Z', month), true);
  assert.equal(isDateInBounds('2026-12-31T18:30:00Z', month), false);
  assert.equal(isDateInBounds('2026-12-31', month), true);
});

test('dashboard pages by company, normalizes follow-ups and rejects incomplete refreshes', async () => {
  const {dashboardSnapshot} = await load('../src/services/dashboardSnapshot.ts', {
    './db': 'export const supabase = { from(table) { return globalThis.dashboardQuery(table); } };',
    './financeService': 'export const financeService = {getSalesInvoices: (_, data) => data.documents.map(d=>({balance_amount:d.total}))};'
  });
  let fail = false;
  globalThis.dashboardQuery = table => ({
    select(){ return this; },
    eq(column,value){ assert.equal(column,'company_id'); assert.equal(value,'A'); return this; },
    or(filter){ assert.equal(table,'resources'); assert.equal(filter,'company_id.is.null,company_id.eq.A'); return this; },
    order(key){ assert.equal(key,'id'); return this; },
    range(start,end){
      if (table==='documents' && fail) return {error:new Error('offline')};
      const rows = table==='documents' ? Array.from({length:501},(_,id)=>({id,total:1}))
        : table==='follow_ups' ? [{status:'completed', follow_up_date:'2026-12-02'}] : [];
      return {data:rows.slice(start,end+1),count:rows.length};
    }
  });
  try {
    const data = await dashboardSnapshot('A');
    assert.equal(data.outstandingReceivables,501);
    assert.equal(data.followUps[0].status,'COMPLETED');
    assert.equal(data.followUps[0].due_date,'2026-12-02');
    fail = true;
    await assert.rejects(dashboardSnapshot('A'),/offline/);
    await assert.rejects(dashboardSnapshot(''),/Select a company/);
  } finally { delete globalThis.dashboardQuery; }
});
