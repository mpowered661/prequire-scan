import { PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL } from '@/lib/legal';

const LINK = 'underline underline-offset-2 hover:text-slate-200';

// Privacy Policy and Terms of Service. Used in the site footer and beside the
// report email form. External pages open in a new tab.
export function LegalLinks({
  label = 'Legal',
  className = '',
}: {
  label?: string;
  className?: string;
}) {
  return (
    <nav aria-label={label} className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 ${className}`}>
      <a href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
        Privacy Policy<span className="sr-only"> (opens in a new tab)</span>
      </a>
      <a href={TERMS_OF_SERVICE_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
        Terms of Service<span className="sr-only"> (opens in a new tab)</span>
      </a>
    </nav>
  );
}
