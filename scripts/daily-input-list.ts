import { isParagraphRefusal } from "../src/lib/model-refusal";
import { markdownPassages } from "../src/lib/markdown";

// Address content, never the source-owned markers or separators. Positions
// are UTF-16 offsets in masked Markdown, including for nested and task lists.
export function listPassages({ id, masked }: { id: string; masked: string }) {
  return markdownPassages(masked).map((range, index) => ({
    ...range,
    id: id + ".item" + (index + 1),
  }));
}

type Item = {
  id: string;
  kind: string;
  text: string;
  sentences: { id: string; text: string }[];
  protectedTokens?: string[];
};

export function isListInput(kind: string, text: string) {
  return (
    kind === "list" ||
    (kind === "blockquote" &&
      /^[ \t]*(?:>[ \t]*)+(?:[-+*]|\d+[.)])[ \t]/m.test(text))
  );
}

export function translationParts(input: Item) {
  const { id, kind, text, sentences, protectedTokens } = input;
  if (!isListInput(kind, text))
    return [
      {
        id,
        kind,
        text,
        sentences,
        protectedTokens,
        start: 0,
        end: text.length,
      },
    ];

  // citationSources uses the same visible passages in order. Match locally
  // instead of searching the whole block, where two items can be identical.
  let cursor = 0;
  const parts = listPassages({ id, masked: text }).map((part) => {
    const first = cursor;
    let rest = part.text.trim();
    while (rest) {
      const sentence = sentences[cursor++];
      if (!sentence || !rest.startsWith(sentence.text))
        throw new Error("Unaligned source sentence in " + part.id);
      rest = rest.slice(sentence.text.length).trimStart();
    }
    const body = text.slice(part.start, part.end);
    return {
      ...part,
      text: body,
      kind: "listItem",
      protectedTokens: body.match(/⟦PROTECTED_\d+_\d+⟧/g) ?? undefined,
      sentences: sentences.slice(first, cursor),
    };
  });
  if (!parts.length || cursor !== sentences.length)
    throw new Error("Unaligned list in " + id);
  return parts;
}

// A refusal or a moved token in a short item can otherwise go unnoticed
// when the combined list is long and every token occurs once globally.
export function listBody(
  item: Pick<Item, "id" | "text" | "protectedTokens">,
  chinese: string,
) {
  const text = chinese.trim();
  if (
    !text ||
    /[\r\n]|^(?:[-*+]|\d+[.)]|\[[ xX]\])\s/.test(text) ||
    (text.match(/⟦PROTECTED_\d+_\d+⟧/g) ?? []).join() !==
      (item.protectedTokens ?? []).join() ||
    isParagraphRefusal(
      { id: item.id, segments: [{ type: "text", text }] },
      item.text,
    )
  )
    throw new Error("Invalid list item or protected markers in " + item.id);
  return text;
}
