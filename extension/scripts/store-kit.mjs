import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync, zipSync } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** A separate publisher download; never included inside the installable extension. */
export async function makeChromeStoreKit(extensionArchive) {
  const manifest = JSON.parse(
    await readFile(path.join(root, "manifest.json"), "utf8"),
  );
  const store = path.join(root, "store/chrome");
  const provenance = JSON.parse(
    await readFile(path.join(store, "images/provenance.json"), "utf8"),
  );
  assert.equal(
    provenance.version,
    manifest.version,
    "Refresh store assets for the current extension version",
  );
  const hash = (value) => createHash("sha256").update(value).digest("hex");
  const packaged = unzipSync(extensionArchive);
  for (const [filename, expectedHash] of Object.entries(
    provenance.shippedFilesSha256,
  )) {
    assert.ok(packaged[filename], `Missing screenshot source: ${filename}`);
    assert.equal(
      hash(packaged[filename]),
      expectedHash,
      `Refresh screenshots after changing ${filename}`,
    );
  }
  assert.equal(
    hash(await readFile(path.join(store, "demo-translation.json"))),
    provenance.translationSha256,
  );
  const listing = JSON.parse(
    await readFile(path.join(store, "listing.json"), "utf8"),
  );
  assert.equal(listing.version, manifest.version);
  assert.equal(listing.name, manifest.name);
  assert.equal(listing.summary, manifest.description);
  assert.deepEqual(Object.keys(provenance.sizes).sort(), [
    "controls-1280x800.png",
    "promo-440x280.png",
    "reading-1280x800.png",
    "word-card-1280x800.png",
  ]);
  const files = {};
  const add = (name, contents) => {
    files[name] = [
      new Uint8Array(contents),
      { mtime: new Date("2026-01-01T00:00:00Z") },
    ];
  };
  for (const filename of [
    "START-HERE.html",
    "START-HERE.txt",
    "listing.json",
    "listing.txt",
    "submission.md",
  ])
    add(filename, await readFile(path.join(store, filename)));
  // Keep the cross-linked public notices next to the submission guide.
  for (const filename of ["PRIVACY.md", "USAGE.md"]) {
    const notice = await readFile(path.join(root, filename));
    assert.ok(
      notice.includes(manifest.version),
      `Refresh ${filename} for the current extension version`,
    );
    add(filename, notice);
  }
  for (const [filename, [width, height]] of Object.entries(provenance.sizes)) {
    assert.equal(path.basename(filename), filename);
    const png = await readFile(path.join(store, "images", filename));
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), height);
    assert.equal(png[25], 2, "Use opaque RGB PNGs for store images");
    add(filename, png);
  }
  add(
    "icon-128.png",
    await readFile(path.join(root, "static/icons/icon-128.png")),
  );
  add(
    "image-provenance.json",
    Buffer.from(JSON.stringify(provenance, null, 2) + "\n"),
  );
  add(`wordweave-chrome-${manifest.version}.zip`, extensionArchive);
  add(
    "SHA256SUMS.txt",
    Buffer.from(
      `${hash(extensionArchive)}  wordweave-chrome-${manifest.version}.zip\n`,
    ),
  );
  return zipSync(files, { level: 9 });
}
