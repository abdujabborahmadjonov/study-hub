import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Native / worker-based packages must be loaded by Node, not bundled.
  serverExternalPackages: ["better-sqlite3", "pdf-parse", "mammoth", "jszip"],
  turbopack: {
    // Pin the workspace root to this folder (a stray lockfile higher up is ignored).
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
