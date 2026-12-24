// Runtime validation and cross-language regression tests consume the same list.
export const supportedLanguagePairs = [
  { sourceLanguage: "en", targetLanguage: "zh-CN" },
  { sourceLanguage: "de", targetLanguage: "zh-CN" },
  { sourceLanguage: "de", targetLanguage: "en" },
] as const;
export type SourceLanguage =
  (typeof supportedLanguagePairs)[number]["sourceLanguage"];
export type TargetLanguage =
  (typeof supportedLanguagePairs)[number]["targetLanguage"];
export type LanguagePair = {
  sourceLanguage: SourceLanguage;
  targetLanguage: TargetLanguage;
};
export function translationLanguages(
  value: Partial<LanguagePair> = {},
): LanguagePair {
  const sourceLanguage = value.sourceLanguage ?? "en";
  const targetLanguage = value.targetLanguage ?? "zh-CN";
  if (
    !supportedLanguagePairs.some(
      (pair) =>
        pair.sourceLanguage === sourceLanguage &&
        pair.targetLanguage === targetLanguage,
    )
  )
    throw new Error("请选择英语→中文、德语→中文或德语→英语。");
  return { sourceLanguage, targetLanguage };
}
export const sourceName = (language: SourceLanguage) =>
  language === "de" ? "德语" : "英文";
export const targetName = (language: TargetLanguage) =>
  language === "en" ? "英语" : "中文";

/** An untranslated response must never be reported as a successful paragraph. */
export function hasTargetProse(
  source: string,
  text: string,
  pair: LanguagePair,
) {
  if (pair.targetLanguage === "zh-CN") return /[\u3400-\u9fff]/.test(text);
  const normalize = (s: string) =>
    s
      .normalize("NFKC")
      .replace(/[^\p{L}\p{N}]+/gu, "")
      .toLowerCase();
  return (
    /[A-Za-z]{2}/.test(text) &&
    !/[\u3400-\u9fff]/.test(text) &&
    normalize(source) !== normalize(text)
  );
}
