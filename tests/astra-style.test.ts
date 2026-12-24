import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  astraBody,
  reviewWeeklyStyle,
  styleCost,
} from "../scripts/astra-style";
import {
  collectStyleSamples,
  type StyleSample,
} from "../scripts/astra-samples";
import { DailyModel } from "../scripts/daily-model";
import { styleForEdition } from "../scripts/daily-polish";
import { loadStyleExamples } from "../scripts/astra-examples";

vi.mock("../scripts/astra-samples", () => ({ collectStyleSamples: vi.fn() }));
const sample: StyleSample = {
  id: "s1",
  level: "medium",
  original: "We can improve the workflow.",
  before: "我们能够对 workflow 进行改善。",
};
const after = "我们可以改进 workflow。";
const fakeKey = "fixture-astra-key";
const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-C",
      cwd,
      "-c",
      "user.name=local",
      "-c",
      "user.email=test@example.invalid",
      ...args,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
const day = "2026-12-30";
const path = `editorial/astra-usage/${day}.json`;
let dir: string, feed: string, remote: string, output: string;
function fixture() {
  git(dir, "init", "--bare", "--initial-branch=daily-content", remote);
  git(dir, "clone", remote, feed);
  git(feed, "commit", "--allow-empty", "-m", "fixture");
  git(feed, "push", "origin", "HEAD:daily-content");
}
function reply() {
  return Response.json({
    model: "gpt-6.3-astra",
    choices: [
      {
        finish_reason: "stop",
        message: {
          content: JSON.stringify({ examples: [{ id: "s1", after }] }),
        },
      },
    ],
    usage: {
      prompt_tokens: 120,
      completion_tokens: 27,
      prompt_tokens_details: { cache_write_tokens: 100, cached_tokens: 10 },
    },
  });
}
beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", fakeKey);
  vi.stubEnv("DAILY_OPENAI_MODEL", undefined);
  vi.stubEnv("DAILY_OPENAI_REVIEW_MODEL", undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => reply()),
  );
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(day + "T09:17:00Z"));
  vi.mocked(collectStyleSamples).mockReturnValue([sample]);
  dir = mkdtempSync(join(tmpdir(), "astra-test-"));
  feed = join(dir, "feed");
  remote = join(dir, "remote.git");
  output = join(dir, "style.json");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe("weekly Astra style budget", () => {
  it("reserves before a single POST and never publishes examples or credentials", async () => {
    fixture();
    const stale = join(dir, "stale");
    git(dir, "clone", remote, stale);
    writeFileSync(join(feed, "unrelated.txt"), "unstaged");
    git(feed, "add", "unrelated.txt");
    vi.mocked(fetch).mockImplementation(async (url, options) => {
      expect(git(remote, "show", "HEAD:" + path)).toContain(day);
      expect(url).toBe("https://api.openai.com/v1/chat/completions");
      expect(options).toMatchObject({ method: "POST", redirect: "error" });
      const body = JSON.parse(String(options?.body));
      expect(body).toMatchObject({
        model: "gpt-6.3-astra",
        store: false,
        service_tier: "default",
        max_completion_tokens: 6000,
      });
      expect(JSON.parse(body.messages[1].content).samples).toEqual([sample]);
      return reply();
    });
    expect(await reviewWeeklyStyle(feed, output)).toBe("ready");
    expect(git(remote, "ls-tree", "-r", "--name-only", "HEAD")).toBe(path);
    expect(git(remote, "show", "HEAD:" + path)).not.toContain(fakeKey);
    expect(loadStyleExamples(output, "2026-12-31")).toEqual([
      { level: sample.level, before: sample.before, after },
    ]);
    expect(readFileSync(output, "utf8")).not.toContain(sample.original);
    expect(await reviewWeeklyStyle(feed, output)).toBe("skipped");
    expect(await reviewWeeklyStyle(stale, output)).toBe("skipped");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("retains a reservation after an ambiguous timeout, a clean rerun, or removal of the marker", async () => {
    fixture();
    vi.mocked(fetch).mockRejectedValueOnce(new Error("timeout"));
    await expect(reviewWeeklyStyle(feed, output)).rejects.toThrow("timeout");
    expect(existsSync(output)).toBe(false);
    const fresh = join(dir, "fresh");
    git(dir, "clone", "--depth=1", "file://" + remote, fresh);
    expect(await reviewWeeklyStyle(fresh, output)).toBe("skipped");
    git(fresh, "rm", path);
    git(fresh, "commit", "-m", "test removal");
    git(fresh, "push", "origin", "HEAD:daily-content");
    expect(await reviewWeeklyStyle(fresh, output)).toBe("skipped");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("fails closed if the remote cannot confirm the reservation", async () => {
    fixture();
    git(
      feed,
      "remote",
      "set-url",
      "--push",
      "origin",
      join(dir, "missing.git"),
    );
    await expect(reviewWeeklyStyle(feed, output)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not reserve inside a parent repository when the feed checkout is absent", async () => {
    fixture();
    const subdir = join(feed, "empty-checkout");
    mkdirSync(subdir);
    expect(await reviewWeeklyStyle(subdir, output)).toBe("skipped");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("retains a valid reply with incomplete price details and reports unknown cost", async () => {
    fixture();
    const body = await reply().json();
    delete body.usage.prompt_tokens_details.cache_write_tokens;
    vi.mocked(fetch).mockResolvedValueOnce(Response.json(body));
    expect(await reviewWeeklyStyle(feed, output)).toBe("ready");
    expect(styleCost(body.usage)).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("uses the current Berlin weekday, including a five-Wednesday month and a new year", async () => {
    fixture();
    for (const d of [2, 9, 16, 23, 30]) {
      vi.setSystemTime(new Date(Date.UTC(2026, 11, d - 1, 23, 10)));
      const file = output + d;
      expect(await reviewWeeklyStyle(feed, file)).toBe("ready");
      expect(await reviewWeeklyStyle(feed, file)).toBe("skipped");
      vi.setSystemTime(new Date(Date.UTC(2026, 11, d, 23, 10)));
      expect(await reviewWeeklyStyle(feed, file)).toBe("skipped");
    }
    expect(fetch).toHaveBeenCalledTimes(5);
    vi.setSystemTime(new Date("2027-01-06T09:17:00Z"));
    expect(await reviewWeeklyStyle(feed, output)).toBe("ready");
    expect(fetch).toHaveBeenCalledTimes(6);
  });
  it("takes no slot without eligible data or if a UTF-8 request could exceed a dollar", async () => {
    expect(astraBody([])).toBeUndefined();
    vi.mocked(collectStyleSamples).mockReturnValue([
      { ...sample, before: "读".repeat(13000) },
    ]);
    expect(await reviewWeeklyStyle(feed, output)).toBe("skipped");
    expect(fetch).not.toHaveBeenCalled();
    const body = astraBody([sample])!;
    expect(
      ((Buffer.byteLength(body) + 2048) * 20 +
        JSON.parse(body).max_completion_tokens * 40) *
        5,
    ).toBeLessThanOrEqual(5_000_000);
    expect(
      styleCost({
        prompt_tokens: 120,
        completion_tokens: 27,
        prompt_tokens_details: { cached_tokens: 10, cache_write_tokens: 100 },
      }),
    ).toBeCloseTo(0.002164, 8);
    expect(
      styleCost({ prompt_tokens: 120, completion_tokens: 27 }),
    ).toBeUndefined();
  });
  it("does not allow routing daily generation or review to the weekly model", () => {
    for (const k of ["DAILY_OPENAI_MODEL", "DAILY_OPENAI_REVIEW_MODEL"]) {
      vi.stubEnv(k, "gpt-6.3-astra");
      expect(() => new DailyModel(dir)).toThrow(/weekly style budget/);
      vi.stubEnv(k, undefined);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it("freezes both the examples and their absence for a daily retry", async () => {
    const empty = join(dir, "empty"),
      prior = join(dir, "prior");
    expect(await styleForEdition(new DailyModel(empty), day, output)).toEqual(
      [],
    );
    writeFileSync(
      output,
      JSON.stringify({
        date: day,
        examples: [{ level: "medium", before: sample.before, after }],
      }),
    );
    expect(await styleForEdition(new DailyModel(empty), day, output)).toEqual(
      [],
    );
    const snapshot = await styleForEdition(new DailyModel(prior), day, output);
    expect(snapshot).toHaveLength(1);
    writeFileSync(output, "malformed");
    expect(await styleForEdition(new DailyModel(prior), day, output)).toEqual(
      snapshot,
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});
