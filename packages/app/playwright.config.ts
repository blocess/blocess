import { defineConfig } from "@playwright/test";

// HTML-in-Canvas は Chrome 157 以降が必要なので、install 済みの Chrome を使う。
// 手元の D1 (.wrangler/) に書き込むので、test は順番に動かす。
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  reporter: "list",
  use: {
    channel: "chrome",
    baseURL: "http://127.0.0.1:5184",
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    contextOptions: { reducedMotion: "reduce" },
  },
  webServer: { command: "pnpm dev", url: "http://127.0.0.1:5184", reuseExistingServer: true },
});
