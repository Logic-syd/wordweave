import { zipSync } from "fflate";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { makeChromeStoreKit } from "./store-kit.mjs";

// The release workflow packages the exact directory the smoke tests used.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const files = {};
async function collect(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const name = prefix + entry.name;
    if (entry.isDirectory())
      await collect(path.join(directory, entry.name), `${name}/`);
    else
      files[name] = [
        new Uint8Array(await readFile(path.join(directory, entry.name))),
        { mtime: new Date("2026-01-01T00:00:00Z") },
      ];
  }
}
await collect(dist);
const downloads = path.resolve(root, "../public/downloads");
await mkdir(downloads, { recursive: true });
const archive = zipSync(files, { level: 9 });
await writeFile(path.join(downloads, "wordweave-extension.zip"), archive);
await writeFile(
  path.join(downloads, "wordweave-chrome-store-kit.zip"),
  await makeChromeStoreKit(archive),
);
console.log(
  "语境插件已构建：extension/dist；下载包：public/downloads/wordweave-extension.zip",
);
