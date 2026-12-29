import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite loads its own WebAssembly files, so it must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  // Stops Next.js from adding upgrade instructions to AGENTS.md.
  experimental: { agentUpgrade: false },
  // The hiring dashboard is the homepage. Signed-out visitors get the sign-in page. Applicants use /careers.
  redirects: async () => [{ source: "/", destination: "/admin", permanent: false }],
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
