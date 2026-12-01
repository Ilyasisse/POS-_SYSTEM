import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import { getProductImageRemotePatterns } from "./src/lib/products/product-image-config";

const isVercelBuild = process.env.VERCEL === "1";

const nextConfig: NextConfig = {
  images: {
    // Optimize product images from the public Supabase bucket and optional
    // Cloudflare R2 host and path. Both sources must be publicly readable.
    remotePatterns: getProductImageRemotePatterns(),
    // Keep Next.js's default small-image widths and add 400px for desktop menu cards.
    // These are available download widths, not CSS display sizes. The browser
    // chooses a suitable width using the Image's sizes prop and screen density.
    // Larger widths remain available through Next.js's default deviceSizes.
    imageSizes: [32, 48, 64, 96, 128, 256, 384, 400],
  },
  async redirects() {
    return [
      {
        source: "/admin/dashboard",
        destination: "/admin",
        permanent: false,
      },
    ];
  },
  turbopack: {
    root: process.cwd(),
  },
  typescript: {
    tsconfigPath: isVercelBuild ? "tsconfig.vercel.json" : "tsconfig.json",
  },
};

const uploadSentrySourceMaps =
  process.env.VERCEL_ENV !== "preview" &&
  Boolean(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT);

export default withSentryConfig(nextConfig, {
  silent: true,
  telemetry: false,
  sourcemaps: { disable: !uploadSentrySourceMaps },
  release: { create: uploadSentrySourceMaps, finalize: uploadSentrySourceMaps },
});
