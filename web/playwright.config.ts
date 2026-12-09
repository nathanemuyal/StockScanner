import { defineConfig } from "@playwright/test";

// Uses the already-installed Chrome (no browser download). Needs the Firebase emulators
// (auth 9099, firestore 8080) running: `npm run test:e2e` starts them via emulators:exec.
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5173",
    channel: process.env.E2E_CHANNEL ?? "chrome",
    launchOptions: {
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    },
    acceptDownloads: true,
    locale: "he-IL",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npx vite --port 5173 --strictPort",
    url: "http://localhost:5173",
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      VITE_USE_EMULATOR: "1",
      VITE_FIREBASE_PROJECT_ID: "demo-stockscanner",
      VITE_FIREBASE_AUTH_DOMAIN: "localhost",
      VITE_FIREBASE_API_KEY: "demo-key",
      VITE_FIREBASE_APP_ID: "demo",
    },
  },
});
