import { expect, it, vi } from "vitest";
import {
  dailyStartMode,
  inspectPublisherHistory,
} from "../scripts/daily-start";
import { readFileSync } from "node:fs";

const date = "2026-12-26";
const now = new Date("2026-12-25T22:32:00Z");
function run(
  id: number,
  display_title = "Publish daily reading · nightly (Europe/Berlin)",
) {
  return {
    id,
    display_title,
    created_at: "2026-12-25T22:00:00Z",
    updated_at: now.toISOString(),
    run_attempt: 1,
    status: id === 5 ? "in_progress" : "completed",
  };
}
function history(rows: ReturnType<typeof run>[], step = "failure") {
  return vi.fn<typeof fetch>(async (url) =>
    String(url).endsWith("/jobs")
      ? Response.json({
          total_count: 1,
          jobs: [
            {
              steps: [
                {
                  name: "Prepare and validate both articles",
                  conclusion: step,
                },
              ],
            },
          ],
        })
      : Response.json({ total_count: rows.length, workflow_runs: rows }),
  );
}
const first = {
  date,
  now,
  runId: 5,
  attempt: 1,
  cacheKey: "",
  hasJournal: false,
  articleCount: 0,
};
const latest = {
  ...first,
  cacheKey: "daily-editor-openai-v1-" + date + "-4-1",
  hasJournal: true,
};

it("R20 permits the first normal start, including a delayed trigger, ignoring checks and other reading days", async () => {
  const fetcher = history([
    run(5),
    run(4, "Check OpenAI access · " + date),
    run(2, "Publish daily reading · 2026-12-25"),
  ]);
  await expect(dailyStartMode({ ...first, fetcher })).resolves.toBe("start");
  await expect(
    dailyStartMode({
      ...first,
      fetcher,
      now: new Date("2026-12-26T01:03:00Z"),
    }),
  ).resolves.toBe("start");
  expect(
    fetcher.mock.calls.every(
      ([, options]) =>
        !options?.method &&
        !JSON.stringify(options?.headers).includes("Authorization"),
    ),
  ).toBe(true);
});

it("R20 blocks a missing or stale ledger when a same-day publisher already reached preparation", async () => {
  const fetcher = history([
    run(5),
    run(4, "Publish daily reading · " + date),
    run(3),
  ]);
  await expect(dailyStartMode({ ...first, fetcher })).rejects.toThrow(
    /Missing or stale/,
  );
  await expect(
    dailyStartMode({
      ...latest,
      cacheKey: latest.cacheKey.replace("4-1", "3-1"),
      fetcher,
    }),
  ).rejects.toThrow(/Missing or stale/);
  await expect(dailyStartMode({ ...latest, fetcher })).resolves.toBe("resume");
  await expect(
    dailyStartMode({ ...first, fetcher: history([run(5), run(4)], "skipped") }),
  ).resolves.toBe("start");
});
it("R20 rejects historical fresh budgets, mismatched dates, re-runs and partial publications", async () => {
  const fetcher = history([run(5)]);
  for (const options of [
    { ...first, date: "2026-12-24" },
    { ...first, attempt: 2 },
    { ...first, articleCount: 1 },
    { ...latest, hasJournal: false },
    { ...latest, date: "2026-12-27" },
  ])
    await expect(dailyStartMode({ ...options, fetcher })).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
  await expect(
    dailyStartMode({ ...first, articleCount: 2, fetcher }),
  ).resolves.toBe("complete");
  expect(fetcher).not.toHaveBeenCalled();
});

it("R20 refuses unavailable, partial or mismatched run histories", async () => {
  for (const fetcher of [
    history([]),
    history([run(4)]),
    async () => Response.json({ total_count: 2, workflow_runs: [run(5)] }),
    async () => new Response(null, { status: 403 }),
  ])
    await expect(dailyStartMode({ ...first, fetcher })).rejects.toThrow();
});

it("never opens another budget while a previous publisher could still be writing", async () => {
  const fetcher = history([run(5), { ...run(4), status: "in_progress" }]);
  await expect(dailyStartMode({ ...first, fetcher })).rejects.toThrow(
    /still be updating/,
  );
});

// #25: run 52035511997 stopped on a non-2xx history response before the
// model-access step. The status was not logged. HTTP codes here are simulated.
const missed = {
  ...run(52035511997, "Publish daily reading · nightly (Europe/Berlin) 23:00"),
  created_at: "2026-12-27T01:04:18Z",
  updated_at: "2026-12-27T01:05:45Z",
};
const retry = {
  ...run(5, "Publish daily reading · nightly (Europe/Berlin) 23:30"),
  created_at: "2026-12-27T01:35:00Z",
  updated_at: "2026-12-27T01:35:00Z",
};
const options = {
  ...first,
  date: "2026-12-27",
  now: new Date(retry.updated_at),
  token: "fixture-only",
  pause: async () => {},
};
it("#25 uses the workflow's existing token for both public history endpoints, including a delayed retry", async () => {
  const data = history([retry, missed], "skipped");
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    if (
      new Headers(init?.headers).get("authorization") !== "Bearer fixture-only"
    )
      return new Response(null, { status: 403 });
    return data(url, init);
  });
  await expect(dailyStartMode({ ...options, fetcher })).resolves.toBe("start");
  expect(fetcher.mock.calls).toHaveLength(2);
  for (const [url, init] of fetcher.mock.calls) {
    expect(new URL(String(url)).origin).toBe("https://api.github.com");
    expect(init).toMatchObject({ redirect: "error", credentials: "omit" });
    expect(init?.method ?? "GET").toBe("GET");
  }
  expect(String(fetcher.mock.calls[1][0])).toMatch(
    /runs\/52035511997\/attempts\/1\/jobs$/,
  );
});
it.each(["runs", "jobs"])(
  "#25 retries only transient %s reads and still rejects a missing paid ledger",
  async (endpoint) => {
    const fetcher = history([retry, missed], "failure");
    if (endpoint === "jobs")
      fetcher.mockResolvedValueOnce(
        Response.json({ total_count: 2, workflow_runs: [retry, missed] }),
      );
    fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const pause = vi.fn(async () => {});
    await expect(
      dailyStartMode({ ...options, fetcher, pause }),
    ).rejects.toThrow(/Missing or stale/);
    expect(pause).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledTimes(3);
  },
);
it.each([401, 403, 404, 429, 503])(
  "#25 reports HTTP %i with no sensitive response, permission changes or budget",
  async (status) => {
    const fetcher = vi.fn(
      async () =>
        new Response("private response fixture-only", {
          status,
          headers: status === 429 ? { "retry-after": "120" } : {},
        }),
    );
    await expect(dailyStartMode({ ...options, fetcher })).rejects.toMatchObject(
      {
        message: `Cannot verify prior publisher history (runs, HTTP ${status}). No new budget.`,
      },
    );
    expect(fetcher).toHaveBeenCalledTimes(status === 503 ? 3 : 1);
  },
);
it("#25 retries a temporary network failure without exposing the underlying error", async () => {
  const fetcher = history([retry]);
  fetcher.mockRejectedValueOnce(new TypeError("private response fixture-only"));
  await expect(dailyStartMode({ ...options, fetcher })).resolves.toBe("start");
  const unavailable = vi.fn(async () => {
    throw new TypeError("private response fixture-only");
  });
  await expect(
    dailyStartMode({ ...options, fetcher: unavailable }),
  ).rejects.toMatchObject({
    message:
      "Cannot verify prior publisher history (runs, network failure). No new budget.",
  });
  expect(unavailable).toHaveBeenCalledTimes(3);
});
it.each(["retry-after", "x-ratelimit-remaining"])(
  "#25 respects server backoff signaled by %s even on a 503",
  async (header) => {
    const fetcher = vi.fn(
      async () =>
        new Response(null, {
          status: 503,
          headers: { [header]: header === "retry-after" ? "60" : "0" },
        }),
    );
    await expect(dailyStartMode({ ...options, fetcher })).rejects.toThrow(
      "HTTP 503",
    );
    expect(fetcher).toHaveBeenCalledOnce();
  },
);
it.each(["missing", "ambiguous", "truncated"])(
  "#25 denies a new budget for a %s prior preparation record",
  async (kind) => {
    const skipped = {
      name: "Prepare and validate both articles",
      conclusion: "skipped",
    };
    const steps =
      kind === "missing"
        ? []
        : kind === "ambiguous"
          ? [skipped, { ...skipped, conclusion: "failure" }]
          : [skipped];
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("/jobs")
        ? Response.json({
            total_count: kind === "truncated" ? 2 : 1,
            jobs: [{ steps }],
          })
        : Response.json({ total_count: 2, workflow_runs: [retry, missed] }),
    );
    await expect(dailyStartMode({ ...options, fetcher })).rejects.toThrow(
      "No new budget",
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);
it("#25 does not retry incomplete histories or substitute a fresh budget", async () => {
  const fetcher = history([missed]);
  await expect(dailyStartMode({ ...options, fetcher })).rejects.toThrow(
    /Incomplete publisher history/,
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("#25 read-only inspection uses the same GETs and never decides a budget", async () => {
  const fetcher = history([missed], "skipped");
  await expect(
    inspectPublisherHistory({ ...options, fetcher }),
  ).resolves.toEqual({
    date: options.date,
    runId: missed.id,
    attempt: 1,
    preparation: "skipped",
  });
  expect(fetcher.mock.calls).toHaveLength(2);
  expect(
    fetcher.mock.calls.every(
      ([, init]) =>
        new Headers(init?.headers).get("authorization") ===
        "Bearer fixture-only",
    ),
  ).toBe(true);
});
it("#25 binds a step-scoped token and restricts writes to release", () => {
  const workflow = readFileSync(".github/workflows/daily-reading.yml", "utf8");
  const block = workflow.split("id: ledger")[1].split("- name:")[0];
  expect(block).toContain("GITHUB_TOKEN: ${{ github.token }}");
  expect(workflow.match(/GITHUB_TOKEN:/g)).toHaveLength(1);
  expect(block).not.toContain("OPENAI_API_KEY");
  expect(workflow).toMatch(/permissions:\n  contents: read\nconcurrency:/);
  const [prepare, release] = workflow.split("\n  release:");
  expect(prepare).not.toContain("contents: write");
  expect(release).toContain("contents: write");
  expect(release).toContain("- *ledger");
  expect(release).not.toMatch(
    /OPENAI_API_KEY|daily:generate|actions\/cache\/save/,
  );
});
it("#25 isolates the history probe from the publisher queue, cache, secrets and artifacts", () => {
  const workflow = readFileSync(
    ".github/workflows/inspect-daily-reading.yml",
    "utf8",
  );
  expect(workflow).toContain("history_only:");
  expect(workflow).toContain(
    "inputs.history_only && 'daily-reading-history' || 'daily-reading-publisher'",
  );
  expect(workflow).toMatch(/permissions:\n  contents: read\nconcurrency:/);
  expect(workflow).toContain("GITHUB_TOKEN: ${{ github.token }}");
  expect(workflow).toContain(
    "node --import tsx scripts/daily-start.ts --history-only",
  );
  expect(workflow).not.toMatch(
    /OPENAI_API_KEY|secrets\.|daily:generate|actions\/cache\/save/,
  );
  const steps = workflow.split(/\n      - /).slice(1);
  const writes = steps.filter((s) =>
    /ref: daily-content|cache\/restore|inspect-daily\.ts|upload-artifact/.test(
      s,
    ),
  );
  expect(writes).toHaveLength(4);
  for (const step of writes)
    expect(step).toContain("if: ${{ !inputs.history_only }}");
});

it("Q21 links release and retries only to the last preparing run, never opens a fresh release budget", async () => {
  const noon = {
    ...run(4, "Prepare daily reading · noon (Europe/Berlin) 12:00"),
    created_at: "2026-12-25T11:04:00Z",
  };
  const release = run(
    5,
    "Publish daily reading · release today (Europe/Berlin) 00:00",
  );
  const fetcher = history([release, noon]);
  await expect(
    dailyStartMode({ ...first, fetcher, releaseOnly: true }),
  ).rejects.toThrow("Missing daily journal");
  await expect(
    dailyStartMode({ ...latest, fetcher, releaseOnly: true }),
  ).resolves.toBe("resume");
  await expect(
    dailyStartMode({
      ...latest,
      fetcher,
      releaseOnly: true,
      cacheKey: latest.cacheKey.replace("4-1", "3-1"),
    }),
  ).rejects.toThrow("stale");
  await expect(
    dailyStartMode({
      ...first,
      now: new Date(noon.created_at),
      fetcher: history([{ ...noon, id: 5 }]),
    }),
  ).resolves.toBe("start");
  const fallback = history([
    { ...release, id: 6 },
    { ...release, status: "completed" },
    noon,
  ]);
  await expect(
    dailyStartMode({
      ...latest,
      runId: 6,
      fetcher: fallback,
      releaseOnly: true,
    }),
  ).resolves.toBe("resume");
  expect(fallback).toHaveBeenCalledOnce();
});
