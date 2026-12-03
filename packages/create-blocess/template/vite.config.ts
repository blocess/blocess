import { blocess } from "@blocess/app/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 画面は Vite が配信し、/api/* は同じ process 内の Worker (workerd) が処理する。
export default defineConfig({
  plugins: [react(), cloudflare(), blocess()],
});
