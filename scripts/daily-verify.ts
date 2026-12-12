import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import {
  dailyIndexSchema,
  publicationDate,
} from "../src/lib/daily-publication";
import { validatePublicEdition } from "../src/lib/daily-publication-v2";

class PublicationReadError extends Error {}

/** Re-read the public branch after push. A valid but stale one-article
 * edition is not confirmation that the second article reached readers. */
export async function verifyDailyPublication({
  date,
  expectedSha256,
  token = "",
  fetcher = fetch,
  retryDelayMs = 2000,
}: {
  date: string;
  expectedSha256: string;
  token?: string;
  fetcher?: typeof fetch;
  retryDelayMs?: number;
}) {
  publicationDate.parse(date);
  const { downloadDailyPublication } =
    await import("./check-daily-publication.mjs");
  let failure = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(retryDelayMs * attempt);
    // Retry only the read while the branch update propagates. Never
    // re-dispatch generation, push again, or retry a matching invalid artifact.
    const result = await downloadDailyPublication({
      date,
      token,
      fetcher,
    }).catch(() => null);
    if (!result?.edition || result.sha256 !== expectedSha256) {
      failure = !result
        ? "The public download or its manifest integrity check failed."
        : !result.edition
          ? "The date is missing from the public index."
          : "The public edition checksum does not match the pushed file.";
      continue;
    }
    dailyIndexSchema.parse(result.index);
    return validatePublicEdition(result.edition);
  }
  throw new PublicationReadError(failure);
}

async function main() {
  const date = publicationDate.parse(process.env.PUBLICATION_DATE);
  const bytes = readFileSync(`.local/daily-feed/editions/${date}.json`);
  const edition = await verifyDailyPublication({
    date,
    expectedSha256: createHash("sha256").update(bytes).digest("hex"),
    token: process.env.GITHUB_TOKEN,
  });
  console.log(
    `[daily] Verified ${date} V${edition.schemaVersion} with ${edition.articles.length} public article(s).`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error: unknown) => {
    // Avoid logging provider bodies, request details or untrusted fields.
    console.error(
      "[daily]",
      error instanceof PublicationReadError
        ? error.message
        : "Post-push validation of the edition or index failed.",
    );
    process.exitCode = 1;
  });
