/** Creates a review candidate locally. Never uploads or submits to any store. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const archive = await readFile(
  path.resolve(root, "../public/downloads/wordweave-extension.zip"),
);
const files = unzipSync(archive);
const expected = new Set([
  "manifest.json",
  "background.js",
  "content.js",
  "popup.js",
  "options.js",
  "appearance-info.js",
  "notebook.js",
  "popup.html",
  "options.html",
  "notebook.html",
  "notebook.css",
  "notebook-file.css",
  "privacy.html",
  "usage.html",
  "ui.css",
  "THIRD_PARTY_NOTICES.txt",
  "ECDICT-LICENSE.txt",
  "icons/icon.svg",
  ...[16, 32, 48, 128].map((size) => `icons/icon-${size}.png`),
]);
assert.deepEqual(
  Object.keys(files).sort(),
  [...expected].sort(),
  "Unexpected or missing packaged files",
);
assert.ok(
  archive.byteLength < 2 * 1024 * 1024,
  "Unexpectedly large extension archive",
);
const decode = (name) =>
  new TextDecoder("utf-8", { fatal: true }).decode(files[name]);
const manifest = JSON.parse(decode("manifest.json"));
assert.deepEqual(
  manifest,
  JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8")),
  "Packaged manifest differs from the release source",
);
assert.equal(manifest.manifest_version, 3);
assert.match(manifest.version, /^\d+\.\d+\.\d+(?:\.\d+)?$/);
assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage"]);
assert.deepEqual(manifest.host_permissions, [
  "https://translate.googleapis.com/*",
]);
assert.deepEqual(manifest.optional_host_permissions, [
  "https://*/*",
  "http://localhost/*",
  "http://127.0.0.1/*",
]);
assert.equal(manifest.background.service_worker, "background.js");
assert.equal(manifest.background.type, "module");
assert.equal(
  manifest.content_security_policy.extension_pages,
  "script-src 'self'; object-src 'none'; base-uri 'none'",
);
assert.equal(manifest.externally_connectable, undefined);
for (const name of [
  "notebook.js",
  "notebook.html",
  "background.js",
  "popup.html",
  "privacy.html",
  "usage.html",
]) {
  assert.doesNotMatch(
    decode(name),
    /onMessageExternal|ww:notebook:(claim|apply|close)|#ww-notebook=|同步生词|配对码|双向同步/,
    "Unreleased website pairing found in " + name,
  );
}
for (const id of ["export", "import-file"]) {
  assert.ok(
    decode("notebook.html").includes(`id="${id}"`),
    `Missing local backup control: ${id}`,
  );
}
assert.equal(manifest.update_url, undefined);
assert.equal(manifest.key, undefined);
for (const name of Object.keys(files)) {
  if (!/\.(?:json|js|html|txt|css|svg)$/.test(name)) continue;
  const text = decode(name);
  assert.ok(
    !/sk-[a-zA-Z0-9_-]{24,}|github_pat_[a-zA-Z0-9_]{20,}|gh[pousr]_[a-zA-Z0-9]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(
      text,
    ),
    `Potential credential in ${name}`,
  );
  if (name.endsWith(".html")) {
    assert.ok(
      !/<script\b[^>]*src=["']https?:/i.test(text),
      `Remote script in ${name}`,
    );
    assert.ok(
      !/\bon[a-z]+\s*=|javascript:/i.test(text),
      `Inline event/script in ${name}`,
    );
    for (const [, script] of text.matchAll(
      /<script\b[^>]*src=["']([^"']+)["']/gi,
    ))
      assert.ok(expected.has(script), `Unpackaged script: ${script}`);
  }
}
for (const size of [16, 32, 48, 128]) {
  const png = Buffer.from(files[`icons/icon-${size}.png`]);
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), size);
  assert.equal(png.readUInt32BE(20), size);
}
assert.ok(
  decode("privacy.html").includes(`插件 ${manifest.version}`),
  "Privacy version does not match manifest",
);
assert.ok(decode("usage.html").includes(`插件 ${manifest.version}`));
assert.ok(decode("ECDICT-LICENSE.txt").includes("MIT"));
assert.ok(decode("THIRD_PARTY_NOTICES.txt").includes("License:"));
const sha256 = createHash("sha256").update(archive).digest("hex");
const directory = path.join(root, "release", `v${manifest.version}`);
const filename = `wordweave-chrome-${manifest.version}.zip`;
const storeKit = await readFile(
  path.resolve(root, "../public/downloads/wordweave-chrome-store-kit.zip"),
);
const storeKitSha256 = createHash("sha256").update(storeKit).digest("hex");
assert.deepEqual(
  Buffer.from(unzipSync(storeKit)[filename]),
  archive,
  "Store kit must include this exact candidate",
);
await mkdir(directory, { recursive: true });
await writeFile(path.join(directory, filename), archive);
await writeFile(
  path.join(directory, "wordweave-chrome-store-kit.zip"),
  storeKit,
);
await writeFile(
  path.join(directory, "SHA256SUMS.txt"),
  `${sha256}  ${filename}\n${storeKitSha256}  wordweave-chrome-store-kit.zip\n`,
);
await writeFile(
  path.join(directory, "checks.json"),
  JSON.stringify(
    {
      version: manifest.version,
      packageChecks: "passed",
      sha256,
      bytes: archive.byteLength,
      storeKitSha256,
      files: Object.keys(files).sort(),
      submissionStatus: "not-submitted",
      outstanding: [
        "Test native Chrome MV3 install, permissions, worker suspension and upgrades.",
        "Publish the updated privacy notice and verify its public URL while signed out.",
        "Upload the extension ZIP to the existing Chrome Web Store item mmopomngnbeogjchjlbcegphejjpkfll and verify the listing and privacy disclosures.",
        "Submit for Chrome Web Store review; passing local checks does not mean store approval or publication.",
      ],
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `候选包检查通过：${path.relative(path.resolve(root, ".."), path.join(directory, filename))}`,
);
console.log(`SHA-256: ${sha256}`);
console.log(
  "安装包、文案、图标与商店图片已打包；尚未提交商店或通过审核。原生 Chrome 安装流程仍需个人 Chrome 确认。",
);
