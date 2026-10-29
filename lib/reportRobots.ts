import type { Metadata } from 'next';

// Robots metadata for prospect-specific report pages (/report, /readiness): do not
// index, follow or cache. The same rule is sent as an X-Robots-Tag header in
// next.config.ts. Neither is access control.
export const REPORT_ROBOTS: Metadata['robots'] = { index: false, follow: false, noarchive: true };
