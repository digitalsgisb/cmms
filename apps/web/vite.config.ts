import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Windows 7 PCs are stuck on Chrome 109. Newer CSS (oklch colours, color-mix)
// is silently dropped there, so the build adds plain-colour fallbacks for it.
// Lightning CSS encodes a version as major << 16.
const legacyTargets = { chrome: 109 << 16, edge: 109 << 16, safari: 15 << 16, firefox: 115 << 16 };

export default defineConfig({
  plugins: [react()],
  css: {
    transformer: "lightningcss",
    lightningcss: {
      targets: legacyTargets
    }
  },
  build: {
    target: ["chrome109", "edge109", "safari15", "firefox115"],
    cssMinify: "lightningcss"
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3300",
      "/uploads": "http://localhost:3300"
    }
  }
});
