import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// Test only the local production build. Never run npm's database prestart hook
// or attach to a server from a different worktree.
const url = "http://127.0.0.1:4179";
export default defineConfig(base, {
  forbidOnly: true,
  metadata: { offline: true },
  outputDir: "test-results/web",
  use: { baseURL: url, serviceWorkers: "block" },
  webServer: {
    command: "next start --hostname 127.0.0.1 --port 4179",
    url,
    reuseExistingServer: false,
    env: { DATABASE_URL: "", SERVER_AI_ENABLED: "false" },
  },
});
