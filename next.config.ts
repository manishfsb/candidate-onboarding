import type { NextConfig } from "next";

/** A second address of the same site, for applicants. It opens the careers page and never the dashboard. */
const careersAddress = [{ type: "host" as const, value: "niural-careers-demo\\.vercel\\.app" }];

const nextConfig: NextConfig = {
  // PGlite loads its own WebAssembly files, so it must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  // Stops Next.js from adding upgrade instructions to AGENTS.md.
  experimental: { agentUpgrade: false },
  // The hiring dashboard is the homepage. Signed-out visitors get the sign-in page. Applicants use /careers.
  redirects: async () => [
    ...["/", "/admin/:path*", "/login", "/my-interviews"].map((source) => (
      { source, has: careersAddress, destination: "/careers", permanent: false })),
    { source: "/", destination: "/admin", permanent: false },
  ],
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
