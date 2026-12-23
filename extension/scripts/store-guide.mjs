import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const store = path.join(root, "store/chrome");
const manifest = JSON.parse(
  await readFile(path.join(root, "manifest.json"), "utf8"),
);
const listing = JSON.parse(
  await readFile(path.join(store, "listing.json"), "utf8"),
);
assert.equal(listing.version, manifest.version);
assert.equal(listing.name, manifest.name);
assert.equal(listing.summary, manifest.description);
assert.ok(listing.name.length <= 75 && listing.summary.length <= 132);
const filename = `wordweave-chrome-${manifest.version}.zip`;
const itemId = "mmopomngnbeogjchjlbcegphejjpkfll";
const privacyCheck =
  "在提交前公开本包的 PRIVACY.md 和 USAGE.md，确认未登录也能打开新版隐私说明，再将隐私说明的公开网址填入商店。";
const fields = [
  ["名称", listing.name],
  ["简介", listing.summary],
  ["详细介绍", listing.description],
  ["单一用途", listing.singlePurpose],
  ...(listing.privacyUrl ? [["隐私说明网址", listing.privacyUrl]] : []),
  ["支持网址", listing.supportUrl],
  ["网站", listing.homepageUrl],
  ...Object.entries(listing.permissions).map(([name, text]) => [
    `权限用途：${name}`,
    text,
  ]),
  ["审核说明", listing.reviewInstructions],
  ["英文介绍（可选语言版本）", listing.englishDescription],
];
await writeFile(
  path.join(store, "listing.txt"),
  [privacyCheck, ...fields.map(([label, text]) => `${label}\n${text}`)].join(
    "\n\n",
  ) + "\n",
);
const escape = (text) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>语境 ${manifest.version} · 商店提交</title><style>*{box-sizing:border-box}body{margin:0;background:#faf6f8;color:#352c34;font:16px/1.75 system-ui,sans-serif}main{max-width:900px;margin:40px auto;padding:0 24px}header,.card{background:white;border:1px solid #e8dce2;border-radius:20px;padding:24px 30px;margin-bottom:20px}h1{font-size:30px;margin:0 0 12px}h2{font-size:21px;margin:0 0 12px}h3{font-size:16px;margin:20px 0 8px}a{color:#88475f}a.action{display:inline-block;background:#8b506b;color:white;padding:11px 20px;border-radius:12px;text-decoration:none;margin:8px 8px 8px 0}textarea{width:100%;padding:12px;border:1px solid #ddd0d7;border-radius:10px;font:15px/1.65 system-ui;color:#44323d;background:#fffdfd;resize:vertical}.muted{color:#826c79;font-size:14px}.images{display:flex;flex-wrap:wrap;gap:12px}.images img{width:230px;max-width:100%;border:1px solid #e8dce2;border-radius:8px}li{margin:8px 0}</style><main><header><h1>语境 ${manifest.version} · 商店提交</h1><p>请更新现有商品 <code>${itemId}</code>，保留原用户的更新渠道。此版本尚未提交审核。</p><a class="action" href="https://chrome.google.com/webstore/devconsole" target="_blank" rel="noopener">打开 Chrome 开发者后台</a><p class="muted">本指南不包含 API Key。所有字段可点入后全选复制。</p></header><section class="card"><h2>1. 打开原商品，上传新软件包</h2><p>核对商品 ID 后，在「软件包」中只上传下面这个 ZIP。</p><a class="action" href="${filename}" download>${filename}</a></section><section class="card"><h2>2. 更新商品信息</h2><p>默认语言为中文（简体），可见性为公开。扩展免费，选用 AI 时由第三方服务商计费。</p><p><strong>${privacyCheck}</strong></p>${fields.map(([label, text]) => `<h3>${escape(label)}</h3><textarea readonly rows="${Math.min(14, Math.max(2, text.split("\n").length + Math.floor(text.length / 75)))}" aria-label="${escape(label)}">${escape(text)}</textarea>`).join("")}</section><section class="card"><h2>3. 上传图标和图片</h2><p><a href="icon-128.png">图标 icon-128.png</a> · <a href="promo-440x280.png">小宣传图 promo-440x280.png</a></p><div class="images">${["reading-1280x800.png", "word-card-1280x800.png", "controls-1280x800.png"].map((name) => `<a href="${name}"><img src="${name}" alt="${name}"><br>${name}</a>`).join("")}</div></section><section class="card"><h2>4. 隐私、审核与上线</h2><ul><li>核对网站内容、页面 URL 缓存、API Key、生词本和手动传输的数据披露。详细依据见 <a href="submission.md">submission.md</a>。</li><li>仅将远程返回内容用作译文或 JSON 数据，禁止作为脚本执行。</li><li>开发者邮箱、身份与交易者状态按账号真实情况填写。</li><li>检查预览后提交审核。选择手动发布时，获批后还需点击发布。</li></ul><p class="muted">提交前请在 Chrome 实测更新、翻译与权限弹窗。审核结果以商店通知为准。</p></section></main></html>`;
await writeFile(path.join(store, "START-HERE.html"), html);
await writeFile(
  path.join(store, "START-HERE.txt"),
  `语境 ${manifest.version} · Chrome 商店更新\n\n1. 解压商店资料包，先打开 START-HERE.html。\n2. 在 https://chrome.google.com/webstore/devconsole 选择原商品 ${itemId}，上传 ${filename}。\n3. ${privacyCheck}\n4. 参照 submission.md 更新商品文案、隐私与权限披露，上传同目录图片，再提交审核。\n\n不要新建商品或上传外层资料包。本版尚未提交审核。\n`,
);
console.log(`已生成 ${manifest.version} 商店文案与可复制的提交指南。`);
