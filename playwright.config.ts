import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "apps/motion-logger/tests",
  timeout: 30000,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:18766",
    channel: "msedge",
    headless: true,
    viewport: { width: 1280, height: 720 },
    launchOptions: { args: ["--disable-gpu-sandbox"] },
  },
  webServer: {
    command: "npm run start",
    env: { THERABBY_PORT: "18766", NO_PROXY: "127.0.0.1,localhost" },
    url: "http://127.0.0.1:18766/api/state",
    reuseExistingServer: true,
    timeout: 20000,
  },
});
