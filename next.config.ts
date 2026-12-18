import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pin the root: parent folders contain unrelated files.
  turbopack: { root: import.meta.dirname },
  // The agent reads its rules from this file at run time, so the deployment must include it.
  outputFileTracingIncludes: { "/api/agent": ["./skills/benefit-agent/SKILL.md"] },
};

export default nextConfig;
