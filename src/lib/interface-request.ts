import { cache } from "react";
import { cookies, headers } from "next/headers";
import {
  acceptedLanguages,
  languageKey,
  parsePreference,
  resolveLanguage,
} from "./ui";
import { interfaceTitle } from "./interface-titles";

export const requestLanguage = cache(async () => {
  const [values, request] = await Promise.all([cookies(), headers()]);
  const preference = parsePreference(values.get(languageKey)?.value);
  const language = resolveLanguage(
    preference,
    acceptedLanguages(request.get("accept-language")),
  );
  return { preference, language };
});

export function pageTitle(path: string) {
  return async function generateMetadata() {
    const { language } = await requestLanguage();
    return { title: interfaceTitle(path, language) };
  };
}
