// Startup speed: the order in which the app loads a company's data after sign-in.
// Nothing here touches the network; services are faked and the order of calls is checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const asModule = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const transpile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } }).outputText;
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
function deferred() { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }

const { loadActiveCompanyData } = await import(asModule(transpile('../src/services/startupLoad.ts')));

test('CRM and company data start together and hold the first screen; finance starts only after them', async () => {
  const started = [];
  const finance = deferred(), crm = deferred(), company = deferred();
  const loading = loadActiveCompanyData('c1', {
    hydrateFinance: id => { started.push('finance'); return finance.promise; },
    hydrateCrm: id => { started.push('crm'); return crm.promise; },
    refreshCompany: id => { started.push('company'); return company.promise; }
  });
  await tick();
  assert.deepEqual(started.sort(), ['company', 'crm'], 'finance does not compete with the first screen');

  let done = false;
  loading.then(() => { done = true; });
  crm.resolve();
  await tick();
  assert.equal(done, false, 'still waiting for the company data');
  company.resolve();
  await tick();
  assert.equal(done, true, 'first screen ready without waiting for finance');
  assert.deepEqual(started.sort(), ['company', 'crm', 'finance'], 'finance loads in the background right after');
  finance.resolve();
});

test('finance still loads when the CRM or company load fails', async () => {
  const started = [];
  await assert.rejects(loadActiveCompanyData('c1', {
    hydrateFinance: async () => { started.push('finance'); },
    hydrateCrm: async () => { throw new Error('crm failed'); },
    refreshCompany: async () => {}
  }), /crm failed/);
  assert.deepEqual(started, ['finance']);
});

test('a slow or failing finance load never delays or breaks the first screen', async () => {
  await assert.doesNotReject(loadActiveCompanyData('c1', {
    hydrateFinance: () => Promise.reject(new Error('finance down')),
    hydrateCrm: async () => {},
    refreshCompany: async () => {}
  }));
  await tick();   // no unhandled rejection is raised
});

test('a failed CRM or company load still reaches the app, so it can warn the user', async () => {
  await assert.rejects(loadActiveCompanyData('c1', {
    hydrateFinance: async () => {}, hydrateCrm: async () => { throw new Error('crm failed'); }, refreshCompany: async () => {}
  }), /crm failed/);
  await assert.rejects(loadActiveCompanyData('c1', {
    hydrateFinance: async () => {}, hydrateCrm: async () => {}, refreshCompany: async () => { throw new Error('docs failed'); }
  }), /docs failed/);
});

// --- hydrateCrmFromCloud: the four other CRM reads no longer wait for the leads read -------------

async function loadOffice({ leadsHydrate, tableOutcome }) {
  let code = transpile('../src/services/officeService.ts');
  const stubs = {
    './metricsService': 'export const metricsService = { notifyChange() {} };',
    './leadService': `export const leadService = { getActiveCompany() { return null; } }; export function hydrateLeadsFromCloud(...args) { return globalThis.__leads(...args); }`,
    './db': `export const isCloudActive = () => true; export const supabase = { from(table) { return { select() { const run = () => globalThis.__table(table); return { eq() { return run(); }, then(resolve, reject) { return run().then(resolve, reject); } }; } }; } };`,
    '../utils/uuid': 'export const generateUUID = () => "id";',
    '../utils/staffUtils': 'export const normalizeStaffEmail = e => e;',
    '../utils/dateUtils': 'export const getKolkataToday = () => "2026-11-28"; export const getKolkataDateString = () => "2026-11-28"; export const getKolkataTimeString = () => "10:00"; export const formatKolkataIsoDateTime = () => "2026-11-28T10:00:00+05:30";'
  };
  for (const [specifier, stub] of Object.entries(stubs)) code = code.replaceAll(`'${specifier}'`, JSON.stringify(asModule(stub)));
  globalThis.__leads = leadsHydrate;
  globalThis.__table = tableOutcome;
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  return import(asModule(code + `\n// ${Math.random()}`));
}

test('the follow-up, booking, quotation and resource reads start while the leads read is still running', async () => {
  const leads = deferred();
  const queried = [];
  const office = await loadOffice({
    leadsHydrate: () => leads.promise,
    tableOutcome: async table => { queried.push(table); return { data: [], error: null }; }
  });
  const hydrating = office.hydrateCrmFromCloud('11111111-1111-4111-8111-111111111111');
  await tick();
  assert.deepEqual(queried.sort(), ['bookings', 'crm_quotations', 'follow_ups', 'resources'], 'started before the leads read finished');
  leads.resolve();
  await hydrating;
});

test('if the leads read fails, hydration fails once and the other reads cause no unhandled rejection', async () => {
  const unhandled = [];
  const listener = reason => unhandled.push(reason);
  process.on('unhandledRejection', listener);
  try {
    const office = await loadOffice({
      leadsHydrate: async () => { throw new Error('leads unavailable'); },
      tableOutcome: async () => { throw new Error('table unavailable'); }
    });
    await assert.rejects(office.hydrateCrmFromCloud('11111111-1111-4111-8111-111111111111'), /leads unavailable/);
    await tick(); await tick();
    assert.deepEqual(unhandled, []);
  } finally { process.off('unhandledRejection', listener); }
});

test('a superseded refresh (shouldApply false) starts no reads at all', async () => {
  const queried = [];
  const office = await loadOffice({
    leadsHydrate: async () => {},
    tableOutcome: async table => { queried.push(table); return { data: [], error: null }; }
  });
  await office.hydrateCrmFromCloud('11111111-1111-4111-8111-111111111111', () => false);
  assert.deepEqual(queried, []);
});

test('App.tsx uses the parallel loader and no longer awaits finance, CRM and company data one after another', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /await loadActiveCompanyData\(active\.id,/);
  assert.doesNotMatch(app, /await financeService\.hydrateFromCloud\(active\.id\)/);
  assert.doesNotMatch(app, /await hydrateCrmFromCloud\(active\.id\);\s*\n\s*\/\/ Fetch docs/);
});

test('a second CRM load for the same company while one is running reuses it instead of downloading again', async () => {
  const leads = deferred();
  const queried = [];
  let leadReads = 0;
  const office = await loadOffice({
    leadsHydrate: () => { leadReads++; return leads.promise; },
    tableOutcome: async table => { queried.push(table); return { data: [], error: null }; }
  });
  const company = '11111111-1111-4111-8111-111111111111';
  const first = office.hydrateCrmFromCloud(company);
  const second = office.hydrateCrmFromCloud(company, () => true);
  assert.equal(first, second);
  await tick();
  assert.equal(leadReads, 1);
  assert.equal(queried.length, 4);
  leads.resolve();
  await first;
  await office.hydrateCrmFromCloud(company);
  assert.equal(leadReads, 2, 'a later, separate refresh still fetches fresh data');
});
