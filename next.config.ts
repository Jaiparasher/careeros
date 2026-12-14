import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
    optimizePackageImports: ["lucide-react"],
    serverActions: {
      // Allow template .tex source plus up to 5MB total image assets (base64 encoded)
      bodySizeLimit: "8mb",
    },
  },
};

export default nextConfig;
