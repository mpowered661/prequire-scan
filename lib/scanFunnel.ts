// Per-day scan funnel counters (migration 007, owner decision A9). Counts only: no URL, email or IP.
// Never throws and never holds a scan up for more than ~800 ms: counting must not cost a visitor a scan.
import { getServiceClient } from '@/lib/supabase/serviceClient';

export type FunnelEvent = 'started' | 'reused' | 'completed' | 'failed';
export type FunnelReason =
  | 'none' | 'blocked_target' | 'fetch_http' | 'fetch_unreachable'
  | 'budget_cap' | 'budget_unavailable' | 'parse' | 'internal' | 'other';

export async function bumpScanFunnel(event: FunnelEvent, reason: FunnelReason = 'none'): Promise<void> {
  try {
    const call = getServiceClient().rpc('bump_scan_funnel', { p_event: event, p_reason: reason });
    await Promise.race([
      Promise.resolve(call).then(() => undefined, () => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, 800)),
    ]);
  } catch {
    // swallow: counting is best-effort
  }
}
