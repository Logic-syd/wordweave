export type ReviewItem = {
  id: string;
  direction: string;
  topic: string;
  source: string;
  rubric: string;
  target: string | null;
  variants: {
    text: string;
    plain?: string;
    cards: {
      form: string;
      meaning: string;
      sentence: string;
      explanation: string;
    }[];
    failed: boolean;
  }[];
};

// This document can be opened locally without loading scripts or sending text.
// Treat Markdown, candidate definitions and identifiers as untrusted text.
function escape(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function field(name: string, label: string, choices: string[], fixed?: string) {
  const values = fixed === undefined ? ["", ...choices] : [fixed];
  const options = values.map((value) => {
    const title =
      value === "true" ? "通过" : value === "false" ? "失败" : value;
    return `<option value="${value}">${title || "请选择"}</option>`;
  });
  return `<label>${label}<select name="${name}" ${fixed === undefined ? "required" : "disabled"}>${options.join("")}</select></label>`;
}

function form(item: ReviewItem, index: number) {
  const { text, plain, cards, failed } = item.variants[index];
  const side = index ? "乙" : "甲";
  const canHit =
    !failed && item.target && cards.some((c) => c.form === item.target);
  const showPlain = !failed && plain && plain !== text;
  const details = cards
    .map(
      (c) => `<details>
    <summary>${escape(c.form)}</summary>
    <b>${escape(c.meaning)}</b>
    <p>${escape(c.explanation)}</p>
    <blockquote>${escape(c.sentence)}</blockquote>
  </details>`,
    )
    .join("");
  return `<form data-side="${side}" aria-label="译文${side}">
    <div class="row"><h3>译文${side}</h3><span class="state"></span></div>
    <div class="reading">
    <p class="translation">${failed ? "未返回译文，已按失败计入。" : escape(text)}</p>
    ${showPlain ? `<details><summary>看完整译文</summary><p class="translation">${escape(plain)}</p></details>` : ""}
    ${!failed && cards.length ? `<div class="cards"><small>词卡 · ${cards.length} 张</small>${details}</div>` : "<small>无词卡</small>"}
    </div>
    <div class="scores">
      ${field("meaning", "意义", ["准确", "轻微", "严重", "致命"], failed ? "致命" : undefined)}
      ${field("fluency", "流畅度", ["1", "2", "3"], failed ? "1" : undefined)}
      ${field("structure", "结构", ["true", "false"], failed ? "false" : undefined)}
    </div>
    <div class="scores">
      ${field(
        "correct",
        "正确词卡数",
        Array.from({ length: cards.length + 1 }, (_, i) => String(i)),
        failed || !cards.length ? "0" : undefined,
      )}
      ${field("hit", "目标命中数", ["0", "1"], canHit ? undefined : "0")}
    </div>
    <label>备注 <small>选填</small>
      <textarea name="note" rows="1" maxlength="500" placeholder="记录错误位置或判断依据"></textarea>
    </label>
  </form>`;
}

const style = `
*{box-sizing:border-box}
body{margin:0;background:#faf8f9;color:#302830;font:15px/1.6 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
main{width:min(1060px,94%);margin:24px auto}
.row,nav,.actions{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1,h2,h3,p,blockquote{margin:0}
h1{font-size:21px;letter-spacing:.03em;display:flex;align-items:center;gap:6px}
h1 svg{margin-right:4px}
h1 span,summary{color:#873956}
h2,h3{font-size:17px}
small,.state,label,#status{font-size:14px;color:#68606a}
button,select,textarea{font:inherit;color:inherit;background:white;border:1px solid #dcd5db;padding:7px 12px;border-radius:10px;min-height:40px}
button,select,summary{cursor:pointer}
button.primary{background:#914562;color:white;border-color:#914562}
button:hover:not(:disabled),summary:hover{filter:brightness(.92)}
button:disabled,select:disabled{background:#f3f0f2;color:#787077;cursor:default;border-color:transparent}
:focus-visible{outline:3px solid #b86785;outline-offset:3px}
#progress{margin-top:16px;font-variant-numeric:tabular-nums}
progress{width:100%;height:6px;display:block;margin-top:6px;appearance:none;border:0;border-radius:4px;overflow:hidden;background:#ece5e9;accent-color:#914562}
progress::-webkit-progress-bar{background:#ece5e9}
progress::-webkit-progress-value{background:#914562}
progress::-moz-progress-bar{background:#914562}
#status{margin-top:7px}
.demo{background:#fff0d6;color:#80501a;padding:8px 14px;border-radius:10px;margin-top:12px}
.rules{margin:10px 0}
.rules p,details p{margin:5px 0}
section,form{padding:18px 22px;border:1px solid #e8dee3;background:white;border-radius:16px;overflow-wrap:anywhere;min-width:0}
section{margin:16px 0;background:#f6ebf0;border-color:transparent}
section h2{color:#843857}
section .target{font-size:14px;background:white;border-radius:7px;padding:3px 9px}
.source,.translation{font-size:18px;line-height:1.55;white-space:pre-wrap;margin:10px 0}
.source{font:20px/1.45 Georgia,serif}
.variants{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.state[data-complete=true]{color:#226551}
form{display:flex;flex-direction:column}
.reading{flex:1;padding-bottom:14px}
.cards,.reading>small{margin-top:12px;display:block}
.cards summary{font-weight:550;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:4px;padding-block:2px}
.cards details[open]{background:#faf7f9;border-radius:10px;padding:8px 12px;margin:6px 0}
blockquote{border-left:3px solid #d5a5ba;padding-left:9px;color:#635560}
.scores{display:flex;gap:12px;margin-bottom:12px}
.reading+.scores{border-top:1px solid #eee8ec;padding-top:12px}
.scores label{flex:1;min-width:0}
select,textarea{display:block;color:#302830;margin-top:4px;width:100%;min-width:0}
textarea{resize:vertical}
nav{padding:14px 0;margin-top:4px}
nav select{width:auto;margin:0;max-width:45%}
@media(max-width:720px){
  main{margin:14px auto}
  .variants{grid-template-columns:minmax(0,1fr)}
  section,form{padding:14px}
  .source,.translation{font-size:17px}
  .actions{width:100%}
  .actions button{flex:1}
  .scores,.row,nav,.actions{gap:7px}
  button,select{padding:7px 6px}
  select,textarea{font-size:16px}
  nav{padding:8px 0;flex-wrap:nowrap}
  nav select{max-width:42%}
  button{white-space:nowrap}
}`;

const script = `
const el = id => document.getElementById(id);
const batch = document.body.dataset.batch;
const pages = Array.from(el("questions").content.children);
const forms = pages.flatMap(page => Array.from(page.querySelectorAll("form")));
const jump = el("jump");
const statusLine = el("status");
const key = (id, side) => JSON.stringify([id,side]);
const byKey = new Map(forms.map(f => [key(f.parentElement.dataset.id, f.dataset.side), f]));
const control = (form, name) => form.elements.namedItem(name);
const fields = ["meaning","fluency","structure","correct","hit"];
let current = 0;

// The same validation is used on file import and export. Disabled controls
// have only one allowed value, including all fields of a failed translation.
function valid(form, row) {
  return typeof row.meaning === "string" && typeof row.structure === "boolean" &&
    [row.fluency,row.correct,row.hit].every(Number.isInteger) && row.hit <= row.correct &&
    (row.note === undefined || (typeof row.note === "string" && row.note.length <= 500)) &&
    fields.every(name => Array.from(control(form,name).options).some(
      option => option.value !== "" && option.value === String(row[name])));
}
function read(form) {
  const value = name => control(form, name).value;
  if (fields.some(name => value(name) === "")) return;
  const row = {
    id:form.parentElement.dataset.id, side:form.dataset.side, meaning:value("meaning"),
    fluency:Number(value("fluency")), structure:value("structure") === "true",
    correct:Number(value("correct")), hit:Number(value("hit"))
  };
  if (value("note").trim()) row.note = value("note").trim();
  return valid(form,row) ? row : undefined;
}
function update() {
  let total = 0, paired = 0;
  pages.forEach((page,i) => {
    let count = 0;
    for (const form of page.querySelectorAll("form")) {
      const state = form.querySelector(".state");
      const correct = control(form,"correct").value, hit = control(form,"hit").value;
      const complete = Boolean(read(form));
      state.dataset.complete = String(complete);
      state.textContent = complete ? "已完成" :
        correct === "0" && hit === "1" ? "命中数不能超过正确数" : "待评分";
      if (complete) count++;
    }
    total += count;
    if (count === 2) paired++;
    jump.options[i].textContent = (i+1) + " / " + pages.length + " · " +
      page.dataset.id + (count === 2 ? " ✓" : count === 1 ? " ◐" : "");
  });
  el("progress").textContent = "已评 " + total + " / " + forms.length +
    " 版　·　已配对 " + paired + " / " + pages.length + " 题";
  el("bar").value = total;
}
function show(index) {
  current = index;
  el("workspace").replaceChildren(pages[index]);
  jump.selectedIndex = index;
  el("prev").disabled = index === 0;
  el("next").disabled = index === pages.length - 1;
  window.scrollTo(0,0);
}
pages.forEach(page => jump.add(new Option(page.dataset.id,page.dataset.id)));
el("workspace").oninput = () => { update(); statusLine.textContent = reminder; };
el("prev").onclick = () => show(current-1);
el("next").onclick = () => show(current+1);
jump.onchange = () => show(jump.selectedIndex);
el("export").onclick = () => {
  const scores = forms.map(read).filter(Boolean);
  const url = URL.createObjectURL(new Blob([JSON.stringify({batch,scores},null,2)],{type:"application/json"}));
  const link = document.createElement("a");
  link.download = "wordweave-" + batch.replace(/[^a-zA-Z0-9_-]/g,"_").slice(0,36) + ".json";
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  statusLine.textContent = "已导出 " + scores.length + " 条完整评分，" + (forms.length-scores.length) +
    " 条未完成。只有两版均完成的题目才参与比较。";
};
el("load").onclick = () => el("import").click();
el("import").onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 2000000) throw Error();
    const data = JSON.parse(await file.text());
    if (data.batch !== batch || !Array.isArray(data.scores) ||
        Object.keys(data).length !== 2 || data.scores.length > forms.length) throw Error();
    const seen = new Set();
    for (const row of data.scores) {
      const form = byKey.get(key(row.id,row.side));
      if (!form || seen.has(form) || !valid(form,row) ||
          Object.keys(row).some(k => !["id","side","note",...fields].includes(k))) throw Error();
      seen.add(form);
    }
    for (const row of data.scores) {
      const form = byKey.get(key(row.id,row.side));
      for (const name of [...fields,"note"]) control(form,name).value = String(row[name] ?? "");
    }
    update();
    const next = pages.findIndex(page => Array.from(page.querySelectorAll("form")).some(f => !read(f)));
    show(next < 0 ? 0 : next);
    statusLine.textContent = "已载入 " + seen.size + " 条完整评分，同一题同一版以导入记录为准。";
  } catch {
    statusLine.textContent = "无法载入。请核对批次、评分范围及重复记录。原进度已保留。";
  } finally { event.target.value = ""; }
};
const reminder = statusLine.textContent;
update();
show(0);
`;

export function reviewPage(
  batch: string,
  items: ReviewItem[],
  demo: boolean,
): string {
  const questions = items
    .map(
      (item) => `<article data-id="${escape(item.id)}">
    <section>
      <div class="row">
        <h2>${escape(item.id)}　${escape(item.direction)} · ${escape(item.topic)}</h2>
        <span class="target">${item.target ? "目标表达　" + escape(item.target) : "允许纯译"}</span>
      </div>
      <p class="source">${escape(item.source)}</p>
      <p>${escape(item.rubric)}</p>
    </section>
    <div class="variants" data-id="${escape(item.id)}">${form(item, 0)}${form(item, 1)}</div>
  </article>`,
    )
    .join("");
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>语境 · 翻译盲评</title>
  <style>${style}</style>
</head>
<body data-batch="${escape(batch)}">
<main>
  <header class="row">
    <h1><svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" width="36" height="36" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#f6e9ed"/><g transform="translate(2 1.3) scale(.875)" fill="none" stroke="#9b5f79" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 12 5 9.5l1.6 7A9.5 9.5 0 0 0 9.5 24L9 27l4-2a11 11 0 0 0 6 0l4 2-.5-3a9.5 9.5 0 0 0 2.9-7.5l1.6-7-4 2.5a10.5 10.5 0 0 0-14 0Z" fill="#fff9fb"/><path d="M16 9c-.5-3.8 1.4-5.8 4.5-6-.1 3-1.8 4.6-4.5 4.5" fill="#d9e2cf"/><g fill="#9b5f79" stroke="none"><ellipse cx="12" cy="17.5" rx="1.1" ry="1.5"/><ellipse cx="20" cy="17.5" rx="1.1" ry="1.5"/></g><path d="M14 21c1.2 1.2 2.8 1.2 4 0"/></g></svg><span>语境</span> · 翻译盲评</h1>
    <div class="actions">
      <input id="import" type="file" accept=".json,application/json" hidden>
      <button id="load">导入进度</button>
      <button id="export" class="primary">导出评分 JSON</button>
    </div>
  </header>
  ${demo ? '<p class="demo"><strong>演练数据</strong>　仅供熟悉评分流程，不能据此比较真实模型。</p>' : ""}
  <p id="progress" aria-live="polite"></p>
  <progress id="bar" max="${items.length * 2}" aria-labelledby="progress"></progress>
  <p id="status" role="status">离线填写。关闭前请导出，只有填完整的单版评分会保存。导入将覆盖同题同版的评分。</p>
  <details class="rules">
    <summary>评分规则</summary>
    <p><b>意义</b>　每版记最严重的错误。准确表示含义完整，轻微表示局部不精确，严重表示关键细节或词义错漏，致命表示核心结论颠倒、关键信息严重失实或整段漏译。</p>
    <p><b>流畅度</b>　1 分难读，2 分能懂但生硬，3 分自然。<b>结构</b>　核对段落顺序、链接地址与落点、代码原样。Markdown 在此按原样展示。</p>
    <p><b>词卡</b>　展开核对原词、原句、语境义与表达是否自然。正确词卡数包含所有符合要求的词卡。指定表达正确嵌入且词卡正确才算命中，同一题同一版最多 1 次。</p>
    <p>只统计甲乙均已评分的题目。每题独立判断，请勿推测版本身份。导出文件含备注，请勿填写个人信息。</p>
  </details>
  <div id="workspace"></div>
  <nav aria-label="切换题目">
    <button id="prev">上一题</button>
    <select id="jump" aria-label="选择题目"></select>
    <button id="next" class="primary">下一题</button>
  </nav>
</main>
<template id="questions">${questions}</template>
<script>${script}</script>
</body></html>`;
}
