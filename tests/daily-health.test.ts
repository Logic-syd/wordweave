import { validateDailyEdition } from "../src/lib/daily-publication";
import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import seed from "../src/content/daily-seed.json";
import {
  berlinPublicationDate,
  activeDailyGeneration,
  checkDailyPublication,
} from "../scripts/check-daily-publication.mjs";

const date = "2026-12-03";
const now = new Date("2026-12-03T13:02:00Z");
const file = (text: string) =>
  Response.json({
    encoding: "base64",
    content: Buffer.from(text).toString("base64"),
  });
const [first, second] = seed[0].articles.map((article, i) => ({
  ...article,
  id: `sample-daily-${date}-${i + 1}`,
}));
function feed(
  articles: unknown[],
  editionDate = date,
  edition: unknown = { ...seed[0], date: editionDate, articles },
) {
  const body = JSON.stringify(edition);
  const entry = {
    date,
    sha256: createHash("sha256").update(body).digest("hex"),
  };
  return vi.fn<typeof fetch>(async (url) =>
    String(url).includes("index.json")
      ? file(JSON.stringify({ schemaVersion: 1, editions: [entry] }))
      : file(body),
  );
}

it("does not report yesterday as today's publication or call generation", async () => {
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    String(url).includes("index.json")
      ? file(
          JSON.stringify({
            schemaVersion: 1,
            editions: [{ date: "2026-12-01", sha256: "old" }],
          }),
        )
      : Response.json({ workflow_runs: [] }),
  );
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher, now }),
  ).toMatchObject({ published: false, date, latest: "2026-12-01" });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0]).toEqual([
    "https://api.github.com/repos/Logic-syd/wordweave/contents/index.json?ref=daily-content",
    expect.objectContaining({ redirect: "error", credentials: "omit" }),
  ]);
});

it("keeps a missing edition pending while the same date is genuinely generating", async () => {
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    String(url).includes("index.json")
      ? file(JSON.stringify({ schemaVersion: 1, editions: [] }))
      : Response.json({
          workflow_runs: [
            {
              id: 123,
              display_title: `Publish daily reading · ${date}`,
              status: "in_progress",
              created_at: "2026-12-03T12:58:00Z",
            },
          ],
        }),
  );
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher, now }),
  ).toMatchObject({
    published: false,
    pending: true,
    date,
    runUrl: "https://github.com/Logic-syd/wordweave/actions/runs/123",
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("checks the upcoming edition at night without treating an active nightly publisher as a missing-edition failure", async () => {
  const now = new Date("2026-12-04T22:20:00Z");
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    String(url).includes("index.json")
      ? file(
          JSON.stringify({
            schemaVersion: 1,
            editions: [{ date: "2026-12-04", sha256: "old" }],
          }),
        )
      : Response.json({
          workflow_runs: [
            {
              id: 456,
              display_title: "Publish daily reading · nightly (Europe/Berlin)",
              status: "in_progress",
              created_at: "2026-12-04T22:00:00Z",
            },
          ],
        }),
  );
  expect(
    await checkDailyPublication({
      date: "2026-12-05",
      token: "fixture-key",
      fetcher,
      now,
    }),
  ).toMatchObject({
    published: false,
    pending: true,
    date: "2026-12-05",
    latest: "2026-12-04",
  });
  expect(
    activeDailyGeneration(
      [
        {
          id: 456,
          display_title: "Publish daily reading · nightly (Europe/Berlin)",
          status: "in_progress",
          created_at: "2026-12-04T22:00:00Z",
        },
      ],
      "2026-12-04",
      now,
    ),
  ).toBeUndefined();
});

it("does not hide missing editions behind failed, stale, historical or key-only runs", () => {
  const run = {
    id: 123,
    display_title: `Publish daily reading · ${date}`,
    status: "in_progress",
    created_at: "2026-12-03T12:58:00Z",
  };
  for (const bad of [
    { ...run, status: "completed", conclusion: "failure" },
    { ...run, status: "completed", conclusion: "cancelled" },
    { ...run, created_at: "2026-12-03T12:00:00Z" },
    { ...run, display_title: "Publish daily reading · 2026-12-01" },
    { ...run, display_title: "Check DeepSeek access · 2026-12-03" },
  ])
    expect(activeDailyGeneration([bad], date, now)).toBeUndefined();
  expect(
    activeDailyGeneration(
      [
        {
          ...run,
          display_title: "Publish daily reading · today (Europe/Berlin)",
        },
      ],
      date,
      now,
    ),
  ).toEqual(expect.objectContaining({ id: 123 }));
});
it("Q17 accepts reviewed historical articles in either order and records the verified hash and date", async () => {
  const fetcher = feed([second, first]);
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher }),
  ).toMatchObject({
    published: true,
    date,
    articles: 2,
    sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  const index = await fetcher("index.json");
  fetcher.mockResolvedValueOnce(index).mockResolvedValueOnce(file("{}"));
  await expect(
    checkDailyPublication({ date, token: "fixture-key", fetcher }),
  ).rejects.toThrow("checksum");
  await expect(
    checkDailyPublication({
      date,
      token: "",
      fetcher: feed([first, second], "2026-12-02"),
    }),
  ).rejects.toThrow("different date");
});

it.each([first.id, "sample-daily-2026-12-02-2", `sample-daily-${date}-3`])(
  "rejects a checksum-valid edition with duplicate or wrong ID %s",
  async (id) => {
    const fetcher = feed([first, { ...second, id }]);
    await expect(
      checkDailyPublication({ date, token: "", fetcher }),
    ).rejects.toThrow("article ID");
  },
);

it.each(["low", "medium", "high"])(
  "rejects a missing %s version despite a matching hash",
  async (level) => {
    const versions = { ...second.versions, [level]: undefined };
    const fetcher = feed([first, { ...second, versions }]);
    await expect(
      checkDailyPublication({ date, token: "", fetcher }),
    ).rejects.toThrow("three levels");
  },
);

it.each([
  { approved: false },
  { issues: ["Unresolved issue"] },
  { fidelity: 3 },
  { naturalness: 3 },
  { learningValue: 3 },
  { fidelity: "5" },
])("rejects a non-passing review %j", async (changes) => {
  const review = {
    ...first.review,
    result: { ...first.review.result, ...changes },
  };
  const fetcher = feed([{ ...first, review }, second]);
  await expect(
    checkDailyPublication({ date, token: "", fetcher }),
  ).rejects.toThrow("passing editorial review");
});

it("requires a review receipt, level receipts and nonempty content", async () => {
  const { review, versions } = second;
  for (const changes of [
    { review: { ...review, processing: undefined } },
    {
      versions: {
        ...versions,
        high: { ...versions.high, processing: { completionIds: [] } },
      },
    },
    {
      versions: {
        ...versions,
        low: { ...versions.low, content: { paragraphs: [] } },
      },
    },
  ]) {
    const fetcher = feed([first, { ...second, ...changes }]);
    await expect(
      checkDailyPublication({ date, token: "", fetcher }),
    ).rejects.toThrow("incomplete");
  }
});
it("uses the Berlin day across midnight and rejects impossible requested dates", async () => {
  expect(berlinPublicationDate(new Date("2026-12-02T23:30:00Z"))).toBe(date);
  const fetcher = vi.fn();
  await expect(
    checkDailyPublication({ date: "2026-02-31", token: "", fetcher }),
  ).rejects.toThrow("Invalid publication date");
  expect(fetcher).not.toHaveBeenCalled();
});

it("Q17 reports a checksum-valid single article as partial until the second arrives", async () => {
  const fetcher = activeFeed([second], []);
  expect(
    await checkDailyPublication({ date, token: "fixture-key", fetcher, now }),
  ).toMatchObject({
    published: false,
    partial: true,
    articles: 1,
    sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    date,
    reason: expect.stringContaining("1/2"),
  });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

function publisher(status: string, conclusion: string | null, changes = {}) {
  return {
    id: 51880159058,
    display_title: "Publish daily reading · nightly (Europe/Berlin)",
    head_branch: "main",
    event: "schedule",
    status,
    conclusion,
    created_at: "2026-12-03T12:53:00Z",
    run_started_at: "2026-12-03T12:53:00Z",
    ...changes,
  };
}
function activeFeed(
  articles: unknown[],
  workflow_runs: unknown[],
  total_count = workflow_runs.length,
) {
  const files = feed(articles);
  return vi.fn<typeof fetch>(async (url) => {
    if (String(url).includes("actions/workflows/"))
      return Response.json({ total_count, workflow_runs });
    if (articles.length === 0)
      return file(JSON.stringify({ schemaVersion: 1, editions: [] }));
    return files(url);
  });
}
it.each([
  ["failed", [publisher("completed", "failure")]],
  ["untriggered", []],
  [
    "untriggered",
    [
      publisher("completed", "failure", {
        display_title: "Check OpenAI access · " + date,
      }),
    ],
  ],
  [
    "untriggered",
    [publisher("in_progress", null, { head_branch: "unrelated" })],
  ],
  ["completed", [publisher("completed", "success")]],
  [
    "stale",
    [
      publisher("in_progress", null, {
        run_started_at: "2026-12-03T12:01:00Z",
      }),
    ],
  ],
] as const)(
  "#2 distinguishes %s from a missing edition",
  async (status, runs) => {
    const fetcher = activeFeed([], Array.from(runs));
    const result = await checkDailyPublication({
      date,
      token: "",
      now,
      fetcher,
    });
    expect(result).toMatchObject({ published: false, publisherStatus: status });
    expect("pending" in result && result.pending === true).toBe(false);
    if (status === "failed")
      expect(result).toHaveProperty(
        "runUrl",
        expect.stringContaining("/51880159058"),
      );
  },
);
it("#2 never concludes no trigger from a truncated history", async () => {
  const fetcher = activeFeed([], [], 50);
  const result = await checkDailyPublication({ date, token: "", now, fetcher });
  expect(result).toMatchObject({
    published: false,
    publisherStatus: "unknown",
  });
});
it("#11/#14 a partial publication stays partial during a real append and after a terminal failure", async () => {
  for (const [status, conclusion] of [
    ["in_progress", null],
    ["completed", "failure"],
  ] as const) {
    const result = await checkDailyPublication({
      date,
      token: "",
      now,
      fetcher: activeFeed([first], [publisher(status, conclusion)]),
    });
    expect(result).toMatchObject({
      partial: true,
      published: false,
      articles: 1,
      publisherStatus: status === "completed" ? "failed" : "active",
    });
    expect("pending" in result && result.pending === true).toBe(
      status === "in_progress",
    );
    expect(result).toMatchObject({ reason: expect.stringContaining("1/2") });
  }
});
it("#11 refuses duplicate index rows even when the first row matches the file", async () => {
  const fetcher = feed([first, second]);
  const index = await (await fetcher("index.json")).json();
  const parsed = JSON.parse(
    Buffer.from(index.content, "base64").toString("utf8"),
  );
  parsed.editions.push(parsed.editions[0]);
  fetcher.mockResolvedValueOnce(file(JSON.stringify(parsed)));
  await expect(
    checkDailyPublication({ date, token: "", now, fetcher }),
  ).rejects.toThrow(/duplicate|ambiguous/i);
});
it("#14 rechecks the manifest once when a verified append raced the first read", async () => {
  const initial = feed([first]),
    next = feed([first, second]);
  next.mockResolvedValueOnce(await initial("index.json"));
  expect(
    await checkDailyPublication({ date, token: "", now, fetcher: next }),
  ).toMatchObject({ published: true, articles: 2 });
});

it("#2 checks a limited Berlin window and never claims a missed trigger on an unavailable or malformed history", async () => {
  const fetcher = activeFeed([], []);
  expect(
    await checkDailyPublication({ date, token: "", now, fetcher }),
  ).toMatchObject({ publisherStatus: "untriggered" });
  const query = new URL(String(fetcher.mock.calls.at(-1)![0])).searchParams;
  expect(query.get("branch")).toBe("main");
  expect(query.get("created")).toBe(">=2026-12-01");
  for (const bad of [
    Response.json({}, { status: 503 }),
    Response.json({
      total_count: 1,
      workflow_runs: [{ ...publisher("completed", "failure"), id: null }],
    }),
  ]) {
    const broken = activeFeed([], []);
    broken
      .mockResolvedValueOnce(
        file(JSON.stringify({ schemaVersion: 1, editions: [] })),
      )
      .mockImplementation(async () => bad.clone());
    expect(
      await checkDailyPublication({
        date,
        token: "",
        now,
        fetcher: broken,
        pause: vi.fn(),
      }),
    ).toMatchObject({ publisherStatus: "unknown" });
  }
});

it.each([
  [408, undefined, 1000],
  [503, undefined, 1000],
  [429, "2", 2000],
  [429, "120", 0],
  [429, undefined, 0],
  [401, undefined, 0],
  [403, "2", 0],
  [500, "invalid", 0],
] as const)(
  "Q17 bounds public GET retries (%#)",
  async (status, wait, delay) => {
    const pause = vi.fn();
    const fetcher = feed([first, second]);
    fetcher.mockResolvedValueOnce(
      new Response("PRIVATE_TEXT", {
        status,
        headers: wait ? { "retry-after": wait } : {},
      }),
    );
    const result = checkDailyPublication({
      date,
      token: "",
      now,
      fetcher,
      pause,
    });
    if (delay) {
      await expect(result).resolves.toMatchObject({ published: true });
      expect(pause).toHaveBeenCalledExactlyOnceWith(delay);
      expect(fetcher).toHaveBeenCalledTimes(3);
    } else {
      await expect(result).rejects.toThrow("HTTP " + status);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(pause).not.toHaveBeenCalled();
    }
  },
);

it("Q17 retries transport failures once, avoids rate-limit exhaustion and never prints credentials", async () => {
  for (const limited of [false, true]) {
    const fetcher = vi.fn<typeof fetch>();
    if (limited)
      fetcher.mockResolvedValue(
        new Response("", {
          status: 503,
          headers: { "x-ratelimit-remaining": "0" },
        }),
      );
    else fetcher.mockRejectedValue(new Error("PRIVATE_TEXT"));
    await expect(
      checkDailyPublication({
        date,
        token: "PRIVATE_TEXT",
        now,
        fetcher,
        pause: vi.fn(),
      }),
    ).rejects.toThrow(
      /^Could not check daily publication: (network failure|HTTP 503)\.$/,
    );
    expect(fetcher).toHaveBeenCalledTimes(limited ? 1 : 2);
  }
});
it("#11 rejects blank reviews, empty paragraph objects and missing article sources even with matching checksums", async () => {
  for (const delta of [
    { sourceText: " " },
    {
      review: {
        ...first.review,
        result: { ...first.review.result, naturalness: null },
      },
    },
    {
      review: {
        ...first.review,
        processing: { ...first.review.processing, completionIds: [" "] },
      },
    },
    {
      versions: {
        ...first.versions,
        medium: { ...first.versions.medium, content: { paragraphs: [{}] } },
      },
    },
  ]) {
    await expect(
      checkDailyPublication({
        date,
        token: "",
        now,
        fetcher: feed([{ ...first, ...delta }, second]),
      }),
    ).rejects.toThrow("incomplete");
  }
});

it.each([
  "empty glossary",
  "collapsed levels",
  "wrong quotation",
  "wrong schema",
  "missing timestamp",
])(
  "Q58 rejects %s even with a recomputed publication checksum",
  async (change) => {
    const row = structuredClone(first);
    const { medium, high } = row.versions;
    if (change === "empty glossary") medium.content.terms = [];
    if (change === "collapsed levels")
      high.content = structuredClone(medium.content);
    if (change === "wrong quotation") {
      const term = medium.content.paragraphs
        .flatMap((p) => p.segments)
        .find((s) => s.type === "term")!;
      Object.assign(term, {
        sentence: "This fabricated quotation is absent from the source.",
      });
    }
    const value = { ...seed[0], date, articles: [row, second] };
    if (change === "wrong schema") value.schemaVersion = 2;
    if (change === "missing timestamp")
      Reflect.deleteProperty(value, "publishedAt");
    expect(() => validateDailyEdition(value)).toThrow();
    const fetcher = feed(value.articles, date, value);
    await expect(
      checkDailyPublication({ date, token: "", fetcher, now }),
    ).rejects.toThrow("incomplete");
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);
