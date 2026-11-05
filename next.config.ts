import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  images: {
    formats: ["image/webp"],
    qualities: [60, 70, 75],
    deviceSizes: [384, 640, 750, 1080, 1280, 1920],
    imageSizes: [64, 96, 192, 256],
    // Keep published-image cache lifetimes bounded if a creator unpublishes.
    minimumCacheTTL: 60,
  },
  async headers() {
    const isolated = [
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
      { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
    ];
    return [
      { source: "/test-orcawasm", headers: isolated },
      { source: "/print-estimate", headers: isolated },
      { source: "/orcawasm-test/:path*", headers: isolated },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  outputFileTracingExcludes: {
    "/*": ["./.local-firmware/**/*"],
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
