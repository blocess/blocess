import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { blocess } from "./vite-plugin.js";

// 画面は Vite が配信し、/api/* は同じ process 内の Worker (workerd) が処理する。
export default defineConfig({
  plugins: [react(), cloudflare(), blocess()],
  server: { port: 5184, strictPort: true, host: "127.0.0.1" },
});
