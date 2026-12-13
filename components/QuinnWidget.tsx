'use client';

import { useEffect } from 'react';
import type { QuinnScanContext } from '@/lib/quinnScanContext';
import { releaseQuinnWidget, syncQuinnWidget } from '@/lib/quinnWidget';

// Renders nothing. While mounted with a context, the Quinn bubble can answer
// questions about this scan. Context is replaced when the result changes and
// removed when the result is cleared or the visitor leaves the page.
export function QuinnWidget({ context }: { context: QuinnScanContext | null }) {
  const key = context ? JSON.stringify(context) : '';

  useEffect(() => {
    if (!key) {
      releaseQuinnWidget();
      return () => releaseQuinnWidget();
    }
    syncQuinnWidget(JSON.parse(key) as QuinnScanContext);
    return () => releaseQuinnWidget();
  }, [key]);

  return null;
}
