import type { NextConfig } from "next";

// Prospect-specific report pages are reached only through a direct link. They
// tell search engines not to index, follow or cache them. This is not access
// control: anyone holding the link can still open the page. Marketing pages
// (/, /overview, /scan) are deliberately not matched.
export const PROSPECT_REPORT_ROUTES = ["/report/:path*", "/readiness/:path*"];
export const NOINDEX_HEADER = { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" };

const nextConfig: NextConfig = {
  async headers() {
    return PROSPECT_REPORT_ROUTES.map((source) => ({ source, headers: [NOINDEX_HEADER] }));
  },
};

export default nextConfig;
