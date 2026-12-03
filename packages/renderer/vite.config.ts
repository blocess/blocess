import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 開発用の画面 (dev/) を配信する。visual regression testing もこの画面を使う。
export default defineConfig({
  root: "dev",
  plugins: [react()],
  server: { port: 5183, strictPort: true, host: "127.0.0.1" },
});
