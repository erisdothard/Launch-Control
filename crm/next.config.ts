import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native binary (the signature name image); bundling it breaks the server build.
  serverExternalPackages: ["@resvg/resvg-js"],
  // Serve images as the files themselves; Vercel's image service answers 402 once the allowance is used up.
  images: { unoptimized: true },
  // sites.golaunchcontrol.com/<slug> is the short address of a hand-built site (app/s/[slug]).
  async rewrites() {
    return {
      beforeFiles: [{ source: "/:slug([a-z0-9]+(?:-[a-z0-9]+)*)", has: [{ type: "host", value: "sites.golaunchcontrol.com" }], destination: "/s/:slug" }],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
