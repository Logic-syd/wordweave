import { defineConfig } from "vitest/config";
import base from "./vitest.config.mjs";

// The extension runs locally. The legacy server API's .integration.test.ts
// creates PostgreSQL databases and belongs to the separate server suite.
export default defineConfig({
  test: {
    ...base.test,
    include: [
      "tests/extension.test.ts",
      "tests/extension-*.test.ts",
      "tests/english-*.test.ts",
      "tests/markdown.test.ts",
      "tests/learning-links.test.ts",
    ],
    exclude: ["**/*.integration.test.ts"],
  },
});
