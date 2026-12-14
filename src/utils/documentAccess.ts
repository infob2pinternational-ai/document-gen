import type { Document } from '../types';

// The CRM's office staff create documents. Field sales use a separate visits-only role.
export function canEditDocument(
  doc: Pick<Document, 'company_id' | 'user_id'>,
  companyId: string | undefined,
  userId: string | undefined,
  verifiedRole: string | undefined,
): boolean {
  if (!companyId || doc.company_id !== companyId || !userId) return false;
  return verifiedRole === 'owner' || verifiedRole === 'admin'
    || (verifiedRole === 'staff' && doc.user_id === userId);
}
