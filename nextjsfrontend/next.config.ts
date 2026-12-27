import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const appDir = dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  ...(process.env.STOREPILOT_STANDALONE === "1"
    ? { output: "standalone" as const, outputFileTracingRoot: appDir }
    : {}),
  turbopack: {
    root: join(appDir, ".."),
  },
};

export default nextConfig;
