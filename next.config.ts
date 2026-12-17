import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pin the root: parent folders contain unrelated files.
  turbopack: { root: import.meta.dirname },
};

export default nextConfig;
