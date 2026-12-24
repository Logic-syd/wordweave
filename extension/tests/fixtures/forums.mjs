// Authored prose, no archived posts. Expected Markdown is independent of extractPage.
import pages from "./reading-pages.json" with { type: "json" };

const { python, hackerNews, stackOverflow, discourseMeta, ubuntuusers } =
  pages.readingSites;
const missing = "WW-FORUM-002";
const srStyle = `<style>.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(0 100% 100% 0)}</style>`;
const replies = Array.from({ length: 19 }, (_, i) => ({
  heading: `Post by reader ${i + 1}`,
  text: `Answer number ${i + 1}`,
}));

// 40 single-line comments and 31 multi-paragraph comments, 69 nested paragraphs.
// Generate the order from the authored conversation, never from returned job IDs.
const thread = Array.from({ length: 71 }, (_, i) => ({
  lead: `Opening of comment ${i + 1}`,
  rest: Array.from(
    { length: i < 40 ? 0 : i < 47 ? 3 : 2 },
    (_, j) => `Detail ${j + 1} of comment ${i + 1}`,
  ),
}));
const comment = (lead, rest = []) =>
  `<div class="commtext c00">${lead}${rest.map((s) => `<p>${s}</p>`).join("")}</div>`;

export const forumCases = [
  {
    name: "PY01 · clipped headings above visible Discourse replies",
    url: python.url,
    html:
      srStyle +
      replies
        .map(
          ({ heading, text }, i) =>
            `<article><h2 class="sr-only" aria-hidden="false" id="post-heading-${i + 1}">${heading}</h2><div class="cooked"><p>${text}</p></div></article>`,
        )
        .join(""),
    expected: replies.map((r) => r.text),
    issue: "WW-FORUM-001",
  },
  {
    name: "PY02 · legacy clip on a parent leaves a visible adjacent heading",
    url: python.url,
    html: `<div style="position:absolute;overflow:hidden;width:1px;height:1px;clip:rect(0,0,0,0)"><h2>Reader announcement</h2></div>
      <h2>Visible topic</h2><p>Visible reply</p>`,
    expected: ["## Visible topic", "Visible reply"],
    issue: "WW-FORUM-001",
  },
  {
    name: "PY03 · visible labels, small print and offscreen replies stay eligible",
    url: python.url,
    html: `<h2 class="sr-only" style="position:static">Visible topic</h2>
      <p style="font-size:10px">Small print</p><p style="margin-top:4000px">Later reply</p>`,
    expected: ["## Visible topic", "Small print", "Later reply"],
  },
  {
    name: "PY04 · hidden posts, draft and folded answers stay local",
    url: python.url,
    html: `<div hidden><p>Hidden answer</p></div><div aria-hidden="true"><p>Mirror text</p></div>
      <div contenteditable="true"><p>Unsent draft</p></div>
      <details><summary>More</summary><p>Folded text</p></details><p>Public answer</p>`,
    expected: ["Public answer"],
  },
  {
    name: "HN01 · replies made entirely of bare text",
    url: hackerNews.secondUrl,
    html: comment("A standalone response") + comment("Yes"),
    expected: ["A standalone response", "Yes"],
    issue: missing,
  },
  {
    name: "HN02 · opening phrase with link and inline code before a paragraph",
    url: hackerNews.url,
    html: comment(
      'Read the <a href="/item?id=1">original</a> using <code>map()</code>',
      ["Another detail"],
    ),
    expected: [
      "Read the [original](<https://news.ycombinator.com/item?id=1>) using `map()`",
      "Another detail",
    ],
    issue: missing,
  },
  {
    name: "HN03 · all 71 openings and 69 nested paragraphs across batches",
    url: hackerNews.url,
    html: thread.map((r) => comment(r.lead, r.rest)).join(""),
    expected: thread.flatMap((r) => [r.lead, ...r.rest]),
    issue: missing,
  },
  {
    name: "HN04 · paragraph-only reply, metadata, reply action and editor",
    url: hackerNews.url,
    html: `<div class="comhead">Posted yesterday</div>${comment("", ["First reply", "Second reply"])}
      <div class="reply"><a href="/reply">Reply</a></div>
      <form><textarea>Private reply</textarea></form>`,
    expected: ["First reply", "Second reply"],
  },
  {
    name: "HN05 · unrelated hosts cannot opt into comment extraction by class name",
    url: "https://news.ycombinator.com.example.org/item?id=8863",
    html: `<div class="commtext">Unrelated interface text</div><p>Public paragraph</p>`,
    expected: ["Public paragraph"],
  },
  {
    name: "SO01 · separate question and answer around code and voting controls",
    url: stackOverflow.url,
    html: `<div class="question"><button>Upvote</button><div class="s-prose js-post-body">
      <p>Why use <code>yield</code></p><pre><code>yield secret</code></pre><p>See my example</p></div></div>
      <div class="answer"><div class="s-prose js-post-body"><p>Use a generator</p></div></div>`,
    expected: ["Why use `yield`", "See my example", "Use a generator"],
  },
  {
    name: "DC01 · Discourse guide with nested list and quoted prior answer",
    url: discourseMeta.url,
    html: `<div class="topic-body crawler-post"><div class="post" itemprop="text">
      <p>Read the guide</p><ul><li><p>Open the menu</p></li><li>Choose a category</li></ul></div></div>
      <aside class="quote"><blockquote><p>Read the guide</p></blockquote></aside><p>Thanks for the tip</p>`,
    expected: [
      "Read the guide",
      "Open the menu",
      "Choose a category",
      "Thanks for the tip",
    ],
  },
  {
    name: "GH01 · discussion with collapsed text, duplicate replies and a private draft",
    url: pages.githubDiscussion.url,
    html: `<div class="comment-body markdown-body"><p>Same answer</p><details><summary>Logs</summary><p>Internal log</p></details></div>
      <div class="comment-body markdown-body"><p>Same answer</p></div>
      <form><textarea>Unpublished text</textarea></form>`,
    expected: ["Same answer", "Same answer"],
  },
  ...["zh-CN", "en"].map((targetLanguage) => ({
    name: `DE01 · German support forum to ${targetLanguage} with quotes and shell examples`,
    url: ubuntuusers.url,
    pair: { sourceLanguage: "de", targetLanguage },
    html: `<table><tr><td class="post"><div class="text"><blockquote><p>Welche Version</p></blockquote>
      <p>Meine Lösung</p><pre><code>snap list</code></pre><p>Danach neu starten</p></div></td></tr></table>`,
    expected: ["Welche Version", "Meine Lösung", "Danach neu starten"],
  })),
];
