"use client";
import { useUI } from "./interface-language";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { lastSkill } from "@/lib/learning-entry";
import { getSample } from "@/lib/samples";
import { SampleReader } from "./sample-reader";
import { dailyReading, localDay } from "@/lib/daily";
import { useHydrated } from "./use-hydrated";
import { firstPublicationDate } from "@/lib/published-catalog";
import { loadDailyEdition } from "@/lib/daily-feed";

export function ResumeLearning() {
  const ui = useUI();
  const router = useRouter();
  useEffect(() => {
    router.replace(`/${lastSkill()}`);
  }, [router]);
  return (
    <main className="page entry-loading" aria-busy="true">
      <p role="status">{ui("正在接着学…")}</p>
    </main>
  );
}
export function DirectReading({ language = "en" }: { language?: "en" | "de" }) {
  const ui = useUI();
  const part = useSearchParams().get("part") === "2" ? 1 : 0;
  const [day] = useState(localDay);
  const hydrated = useHydrated();
  const firstPublished = firstPublicationDate();
  const needsPublication =
    language === "en" && Boolean(firstPublished && day >= firstPublished);
  const [publishedIds, setPublishedIds] = useState<string[] | null>(null);
  useEffect(() => {
    if (!needsPublication) return;
    let live = true;
    void loadDailyEdition(day)
      .then((edition) => {
        if (live) {
          setPublishedIds(edition?.articles.map((article) => article.id) ?? []);
        }
      })
      .catch(() => {
        if (live) setPublishedIds([]);
      });
    return () => {
      live = false;
    };
  }, [day, needsPublication]);
  // Never mount a previous edition and then replace it under the reader.
  if (!hydrated || (needsPublication && publishedIds === null))
    return (
      <main className="page entry-loading" aria-busy="true">
        <p role="status">
          {ui("正在打开今日阅读…", "Opening today’s reading…")}
        </p>
      </main>
    );
  const sample = getSample(
    (needsPublication ? publishedIds?.[part] : undefined) ??
      dailyReading(day, language, part),
  )!;
  return (
    <SampleReader
      article={sample}
      daily={day}
      dailyPart={language === "en" ? part : undefined}
    />
  );
}
