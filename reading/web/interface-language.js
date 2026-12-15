import {
  languagePreference,
  resolveLanguage,
  saveLanguagePreference,
  subscribeLanguageChange,
  translateUI,
} from "../../src/lib/ui";

const selector = document.getElementById("interface-language");
let language = resolveLanguage(languagePreference());
export const ui = (zh, en) => translateUI(language, zh, en);

// Bind only authored labels. Switching languages leaves the article DOM, inputs,
// active speech and selection intact. Removed sentence controls can be collected.
const updates = new WeakMap();
function bind(target, property, zh, en) {
  const node =
    typeof target === "string" ? document.getElementById(target) : target;
  if (!updates.has(node)) {
    updates.set(node, new Map());
    node.dataset.localized = "";
  }
  const apply = () => {
    const value = typeof zh === "function" ? zh() : ui(zh, en);
    if (property === "textContent") {
      if (node.textContent !== value) node.textContent = value;
    } else node.setAttribute(property, value);
  };
  updates.get(node).set(property, apply);
  apply();
}

export const setText = (node, zh, en) => bind(node, "textContent", zh, en);
export const setLabel = (node, zh, en) => bind(node, "aria-label", zh, en);

function refresh() {
  const preference = languagePreference();

  const next = resolveLanguage(preference);
  document.documentElement.lang = next === "zh" ? "zh-CN" : next;
  for (const button of selector.querySelectorAll("button"))
    button.setAttribute("aria-pressed", String(button.lang === next));
  if (next === language) return;
  language = next;
  for (const node of document.querySelectorAll("[data-localized]"))
    for (const apply of updates.get(node).values()) apply();
}

for (const node of document.querySelectorAll("[data-ui]"))
  setText(
    node,
    node.textContent.trim().replace(/\s+/g, " "),
    node.dataset.ui || undefined,
  );
for (const node of document.querySelectorAll("[data-ui-label]"))
  setLabel(
    node,
    node.getAttribute("aria-label"),
    node.dataset.uiLabel || undefined,
  );
for (const node of document.querySelectorAll("[data-ui-placeholder]"))
  bind(
    node,
    "placeholder",
    node.placeholder,
    node.dataset.uiPlaceholder || undefined,
  );

refresh();
for (const button of selector.querySelectorAll("button"))
  button.addEventListener("click", () => saveLanguagePreference(button.lang));
subscribeLanguageChange(refresh);
