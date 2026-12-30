import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { docsSitePlugin } from "../packages/docs/scripts/vite-plugin.mjs";

export default defineConfig({
  plugins: [react(), docsSitePlugin()],
  envDir: "..",
  server: {
    host: "0.0.0.0",
    port: 36013,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://172.30.2.108:36023",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 36013,
    strictPort: true,
  },
});
