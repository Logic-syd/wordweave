// Fetch and inspect English excerpts independently of scheduling and translation.
// stdout is a single JSON document. Diagnostics go to stderr.
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { digest, sections } from "./daily-queue";
import {
  evidence,
  licenseSource,
  type translationPreflight,
} from "./weekly-preflight";
import { collectPool, weeklyInventory } from "./weekly-reading";

export async function previewSources(
  feed: string,
  pairs = 5,
  discover?: Parameters<typeof collectPool>[2],
) {
  z.number().int().min(1).max(20).parse(pairs);
  const inventory = weeklyInventory(feed, new Date());
  if (!inventory.start) throw new Error("Missing source history.");
  const historyCount = inventory.urls.size;
  const proofs = new Map<
    string,
    z.infer<typeof evidence> & ReturnType<typeof translationPreflight>
  >();
  const pool = await collectPool(
    inventory,
    pairs,
    discover,
    undefined,
    (source, raw, stats) => {
      proofs.set(source.sha256, { ...evidence.parse(raw), ...stats });
    },
  );
  const candidates = sections.flatMap((section) =>
    pool[section].map((source) => {
      const { url } = source.attribution;
      return {
        section,
        ...source,
        licenseSource: licenseSource(url),
        ...proofs.get(source.sha256)!,
      };
    }),
  );
  return {
    retrievedAt: new Date().toISOString(),
    historyCount,
    pairsRequested: pairs,
    complete: sections.every((s) => pool[s].length === pairs),
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    changes:
      "Weavie extracted English text for language learning, omitted media and other material, and reformatted or shortened excerpts.",
    candidates,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [, , feed, count] = process.argv;
  if (!feed || process.argv.length > 4)
    throw new Error("Usage: weekly:preview <daily-content directory> [pairs]");
  previewSources(feed, count === undefined ? 5 : Number(count))
    .then((report) => {
      const payload = JSON.stringify(report, null, 2) + "\n";
      process.stdout.write(payload);
      console.error("[weekly] preview SHA-256", digest(payload));
      if (!report.complete) process.exitCode = 2;
    })
    .catch(() => {
      console.error(
        "Cannot preview sources. Check feed history, pair count and publisher access.",
      );
      process.exitCode = 1;
    });
}
