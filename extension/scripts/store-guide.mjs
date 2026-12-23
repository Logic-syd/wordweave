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
const fields = [
  ["名称", listing.name],
  ["简介", listing.summary],
  ["详细介绍", listing.description],
  ["单一用途", listing.singlePurpose],
  ["隐私说明网址", listing.privacyUrl],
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
  fields.map(([label, text]) => `${label}\n${text}`).join("\n\n") + "\n",
);
const escape = (text) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>语境 ${manifest.version} · 商店提交</title><style>*{box-sizing:border-box}body{margin:0;background:#faf6f8;color:#352c34;font:16px/1.75 system-ui,sans-serif}main{max-width:900px;margin:40px auto;padding:0 24px}header,.card{background:white;border:1px solid #e8dce2;border-radius:20px;padding:24px 30px;margin-bottom:20px}h1{font-size:30px;margin:0 0 12px}h2{font-size:21px;margin:0 0 12px}h3{font-size:16px;margin:20px 0 8px}a{color:#88475f}a.action{display:inline-block;background:#8b506b;color:white;padding:11px 20px;border-radius:12px;text-decoration:none;margin:8px 8px 8px 0}textarea{width:100%;padding:12px;border:1px solid #ddd0d7;border-radius:10px;font:15px/1.65 system-ui;color:#44323d;background:#fffdfd;resize:vertical}.muted{color:#826c79;font-size:14px}.images{display:flex;flex-wrap:wrap;gap:12px}.images img{width:230px;max-width:100%;border:1px solid #e8dce2;border-radius:8px}li{margin:8px 0}</style><main><header><h1>语境 ${manifest.version} · 商店提交</h1><p>账号已注册，现在创建第一个商品。当前状态：资料准备完成，尚未提交审核或上架。</p><a class="action" href="https://chrome.google.com/webstore/devconsole" target="_blank" rel="noopener">打开 Chrome 开发者后台</a><p class="muted">本指南不包含 API Key。所有字段可点入后全选复制。</p></header><section class="card"><h2>1. 新建项目，上传安装包</h2><p>选择下面这个 ZIP。不要上传外层的商店资料合集。</p><a class="action" href="${filename}" download>${filename}</a></section><section class="card"><h2>2. 填写商品信息</h2><p>默认语言：中文（简体）。扩展本身免费；AI 可选，由第三方服务商计费。可见性：公开。</p>${fields.map(([label, text]) => `<h3>${escape(label)}</h3><textarea readonly rows="${Math.min(14, Math.max(2, text.split("\n").length + Math.floor(text.length / 75)))}" aria-label="${escape(label)}">${escape(text)}</textarea>`).join("")}</section><section class="card"><h2>3. 上传图标和图片</h2><p><a href="icon-128.png">图标 icon-128.png</a> · <a href="promo-440x280.png">小宣传图 promo-440x280.png</a></p><div class="images">${["reading-1280x800.png", "word-card-1280x800.png", "controls-1280x800.png"].map((name) => `<a href="${name}"><img src="${name}" alt="${name}"><br>${name}</a>`).join("")}</div></section><section class="card"><h2>4. 隐私、审核与上线</h2><ul><li>声明实际处理的网站内容、所翻译页面的本机 URL 缓存和自填 API Key；不要选择“不处理任何数据”。详细依据见 <a href="submission.md">submission.md</a>。</li><li>远程代码：不使用。远程返回是译文／JSON，不作为脚本执行。</li><li>开发者邮箱、身份与交易者状态按账号真实情况填写。</li><li>检查预览，提交审核。若有“审核通过后自动发布”，可选择该方式；否则获批后还需发布。</li></ul><p class="muted">本机检查通过不等于 Chrome 商店审核通过。原生安装和权限弹窗仍需个人 Chrome 确认。第一次上传后请保留商品 ID，之后在同一商品内更新。</p></section></main></html>`;
await writeFile(path.join(store, "START-HERE.html"), html);
await writeFile(
  path.join(store, "START-HERE.txt"),
  `语境 ${manifest.version} · Chrome 首次上架\n\n1. 解压商店资料包，先打开 START-HERE.html。\n2. 在 https://chrome.google.com/webstore/devconsole 新建项目，上传 ${filename}。\n3. 按网页指南复制文案、隐私和权限用途，上传同目录图片，再提交审核。\n\n不要上传外层资料包。账号已注册；身份信息按账号真实情况填写。当前仅完成资料准备，未提交审核或上架。\n`,
);
console.log(`已生成 ${manifest.version} 商店文案与可复制的提交指南。`);
