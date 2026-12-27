import { defineConfig } from "vitest/config";
import base from "./vitest.config.mjs";

export default defineConfig({
  test: {
    ...base.test,
    allowOnly: false,
    exclude: [
      // These import the extension and already run in test:extension:unit.
      "tests/english-{citation-format,draft-recovery,legacy,translation}.test.ts",
      "**/*.integration.test.ts", // PostgreSQL suites have a separate setup.
      "tests/{daily,daily-*,astra-*,extension,extension-*,check-branches}.test.ts",
    ],
  },
});
