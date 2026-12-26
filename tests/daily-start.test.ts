import { expect, it, vi } from "vitest";
import { dailyStartMode } from "../scripts/daily-start";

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
