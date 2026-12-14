import type { ComponentProps } from 'react';
import { ExistingDocumentEditor } from '../../components/ExistingDocumentEditor';

export function DocumentEdit(props: ComponentProps<typeof ExistingDocumentEditor>) {
  return (
    <div className="owner-shell">
      <div className="owner-screen" style={{ paddingBottom: '1rem' }}>
        <ExistingDocumentEditor {...props} />
      </div>
    </div>
  );
}
