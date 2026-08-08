import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // better-sqlite3 is a native module — keep it external to the server bundle.
  serverExternalPackages: ["better-sqlite3"],
  // CLAUDE.md is this project's product specification. `next dev` otherwise
  // appends its own agent-rules block to it on every start.
  agentRules: false,
};

export default nextConfig;
