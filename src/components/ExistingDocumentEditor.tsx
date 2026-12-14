import { useEffect, useState } from 'react';
import type { CompanyProfile, Customer, Document } from '../types';
import { getDraftKey, restoreDraft } from '../utils/drafts';
import { dbService } from '../services/db';
import { DocumentEditor } from './DocumentEditor';
import { ComparisonEditor } from './comparison/ComparisonEditor';
import { ComparisonService } from './comparison/ComparisonService';
import type { ComparisonConfig } from './comparison/ComparisonTypes';

interface Props {
  documentId: string;
  activeProfile: CompanyProfile;
  customers: Customer[];
  documents: Document[];
  canEdit: (doc: Document) => boolean;
  onClose: () => void;
  onRefreshDocs: () => void;
}

async function loadForEdit(id: string) {
  const result = await dbService.getDocumentById(id);
  if (!result) throw new Error('Document no longer available.');
  const { document, items } = result;
  let comparison: ComparisonConfig | null = null;
  if (document.document_type === 'comparison_invoice' || document.document_type === 'comparison_quotation') {
    comparison = await ComparisonService.getComparisonData(id);
    if (!comparison?.options?.length) throw new Error('Missing comparison options.');
  } else if (!items.length) {
    throw new Error('Missing line items.');
  }
  return { document: { ...document, items }, comparison };
}

// Fetch the current snapshot before mounting either editor, including on draft recovery.
// A partial load must never become an editable blank document or overwrite a saved draft.
export function ExistingDocumentEditor({ documentId, activeProfile, customers, documents, canEdit, onClose, onRefreshDocs }: Props) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadForEdit>>>();
  const [failed, setFailed] = useState(false);
  const [resume, setResume] = useState<boolean | null>(() =>
    restoreDraft(getDraftKey(documentId)) ? null : false);
  useEffect(() => {
    let cancelled = false;
    loadForEdit(documentId).then(
      result => { if (!cancelled) setData(result); },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [documentId]);

  if (failed || (data && !canEdit(data.document))) {
    return <div role="alert">
      <p>Unable to open the full document for editing. Refresh the list and try again.</p>
      <button className="btn-secondary" onClick={onClose}>Back to documents</button>
    </div>;
  }
  if (!data || data.document.id !== documentId) return <p role="status">Loading document…</p>;
  const { document, comparison } = data;
  const type = document.document_type;
  if (resume === null) {
    return <div>
      <p>There’s an unsaved draft for {document.document_number} on this device.</p>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
        <button className="btn-primary" onClick={() => setResume(false)}>Open saved version</button>
        <button className="btn-secondary" onClick={() => setResume(true)}>Resume draft</button>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
      </div>
    </div>;
  }
  return <>
    {document.status === 'approved' && (
      <p role="status">Saving changes returns this document to Pending approval. Its public link will be unavailable until reapproved.</p>
    )}
    {type === 'comparison_invoice' || type === 'comparison_quotation' ? (
      <ComparisonEditor activeProfile={activeProfile} customers={customers} documents={documents}
        documentToEdit={document} resumeDraft={resume} comparisonToEdit={comparison} documentType={type}
        onClose={onClose} onSaveSuccess={() => { onRefreshDocs(); onClose(); }} />
    ) : (
      <DocumentEditor activeProfile={activeProfile} documentToEdit={document} resumeDraft={resume}
        onClose={onClose} onRefreshDocs={onRefreshDocs} />
    )}
  </>;
}
