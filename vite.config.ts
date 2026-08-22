import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

// Frontend lives in web/, builds into server/public for production serving.
// Backend port is read from PORT (same variable the server itself uses) so the launcher
// scripts can pick a different one when the default is taken and have the proxy follow.
const backendPort = process.env.PORT || "3001";

export default defineConfig({
  root: resolve(__dirname, "web"),
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": `http://localhost:${backendPort}`,
      "/ws": { target: `ws://localhost:${backendPort}`, ws: true },
    },
  },
  build: {
    outDir: resolve(__dirname, "server/public"),
    emptyOutDir: true,
  },
});
