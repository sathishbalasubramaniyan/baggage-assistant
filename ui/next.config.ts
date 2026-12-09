import type { NextConfig } from "next";

// Static export, served by the Fastify backend at /dashboard (same origin as the
// /ws/dashboard WebSocket, so no CORS and a single ngrok tunnel).
const nextConfig: NextConfig = {
  output: "export",
  basePath: "/dashboard",
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
