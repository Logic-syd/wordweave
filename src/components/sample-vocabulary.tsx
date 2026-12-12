"use client";
import { useUI } from "@/components/interface-language";

import { useState } from "react";
import type { VocabularyView } from "@/lib/types";
import { sampleVocabulary } from "@/lib/sample-storage";
import { useHydrated } from "./use-hydrated";
import { Vocabulary } from "./vocabulary";

function SavedWords({ personal }: { personal: VocabularyView[] }) {
  const [initial] = useState(() => [
    ...personal,
    ...sampleVocabulary().filter((w) => w.user),
  ]);
  return <Vocabulary initial={initial} />;
}
export function SampleVocabulary({ personal }: { personal: VocabularyView[] }) {
  const ui = useUI();
  return useHydrated() ? (
    <SavedWords personal={personal} />
  ) : (
    <main className="page">
      <h1>{ui("生词本")}</h1>
      <p>{ui("正在读取收藏…")}</p>
    </main>
  );
}
