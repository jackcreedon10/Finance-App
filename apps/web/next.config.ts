import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@finance/core", "@finance/copy"],
};

export default nextConfig;
