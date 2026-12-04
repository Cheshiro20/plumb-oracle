import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Every figure on screen is read from a blockchain by the browser, so the pages render there
    // (see components/Shell.tsx). Automatic instant-navigation checks assume server-rendered
    // segments and have nothing to check here.
    instantInsights: { validationLevel: "manual-warning" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
