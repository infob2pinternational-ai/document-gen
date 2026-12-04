// Document numbering: the next free number for a document type, and a
// save-time check so a stale number (old draft, another user saved first)
// is replaced instead of failing on the database's unique-number rule.
import type { CompanyProfile, DocumentType } from '../types';

export interface NumberingRule { prefix: string; start: number; }

export function numberingRule(profile: CompanyProfile, type: DocumentType): NumberingRule {
  const n = (v: unknown) => Number(v) || 0;
  switch (type) {
    case 'invoice':
      return { prefix: profile.invoice_prefix || 'INV/', start: n(profile.invoice_start_number) || 1001 };
    case 'proforma_invoice':
      return { prefix: profile.proforma_prefix || 'PI/', start: n(profile.proforma_start_number) || 1001 };
    case 'quotation':
      return { prefix: profile.quotation_prefix || 'QTN/', start: n(profile.quotation_start_number) || 1001 };
    case 'work_order':
      return { prefix: profile.work_order_prefix || 'WO/', start: n(profile.work_order_start_number) || 1001 };
    case 'non_tax_invoice':
      return {
        prefix: profile.non_tax_prefix || profile.invoice_prefix || 'INV/',
        start: n(profile.non_tax_start_number) || n(profile.invoice_start_number) || 1001
      };
    default:
      return { prefix: 'DOC/', start: 1001 };
  }
}

/** The number after the prefix, matched without regard to letter case ("QT-2026-5" counts for "Qt-2026-"). */
export function numberAfterPrefix(documentNumber: string | undefined | null, prefix: string): number | null {
  if (!documentNumber || !prefix) return null;
  if (!documentNumber.toLowerCase().startsWith(prefix.toLowerCase())) return null;
  const rest = documentNumber.substring(prefix.length).trim();
  if (!/^\d+$/.test(rest)) return null;
  return parseInt(rest, 10);
}

const norm = (s: string) => s.trim().toLowerCase();

/** True when another document of this company already uses the number (case and spaces ignored). */
export function isNumberTaken(documentNumber: string, docs: { id?: string; document_number?: string }[], ownId?: string): boolean {
  const target = norm(documentNumber);
  return docs.some(d => d.id !== ownId && !!d.document_number && norm(d.document_number) === target);
}

/** Next free number: one past the highest used with this prefix, never below the start number. */
export function nextDocumentNumber(docs: { id?: string; document_number?: string }[], rule: NumberingRule): { number: string; sequence: number } {
  let max = 0;
  for (const d of docs) {
    const n = numberAfterPrefix(d.document_number, rule.prefix);
    if (n !== null && n > max) max = n;
  }
  let seq = Math.max(rule.start, max + 1);
  while (isNumberTaken(`${rule.prefix}${seq}`, docs)) seq++;
  return { number: `${rule.prefix}${seq}`, sequence: seq };
}

/**
 * The number to save a NEW document with. Keeps what is on screen unless
 * another document already has it; then the next free number is used.
 * The sequence always follows the number actually saved.
 */
export function numberForNewDocument(
  current: string,
  docs: { id?: string; document_number?: string }[],
  rule: NumberingRule,
  ownId?: string
): { number: string; sequence: number; changed: boolean } {
  const trimmed = (current || '').trim();
  if (trimmed && !isNumberTaken(trimmed, docs, ownId)) {
    const n = numberAfterPrefix(trimmed, rule.prefix);
    return { number: trimmed, sequence: n ?? nextDocumentNumber(docs, rule).sequence, changed: false };
  }
  const next = nextDocumentNumber(docs.filter(d => d.id !== ownId), rule);
  return { ...next, changed: true };
}
