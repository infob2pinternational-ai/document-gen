import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const { outputText } = ts.transpileModule(
  readFileSync(new URL('../src/utils/crmHolidayTheme.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
);
const { isCrmHolidaySeason, startCrmHolidayTheme } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
);

test('Christmas colors follow the exact IST date boundaries', () => {
  for (const [date, expected] of [
    ['2026-12-19T23:59:59+05:30', false],
    ['2026-12-20T00:00:00+05:30', true],
    ['2026-12-25T23:59:59+05:30', true],
    ['2026-12-26T00:00:00+05:30', false],
    ['2026-12-28T10:48:00+05:30', false],
    ['2027-01-01T23:59:59+05:30', false],
  ]) {
    assert.equal(isCrmHolidaySeason(Date.parse(date)), expected, date);
  }
});

test('an open CRM expires its seasonal colors without touching the selected theme', (t) => {
  let now = Date.parse('2026-12-25T23:59:58+05:30');
  let wake;
  t.mock.method(Date, 'now', () => now);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { setTimeout: (fn, delay) => { assert.equal(delay, 2000); wake = fn; } },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else delete globalThis.window;
  });
  const attrs = new Map([['data-theme', 'dark-amoled']]);
  const root = { toggleAttribute: (key, value) => value ? attrs.set(key, '') : attrs.delete(key) };
  startCrmHolidayTheme(root);
  assert.ok(attrs.has('data-crm-holiday'));
  now += 2000;
  wake();
  assert.deepEqual([...attrs], [['data-theme', 'dark-amoled']]);
});

test('a new page after Christmas clears any stale holiday attribute and schedules nothing', (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-28T10:48:00+05:30'));
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { setTimeout: () => assert.fail('no seasonal timer expected') },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else delete globalThis.window;
  });
  const attrs = new Map([['data-crm-holiday', ''], ['data-theme', 'dark-amoled']]);
  const root = { toggleAttribute: (key, value) => value ? attrs.set(key, '') : attrs.delete(key) };
  startCrmHolidayTheme(root);
  assert.deepEqual([...attrs], [['data-theme', 'dark-amoled']]);
});
