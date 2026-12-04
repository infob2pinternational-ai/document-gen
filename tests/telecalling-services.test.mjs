// Services needed on Daily Calling entries: only the B2P service keys are accepted,
// and a saved entry carries them. Loads the real service and the real B2P list.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const url = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const transpile = relative => ts.transpileModule(readFileSync(new URL(relative, import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } }).outputText;

// The B2P list lives in fieldVisitService.ts. Its only relative import (uuid) is stubbed so it can load as a data URL.
const fieldVisitCode = transpile('../src/services/fieldVisitService.ts')
  .replaceAll("'../utils/uuid'", JSON.stringify(url('export const generateUUID = () => "id";')));
const fieldVisitUrl = url(fieldVisitCode);

let telecallingCode = transpile('../src/services/telecallingService.ts');
const inserted = [];
globalThis.__tcSupabase = {
  from: () => ({
    insert: payload => { inserted.push(payload); return { select: () => ({ single: async () => ({ data: { id: 'e1', ...payload }, error: null }) }) }; },
    upsert: async () => ({ error: null })
  })
};
const stubs = {
  './supabaseClient': 'export const supabase = globalThis.__tcSupabase; export const isSupabaseConfigured = () => true;',
  './sheetsSyncQueue': 'export const getSyncSettings = async () => ({}); export const computeBackoffMs = () => 0; export const enqueueSync = async () => {};',
  '../types': 'export const isUnresolvedStatus = () => false;',
  '../utils/dateUtils': 'export const getKolkataToday = () => "2026-11-28"; export const getCalendarDays = () => [];',
};
for (const [specifier, code] of Object.entries(stubs)) telecallingCode = telecallingCode.replaceAll(`'${specifier}'`, JSON.stringify(url(code)));
telecallingCode = telecallingCode.replaceAll("'./fieldVisitService'", JSON.stringify(fieldVisitUrl));
const telecalling = await import(url(telecallingCode));
const { cleanRequirements, telecallingService } = telecalling;
const fieldVisit = await import(fieldVisitUrl);
const KNOWN = fieldVisit.REQUIREMENT_OPTIONS.map(option => option.value);

test('only the B2P service keys are accepted, de-duplicated and in the order given', () => {
  assert.deepEqual(cleanRequirements(['digital_marketing', 'bogus', 'digital_marketing', 'other']), ['digital_marketing', 'other']);
  assert.deepEqual(cleanRequirements(['website', 'crm']), [], 'old placeholder keys are not offered for new entries');
  assert.deepEqual(cleanRequirements(null), []);
  assert.deepEqual(cleanRequirements(undefined), []);
  assert.deepEqual(cleanRequirements('digital_marketing'), [], 'a plain string is not a list');
});

test('the form offers the 18 B2P services', () => {
  assert.equal(KNOWN.length, 18);
  assert.ok(KNOWN.includes('mobile_led_van_advertising') && KNOWN.includes('pr_media_strategy') && KNOWN.includes('other'));
});

test('Daily Entry offers only the B2P services asked for, LED van services first', () => {
  assert.deepEqual(fieldVisit.DAILY_ENTRY_SERVICES.map(option => option.label), [
    'LED Van - Single Side', 'LED Van - 2 Side', 'LED Van - 3 Side', 'LED Truck - 3 Side',
    'LED Wall Rental', 'Lookwalker', 'LED Van Production', 'LED Wall Production', 'Custom'
  ]);
  assert.deepEqual(cleanRequirements(['led_van_two_side', 'led_wall_production', 'other']), ['led_van_two_side', 'led_wall_production', 'other']);
  assert.deepEqual(cleanRequirements(['digital_marketing']), ['digital_marketing'], 'an older entry keeps the service it was saved with');
  assert.equal(fieldVisit.requirementLabel('led_truck_three_side'), 'LED Truck - 3 Side');
  assert.equal(fieldVisit.requirementLabel('digital_marketing'), 'Digital Marketing', 'older services still show their name');
});

test('a new entry is saved with its services and the other-text', async () => {
  const result = await telecallingService.createEntry({
    company_id: 'c1', entry_date: '2026-11-28', company_name: `Shop ${Math.random()}`, phone: '9876543210',
    call_status: 'Interested / Details Shared', feedback: 'Wants a demo',
    requirements: ['digital_marketing', 'bogus', 'other'], requirement_other: '  Radio jingles  ',
    created_by: 'u1', created_by_email: 'caller@example.test', created_by_name: 'caller'
  });
  assert.equal(result.success, true, result.error);
  assert.deepEqual(inserted[0].requirements, ['digital_marketing', 'other']);
  assert.equal(inserted[0].requirement_other, 'Radio jingles');
});

test('Daily Entry and Daily Report receive the services saved on each entry', async () => {
  const rows = [
    { id: 'e1', company_id: 'c1', entry_date: '2026-12-02', company_name: 'A', phone: '1', call_status: 'Not Called Yet',
      requirements: ['led_wall_display_rental', 'other'], requirement_other: 'Stage setup', queue: [] },
    { id: 'e2', company_id: 'c1', entry_date: '2026-12-02', company_name: 'B', phone: '2', call_status: 'Connected', requirements: null, requirement_other: null, queue: null },
  ];
  const original = globalThis.__tcSupabase.from;
  globalThis.__tcSupabase.from = () => {
    const query = { select: () => query, eq: () => query, or: () => query, order: () => query,
      then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject) };
    return query;
  };
  try {
    const entries = await telecallingService.getEntriesForDate('c1', '2026-12-02');
    assert.deepEqual(entries.map(e => [e.requirements, e.requirement_other]), [[['led_wall_display_rental', 'other'], 'Stage setup'], [[], null]]);
  } finally {
    globalThis.__tcSupabase.from = original;
  }
});
