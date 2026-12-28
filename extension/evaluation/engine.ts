import { createHash } from "node:crypto";
import { buildSync } from "esbuild";

// Only the translator and its runtime dependencies affect L2 reuse. Do not
// invalidate a review for a new manifest version, icon or popup stylesheet.
export function engineDigest() {
  const { outputFiles } = buildSync({
    entryPoints: ["extension/src/translation.ts"],
    bundle: true,
    format: "esm",
    target: "chrome116",
    platform: "browser",
    conditions: ["worker"],
    minify: true,
    legalComments: "none",
    write: false,
  });
  return createHash("sha256").update(outputFiles[0].contents).digest("hex");
}
