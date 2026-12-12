// Permit dynamic suffixes (e.g. counts), but reject the old "中文 / English" label.
export function uiName(text) {
  return new RegExp(
    "^" + text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?!\\s*/)(?:\\s|$)",
  );
}
