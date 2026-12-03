import { defineConfig } from "@playwright/test";

// HTML-in-Canvas は Chrome 157 以降が必要なので、同梱の Chromium ではなく install 済みの Chrome を使う。
export default defineConfig({
  testDir: "e2e",
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}{ext}",
  fullyParallel: true,
  reporter: "list",
  use: {
    channel: "chrome",
    baseURL: "http://127.0.0.1:5183",
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    // 配置が変わったときの動きをなくし、screenshot を安定させる
    contextOptions: { reducedMotion: "reduce" },
  },
  expect: { toHaveScreenshot: { animations: "disabled", maxDiffPixelRatio: 0.001 } },
  webServer: { command: "pnpm dev", url: "http://127.0.0.1:5183", reuseExistingServer: true },
});
