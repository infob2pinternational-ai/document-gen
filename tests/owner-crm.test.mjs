import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const asModule = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
async function load(path, replacements = {}) {
  let { outputText } = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    fileName: path, compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext }
  });
  for (const [from, to] of Object.entries(replacements)) {
    outputText = outputText.replace(`'${from}'`, JSON.stringify(to));
  }
  return import(asModule(outputText));
}
const staff = await load('../src/utils/staffUtils.ts');

const dateUtilsUrl = asModule(`
  export function getKolkataDateString(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
    const get = type => parts.find(p => p.type === type)?.value || '';
    return \`\${get('year')}-\${get('month')}-\${get('day')}\`;
  }
  export function getKolkataTimeString(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(date);
    const get = type => parts.find(p => p.type === type)?.value || '';
    return \`\${get('hour')}:\${get('minute')}\`;
  }
  export function getKolkataToday() { return getKolkataDateString(); }
  export function formatKolkataIsoDateTime(dueDate, dueTime) {
    const time = (dueTime || '10:00').trim();
    const parts = time.split(':');
    const hour = (parts[0] || '10').padStart(2, '0');
    const minute = (parts[1] || '00').padStart(2, '0');
    const second = (parts[2] ? parts[2].slice(0, 2) : '00').padStart(2, '0');
    return \`\${dueDate}T\${hour}:\${minute}:\${second}+05:30\`;
  }
`);

test('shared lead save requires cloud confirmation and is visible from a fresh browser cache', async () => {
  const original = globalThis.localStorage;
  const rows = new Map();
  globalThis.localStorage = { getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value) };
  const dbUrl = asModule(`
    export let failure = 'Permission denied';
    export let active = true;
    export function setFailure(value) { failure = value; }
    export function setActive(value) { active = value; }
    const leads = new Map();
    export const isCloudActive = () => active;
    export const supabase = { from(table) { return {
      upsert(row) {
        if (table !== 'leads') return { select() { return { async single() { return failure ? { error: { message: failure } } : { data: { id: row.id }, error: null }; } }; } };
        return { select() { return { async single() {
          if (failure) return { error: { message: failure } };
          if (!['hot', 'warm', 'cold'].includes(row.priority)) return { error: { message: 'leads_priority_check' } };
          row.lead_number = leads.get(row.id)?.lead_number || 'B2P-LD-' + (1001 + leads.size);
          leads.set(row.id, row);
          return { data: { id: row.id, lead_number: row.lead_number }, error: null };
        } }; } };
      },
      select() { return { async eq(column, value) {
        return { data: table === 'leads' ? [...leads.values()].filter(row => row[column] === value) : [] };
      } }; }
    }; } };
  `);
  try {
    const db = await import(dbUrl);
    const { leadService, hydrateLeadsFromCloud } = await load('../src/services/leadService.ts', {
      './metricsService': asModule('export const metricsService = { notifyChange() {} };'),
      './db': dbUrl,
      '../utils/uuid': asModule('export const generateUUID = () => "shared-lead";'),
      '../utils/staffUtils': asModule(`export const normalizeStaffEmail = ${staff.normalizeStaffEmail.toString()};`)
    });
    const company = '11111111-1111-4111-8111-111111111111';
    const input = { company_id: company, customer_name: 'Shared enquiry', phone: '1234567890' };
    await assert.rejects(leadService.saveLead(input), /Permission denied/);
    assert.equal(leadService.getLeads(company).length, 0);
    await assert.rejects(leadService.addLeadActivity({ lead_id: 'shared-lead', company_id: company,
      user_email: 'creator@example.com', action: 'Note Logged', note: 'Unsaved call' }), /Permission denied/);
    assert.equal(leadService.getLeadActivities('shared-lead').length, 0);
    db.setActive(false);
    await assert.rejects(leadService.saveLead(input), /sign in again/);
    db.setActive(true);
    db.setFailure(null);
    const saved = await leadService.saveLead(input, 'creator@example.com');
    rows.clear();
    await hydrateLeadsFromCloud(company);
    assert.equal(leadService.getLeads(company)[0].id, saved.id);
    assert.equal(leadService.getLeads(company)[0].priority, 'WARM');
    assert.equal(leadService.getLeads('22222222-2222-4222-8222-222222222222').length, 0);
    db.setFailure('Network unavailable');
    await assert.rejects(leadService.saveLead({ ...saved, customer_name: 'Unsaved edit' }), /Network unavailable/);
    assert.equal(leadService.getLeads(company)[0].customer_name, 'Shared enquiry');
  } finally {
    if (original === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = original;
  }
});

test('automatic CRM refresh is enabled for staff as well as owners', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /useCrmRefresh\(user\?\.id, activeProfile\?\.id,\s*isSupabaseConfigured\(\) && !publicViewDocId\)/);
});

test('live CRM follow-ups and quotation approvals survive loading on another device', async () => {
  const original = globalThis.localStorage;
  const rows = new Map();
  globalThis.localStorage = { getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value) };
  const dbUrl = asModule(`
    export const saved = {};
    export let failure = false;
    export let migrationVersion = 0;
    export let reviewVersion = 0;
    export function setReviewVersion(value) { reviewVersion = value; }
    export function setMigrationVersion(value) { migrationVersion = value; }
    export function setFailure(value) { failure = value; }
    export const isCloudActive = () => true;
    export const supabase = { async rpc(name) { return { data: name === 'followup_accountability_version' ? reviewVersion : migrationVersion, error: null }; }, from(table) { return {
      upsert(row) { return { select() { return { async single() {
        if (failure) return { error: { message: 'permission denied' } };
        if (table === 'follow_ups' && !['pending','completed','cancelled','snoozed','overdue'].includes(row.status))
          return { error: { message: 'follow_ups_status_check' } };
        if (table === 'crm_quotations' && (!row.date || !row.service_summary || !row.phone))
          return { error: { message: 'required quotation field missing' } };
        saved[table] = structuredClone(row);
        return { data: { id: row.id } };
      } }; } }; },
      delete() { return { eq(col, val) { delete saved[table]; return { select() { return Promise.resolve({ data: [{ id: val }] }); } }; } }; },
      select() { const result = { data: saved[table] ? [saved[table]] : [] };
        return { eq() { return Promise.resolve(result); }, then(resolve) { return Promise.resolve(result).then(resolve); } };
      }
    }; } };
  `);
  try {
    const db = await import(dbUrl);
    const { officeService, hydrateCrmFromCloud } = await load('../src/services/officeService.ts', {
      './metricsService': asModule('export const metricsService = { notifyChange() {} };'),
      './leadService': asModule('export const leadService = { getActiveCompany() { return null; }, async refreshLeadActivities() {}, async addLeadActivity() {}, async updateLeadStatus() {}, async updateLeadNextFollowUpAt() {} }; export async function hydrateLeadsFromCloud() {}'),
      './db': dbUrl,
      '../utils/uuid': asModule('export const generateUUID = () => "33333333-3333-4333-8333-333333333333";'),
      '../utils/staffUtils': asModule(`export const normalizeStaffEmail = ${staff.normalizeStaffEmail.toString()};`),
      '../utils/dateUtils': dateUtilsUrl
    });
    const company = '11111111-1111-4111-8111-111111111111';
    const lead = '22222222-2222-4222-8222-222222222222';
    await assert.rejects(officeService.saveFollowUp({ company_id: company, lead_id: lead,
      customer_name: 'Enquiry', due_date: '2026-09-21', reason: 'Call customer' }, 'staff@example.com'), /not saved.*migration/);
    assert.equal(db.saved.follow_ups, undefined);
    assert.equal(officeService.getFollowUps('all', company).length, 0);
    db.setMigrationVersion(1);
    await assert.rejects(officeService.saveFollowUp({ company_id: company, customer_name: 'Synthetic review setup check', due_date: '2026-09-21' }, 'staff@example.test'), /review database setup/);
    assert.equal(db.saved.follow_ups, undefined);
    db.setReviewVersion(1);
    const follow = await officeService.saveFollowUp({ company_id: company, lead_id: lead, customer_name: 'Enquiry', due_date: '2026-09-21', due_time: '15:45', reason: 'Call customer' }, 'staff@example.com');
    assert.equal(db.saved.follow_ups.follow_up_time, '15:45');
    assert.equal(db.saved.follow_ups.lead_id, lead);
    assert.equal(db.saved.follow_ups.status, 'pending');
    assert.equal(db.saved.follow_ups.customer_id, undefined);
    rows.clear();
    await hydrateCrmFromCloud(company);
    assert.equal(officeService.getFollowUps('all', company)[0].due_time, '15:45');
    await officeService.completeFollowUp(follow.id, 'Done', 'staff@example.com');
    rows.clear();
    await hydrateCrmFromCloud(company);
    assert.equal(officeService.getFollowUps('completed', company)[0].status, 'COMPLETED');
    await officeService.deleteFollowUp(follow.id);
    assert.equal(officeService.getFollowUps('all', company).length, 0);
    const q = { id: '44444444-4444-4444-8444-444444444444', company_id: company, quotation_number: 'Q1', customer_name: 'Enquiry', customer_phone: '1234567890', service_required: 'LED Van', total: 80000, approval_status: 'WAITING_APPROVAL', created_by_email: 'staff@example.com' };
    await officeService.saveQuotation(q, 'staff@example.com');
    await officeService.ownerApproveQuotation(q.id, 'owner@example.com', 'Approved');
    assert.equal(db.saved.crm_quotations.total, 80000);
    assert.equal(db.saved.crm_quotations.approval_status, 'APPROVED');
    rows.clear();
    await hydrateCrmFromCloud(company);
    assert.equal(officeService.getQuotations(company)[0].approved_by_email, 'owner@example.com');
    assert.equal(officeService.getQuotations(company)[0].customer_phone, '1234567890');
    db.setFailure(true);
    await assert.rejects(officeService.ownerRejectQuotation(q.id, 'owner@example.com', 'Rejected'), /permission denied/);
    assert.equal(officeService.getQuotations(company)[0].approval_status, 'APPROVED');
  } finally {
    if (original === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = original;
  }
});

test('owner is listed once even when old assignments use the misspelled address', () => {
  const leads = [{ assigned_telecaller_email: 'sarathjohnpanegdan@gmail.com' }];
  const followUps = [{ assigned_staff_email: 'SARATHJOHNPANENGADAN@gmail.com ' }];
  const list = staff.getAvailableStaffList('sarathjohnpanengadan@gmail.com', leads, followUps);
  assert.equal(list.filter(row => row.name === 'Sarath John Panengadan').length, 1);
  assert.equal(list[0].email, 'sarathjohnpanengadan@gmail.com');
  assert.match(list[0].label, /\(You\)/);
  assert.equal(leads[0].assigned_telecaller_email, 'sarathjohnpanegdan@gmail.com');
});

test('staff normalization preserves distinct staff accounts', () => {
  const list = staff.getAvailableStaffList('brutf5354@gmail.com', [
    { assigned_telecaller_email: 'Sivasatheesan33@gmail.com' },
    { assigned_telecaller_email: 'sivasatheesan33@gmail.com ' }
  ]);
  assert.equal(list.filter(row => row.email === 'sivasatheesan33@gmail.com').length, 1);
  assert.equal(list[0].email, 'brutf5354@gmail.com');
  assert.equal(staff.normalizeStaffEmail(null), '');
});

test('known confirmed staff accounts are available before they receive records', () => {
  const list = staff.getAvailableStaffList('fransonputhukkara@gmail.com', [], []);
  assert.deepEqual(
    list.map(row => row.email).sort(),
    [
      'brutf5354@gmail.com',
      'fransonputhukkara@gmail.com',
      'sarathjohnpanengadan@gmail.com',
      'sivasatheesan33@gmail.com'
    ].sort()
  );
  assert.equal(list.filter(row => row.email === 'sarathjohnpanegdan@gmail.com').length, 0);
});

test('CRM hydration ignores obsolete requests and preserves newer local lead edits', async () => {
  const newer = { id: 'lead-1', assigned_telecaller_email: 'sarathjohnpanegdan@gmail.com', updated_at: '2026-09-18T12:00:00Z', status: 'confirmed' };
  const older = { ...newer, updated_at: '2026-09-18T11:00:00Z', status: 'new' };
  const rows = new Map([['docgen_leads', JSON.stringify([newer])]]);
  const original = globalThis.localStorage;
  globalThis.localStorage = { getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value) };
  try {
    const { hydrateLeadsFromCloud, leadService } = await load('../src/services/leadService.ts', {
      './metricsService': asModule('export const metricsService = { notifyChange() {} };'),
      './db': asModule(`export const isCloudActive = () => true; export const supabase = { from(table) { return { select() { return { eq() { return Promise.resolve({ data: table === 'leads' ? ${JSON.stringify([older, { id: 'lead-2', status: 'new' }])} : [] }); } }; } }; } };`),
      '../utils/uuid': asModule('export const generateUUID = () => "test-id";'),
      '../utils/staffUtils': asModule(`export const normalizeStaffEmail = ${staff.normalizeStaffEmail.toString()};`)
    });
    const companyId = '11111111-1111-4111-8111-111111111111';
    await hydrateLeadsFromCloud(companyId, () => false);
    assert.equal(rows.get('docgen_leads'), JSON.stringify([newer]));
    await hydrateLeadsFromCloud(companyId);
    const leads = leadService.getLeads();
    assert.equal(leads.length, 2);
    assert.equal(leads.find(row => row.id === 'lead-1').status, 'confirmed');
    assert.equal(leads.find(row => row.id === 'lead-1').assigned_telecaller_email, 'sarathjohnpanengadan@gmail.com');
  } finally {
    if (original === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = original;
  }
});

test('CRM hydration replaces stale active-company lead cache with real cloud state', async () => {
  const companyId = '11111111-1111-4111-8111-111111111111';
  const otherCompanyId = '22222222-2222-4222-8222-222222222222';
  const staleCurrent = { id: 'stale-current', company_id: companyId, customer_name: 'Old', phone: '1', updated_at: '2026-09-18T10:00:00Z' };
  const staleDefault = { id: 'stale-default', company_id: 'default', customer_name: 'Default Old', phone: '2', updated_at: '2026-09-18T10:00:00Z' };
  const otherCompany = { id: 'other-company', company_id: otherCompanyId, customer_name: 'Other', phone: '3', updated_at: '2026-09-18T10:00:00Z' };
  const rows = new Map([['docgen_leads', JSON.stringify([staleCurrent, staleDefault, otherCompany])]]);
  const original = globalThis.localStorage;
  globalThis.localStorage = { getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value) };
  try {
    const { hydrateLeadsFromCloud } = await load('../src/services/leadService.ts', {
      './metricsService': asModule('export const metricsService = { notifyChange() {} };'),
      './db': asModule('export const isCloudActive = () => true; export const supabase = { from(table) { return { select() { return { eq() { return Promise.resolve({ data: [] }); } }; } }; } };'),
      '../utils/uuid': asModule('export const generateUUID = () => "test-id";'),
      '../utils/staffUtils': asModule(`export const normalizeStaffEmail = ${staff.normalizeStaffEmail.toString()};`)
    });
    await hydrateLeadsFromCloud(companyId);
    const leads = JSON.parse(rows.get('docgen_leads'));
    assert.deepEqual(leads.map(row => row.id), ['other-company']);
  } finally {
    if (original === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = original;
  }
});

test('office hydration replaces stale active-company dashboard cache with real cloud state', async () => {
  const companyId = '11111111-1111-4111-8111-111111111111';
  const otherCompanyId = '22222222-2222-4222-8222-222222222222';
  const rows = new Map([
    ['docgen_bookings', JSON.stringify([
      { id: 'stale-booking', company_id: companyId },
      { id: 'other-booking', company_id: otherCompanyId }
    ])],
    ['docgen_follow_ups', JSON.stringify([
      { id: 'stale-follow', company_id: companyId },
      { id: 'shared-follow', company_id: companyId, due_time: '10:00', customer_name: 'Old name', phone: 'old' },
      { id: 'other-follow', company_id: otherCompanyId }
    ])],
    ['docgen_crm_quotations', JSON.stringify([
      { id: 'stale-quote', company_id: companyId },
      { id: 'other-quote', company_id: otherCompanyId }
    ])]
  ]);
  const original = globalThis.localStorage;
  globalThis.localStorage = { getItem: key => rows.get(key) ?? null, setItem: (key, value) => rows.set(key, value) };
  try {
    const { hydrateCrmFromCloud } = await load('../src/services/officeService.ts', {
      './metricsService': asModule('export const metricsService = { notifyChange() {} };'),
      './leadService': asModule('export const leadService = { getActiveCompany() { return null; }, addLeadActivity() {} }; export async function hydrateLeadsFromCloud() {}'),
      './db': asModule(`const data = {
        resources: [{ id: 'resource-1' }],
        bookings: [],
        follow_ups: [{ id: 'shared-follow', company_id: '${companyId}', due_date: '2026-09-18', due_time: '14:30:00', customer_name: 'Updated name', phone: '' }],
        crm_quotations: []
      };
      export const isCloudActive = () => true;
      export const supabase = { from(table) { return { select() { const result = { data: data[table] || [] }; return table === 'resources' ? Promise.resolve(result) : { eq() { return Promise.resolve(result); } }; } }; } };`),
      '../utils/uuid': asModule('export const generateUUID = () => "test-id";'),
      '../utils/staffUtils': asModule(`export const normalizeStaffEmail = ${staff.normalizeStaffEmail.toString()};`),
      '../utils/dateUtils': dateUtilsUrl
    });
    await hydrateCrmFromCloud(companyId);
    assert.deepEqual(JSON.parse(rows.get('docgen_bookings')).map(row => row.id), ['other-booking']);
    const followUps = JSON.parse(rows.get('docgen_follow_ups'));
    assert.deepEqual(followUps.map(row => row.id), ['shared-follow', 'other-follow']);
    assert.equal(followUps[0].due_time, '14:30:00');
    assert.equal(followUps[0].customer_name, 'Updated name');
    assert.equal(followUps[0].phone, '');
    assert.deepEqual(JSON.parse(rows.get('docgen_crm_quotations')).map(row => row.id), ['other-quote']);
  } finally {
    if (original === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = original;
  }
});

test('owner refresh is scoped, avoids overlapping reads and stops after cleanup', async () => {
  const reactUrl = asModule('export let effect; export let state; export function useEffect(fn) { effect = fn; } export function useState(value) { return [value, v => { state = v; }]; }');
  const officeUrl = asModule('export let handler; export function setHandler(fn) { handler = fn; } export function hydrateCrmFromCloud(...args) { return handler(...args); }');
  const react = await import(reactUrl);
  const office = await import(officeUrl);
  const { useCrmRefresh } = await load('../src/hooks/useCrmRefresh.ts', {
    react: reactUrl, '../services/officeService': officeUrl
  });
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const listeners = new Map();
  let tick;
  let intervalCleared = false;
  globalThis.window = {
    setInterval(fn, ms) { assert.equal(ms, 30000); tick = fn; return 7; },
    clearInterval(id) { assert.equal(id, 7); intervalCleared = true; },
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name) { listeners.delete(name); }
  };
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name) { listeners.delete(name); }
  };
  let cleanup;
  try {
    useCrmRefresh('staff', 'company-A', false);
    assert.equal(react.effect(), undefined);
    assert.equal(tick, undefined);
    useCrmRefresh(undefined, 'company-A', true);
    assert.equal(react.effect(), undefined);
    const calls = [];
    let finish;
    office.setHandler((...args) => {
      calls.push(args);
      return new Promise(resolve => { finish = resolve; });
    });
    useCrmRefresh('owner', 'company-A', true);
    cleanup = react.effect();
    const pending = tick();
    await listeners.get('focus')();
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'company-A');
    assert.equal(calls[0][1](), true);
    finish();
    await pending;
    document.visibilityState = 'hidden';
    await tick();
    assert.equal(calls.length, 1);
    document.visibilityState = 'visible';
    const next = listeners.get('visibilitychange')();
    assert.equal(calls.length, 2);
    cleanup();
    assert.equal(calls[1][1](), false);
    assert.equal(listeners.size, 0);
    assert.equal(intervalCleared, true);
    finish();
    await next;
    await tick();
    assert.equal(calls.length, 2);
    let startupCalls = 0;
    office.setHandler(async () => { startupCalls++; throw new Error('Network unavailable'); });
    useCrmRefresh('owner', 'company-A', true);
    cleanup = react.effect();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(startupCalls, 0, 'opening the app does not repeat the startup CRM load');
    await tick();
    assert.match(react.state, /out of date/);
    office.setHandler(async () => {});
    await tick();
    assert.equal(react.state, '');
  } finally {
    cleanup?.();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});
