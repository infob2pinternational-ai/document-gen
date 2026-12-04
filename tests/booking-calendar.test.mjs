// Booking calendar: the fleet uses the shared database ids, old browser
// data is moved onto them, and a booking is sent to the database with a
// valid resource id and all its form fields.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const asModule = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const transpile = p => ts.transpileModule(readFileSync(new URL(p, import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } }).outputText;

const storage = new Map();
globalThis.localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k), clear: () => storage.clear() };
globalThis.window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} };

const upserts = [];
globalThis.__bkSupabase = {
  from: table => ({
    upsert: row => { upserts.push({ table, row }); return { select: () => ({ single: async () => ({ data: row, error: null }) }) }; }
  })
};

let code = transpile('../src/services/officeService.ts');
const stubs = {
  './metricsService': 'export const metricsService = { notifyChange() {} };',
  './db': 'export const isCloudActive = () => true; export const supabase = globalThis.__bkSupabase;',
  './leadService': 'export const leadService = { getActiveCompany: () => "45b600ac-f996-413f-a467-a36a798b94a1", addLeadActivity: async () => {} }; export const hydrateLeadsFromCloud = async () => {};',
  '../utils/uuid': 'export const generateUUID = () => "11111111-2222-4333-8444-555555555555";'
};
for (const [s, c] of Object.entries(stubs)) code = code.replaceAll(`'${s}'`, JSON.stringify(asModule(c)));
code = code.replaceAll("'../utils/dateUtils'", JSON.stringify(asModule(transpile('../src/utils/dateUtils.ts'))));
code = code.replaceAll("'../utils/staffUtils'", JSON.stringify(asModule(transpile('../src/utils/staffUtils.ts'))));
const { officeService, SEED_RESOURCES } = await import(asModule(code));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

test('the calendar fleet is LED vans/truck, LED wall and lookwalker, with database ids', () => {
  storage.clear();
  const fleet = officeService.getResources();
  assert.deepEqual([...new Set(fleet.map(r => r.category))], ['LED Van Advertising', 'LED Wall', 'Lookwalker']);
  assert.ok(fleet.every(r => UUID.test(r.id)));
  assert.equal(fleet.length, SEED_RESOURCES.length);
});

test('old browser fleet and bookings move onto the shared ids', () => {
  storage.clear();
  storage.set('docgen_resources', JSON.stringify([
    { id: 'res-van-3side', name: '3 Side LED Van', category: 'LED Van Advertising', is_active: true },
    { id: 'res-marketing-1', name: 'Marketing', category: 'Marketing', is_active: true }
  ]));
  storage.set('docgen_bookings', JSON.stringify([{ id: 'b1', resource_id: 'res-van-3side', resource_name: 'x', start_date: '2026-12-01', end_date: '2026-12-01' }]));
  const keys = [...storage.keys()];
  const fleet = officeService.getResources();
  assert.ok(!fleet.some(r => r.category === 'Marketing'));
  const bookingsKey = keys.find(k => k.includes('booking'));
  const saved = JSON.parse(storage.get(bookingsKey));
  assert.equal(saved[0].resource_id, 'b2b0f1ee-0000-4000-8000-000000000001');
});

test('a new booking is saved to the database with a valid resource id and its details', async () => {
  storage.clear();
  upserts.length = 0;
  const van = officeService.getResources()[0];
  const res = await officeService.saveBooking({
    customer_name: 'test', company_name: 'test co', customer_phone: '9876543210', resource_id: van.id,
    start_date: '2026-12-04', end_date: '2026-12-05', location: 'Kerala', driver_or_operator: 'Ravi',
    service_required: 'LED Van Advertising', vehicle_service_type: '3 Side LED Van', status: 'CONFIRMED', notes: 'route'
  }, 'staff@b2p.com');
  assert.equal(res.success, true, res.error);
  const row = upserts.find(u => u.table === 'bookings').row;
  assert.ok(UUID.test(row.resource_id));
  assert.equal(row.company_id, '45b600ac-f996-413f-a467-a36a798b94a1');
  assert.equal(row.booking_number, 'BKG-1001');
  assert.equal(row.location, 'Kerala');
  assert.equal(row.driver_or_operator, 'Ravi');
  assert.equal(row.company_name, 'test co');
  assert.equal(row.number_of_days, 2);
  const clash = await officeService.saveBooking({ customer_name: 'x', resource_id: van.id, start_date: '2026-12-05', end_date: '2026-12-05', status: 'CONFIRMED' }, 'staff@b2p.com');
  assert.equal(clash.success, false, 'the same van cannot be booked twice on a day');
});
