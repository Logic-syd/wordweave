import type { Attribution } from "@/lib/daily-publication";
import type { UI } from "@/lib/ui";

export function ReadingSource({
  sourceUrl,
  attribution,
  ui,
}: {
  sourceUrl: string | null;
  attribution?: Attribution;
  ui: UI;
}) {
  if (!attribution)
    return sourceUrl ? (
      <a
        className="source-link"
        href={sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
      >
        {ui("查看来源 ↗")}
      </a>
    ) : null;

  const host = new URL(attribution.url).hostname;
  return (
    <div className="reading-attribution">
      {ui("原文")}{" "}
      <a href={attribution.url} target="_blank" rel="noopener noreferrer">
        <cite lang="en">{attribution.title}</cite> ↗
      </a>{" "}
      {attribution.publishedAt && (
        <>
          ·{" "}
          <time dateTime={attribution.publishedAt}>
            {attribution.publishedAt}
          </time>{" "}
        </>
      )}
      · {ui("作者")} {attribution.author} ·{" "}
      {host === "opensource.guide" ? (
        <a
          href="https://github.com/github/opensource.guide"
          target="_blank"
          rel="noopener noreferrer"
        >
          {host} (GitHub)
        </a>
      ) : (
        host
      )}{" "}
      ·{" "}
      <a
        href="https://creativecommons.org/licenses/by/4.0/"
        target="_blank"
        rel="license noopener noreferrer"
      >
        {attribution.license}
      </a>
      <p>{ui("Weavie 节选并翻译了原文，按阅读难度改编。")}</p>
    </div>
  );
}
