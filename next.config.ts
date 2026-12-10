import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [
      {
        // /campaigns was the organisation landing page. The nav called it
        // "For Organizations" while the URL read like a public directory,
        // which is the link a prospect gets sent. Permanent, because it is
        // indexed and may be in someone's email already.
        source: '/campaigns',
        destination: '/for-organizations',
        permanent: true,
      },
      // The all-actions page is gone (Jared, 2026-12-08: it added nothing the
      // campaign pages do not show). Both of its addresses go to the
      // dashboard, and neither to the other, so a browser holding an earlier
      // redirect between them cannot loop. Not permanent, in case it returns.
      { source: '/dashboard/actions', destination: '/dashboard', permanent: false },
      { source: '/dashboard/steps', destination: '/dashboard', permanent: false },
      // Renamed campaign slugs redirect in src/middleware.ts, only once the
      // new slug exists in the database.
    ];
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'bioguide.congress.gov' },
      { protocol: 'https', hostname: 'theunitedstates.io' },
      { protocol: 'https', hostname: 'raw.githubusercontent.com' },
      { protocol: 'https', hostname: '*.googleapis.com' },
      { protocol: 'https', hostname: '*.openstates.org' },
    ],
  },
};

export default nextConfig;
