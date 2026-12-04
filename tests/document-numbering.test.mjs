// Quotation / invoice numbers: next free number per company, and a stale
// number (old draft, another user saved first) is replaced at save time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const asModule = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const source = ts.transpileModule(readFileSync(new URL('../src/utils/documentNumbering.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const num = await import(asModule(source));

const international = { quotation_prefix: 'Qt-2026-', quotation_start_number: 194 };
const interMedia = { quotation_prefix: 'QT-2026-', quotation_start_number: 147 };

test('next quotation number follows the highest saved one, case of the prefix ignored', () => {
  const docs = [
    { id: '1', document_number: 'Qt-2026-275' }, { id: '2', document_number: 'Qt-2026-276' },
    { id: '3', document_number: 'QT-2026-280' },           // typed in capitals still counts
    { id: '4', document_number: 'QTN/1005' }, { id: '5', document_number: 'Qt-2026-abc' }
  ];
  assert.deepEqual(num.nextDocumentNumber(docs, num.numberingRule(international, 'quotation')), { number: 'Qt-2026-281', sequence: 281 });
  assert.deepEqual(num.nextDocumentNumber([{ document_number: 'QT-2026-194' }], num.numberingRule(interMedia, 'quotation')), { number: 'QT-2026-195', sequence: 195 });
  assert.deepEqual(num.nextDocumentNumber([], num.numberingRule(interMedia, 'quotation')), { number: 'QT-2026-147', sequence: 147 }, 'starts at the start number');
});

test('a new document keeps its number unless someone already used it', () => {
  const rule = num.numberingRule(international, 'quotation');
  const docs = [{ id: 'a', document_number: 'Qt-2026-276' }];
  assert.deepEqual(num.numberForNewDocument('Qt-2026-277', docs, rule, 'new'), { number: 'Qt-2026-277', sequence: 277, changed: false });
  assert.deepEqual(num.numberForNewDocument('qt-2026-276 ', docs, rule, 'new'), { number: 'Qt-2026-277', sequence: 277, changed: true }, 'stale draft number is replaced');
  assert.deepEqual(num.numberForNewDocument('', docs, rule, 'new'), { number: 'Qt-2026-277', sequence: 277, changed: true });
  assert.deepEqual(num.numberForNewDocument('Qt-2026-300', docs, rule, 'new').sequence, 300, 'sequence follows a typed number');
});

test('number checks ignore case and spaces and the document itself', () => {
  const docs = [{ id: 'a', document_number: 'QT-2026-170' }];
  assert.equal(num.isNumberTaken('qt-2026-170', docs), true);
  assert.equal(num.isNumberTaken('QT-2026-170', docs, 'a'), false);
  assert.equal(num.numberAfterPrefix('QT-2026-170', 'Qt-2026-'), 170);
  assert.equal(num.numberAfterPrefix('INV/9', 'Qt-2026-'), null);
});
