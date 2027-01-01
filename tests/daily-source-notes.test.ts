import { sourceCue } from "../scripts/daily-source-cues";
import { editorialSample } from "../scripts/weekly-editor";
import { auditReadingWindow } from "../scripts/weekly-audit";
import { digest } from "../scripts/daily-queue";
import { runDaily } from "../scripts/prepare-daily";
import { it, expect, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { figureNoteContext } from "../scripts/daily-source-context";
import { licensedSource } from "../scripts/daily-checkpoints";
import { dailyPolicy } from "../scripts/daily-fault";
import { compactMode } from "../scripts/daily-journal";
import { reviewRequest } from "../scripts/daily-review-v9";
import { syntheticFixture, pass } from "./fixtures/daily-recovery";

const note = "(Note that this is on a logarithmic scale.)";
const text = "Lower income is associated with higher mortality. " + note;
const root: string[] = [];
afterEach(() => {
  for (const dir of root.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

it("Q77 identifies a stand-alone scale note but preserves the entire claim", () => {
  const block = { id: "p0033", original: text };
  expect(figureNoteContext([block])).toMatchObject({
    data: { scaleNotes: ["p0033"] },
  });
  expect(figureNoteContext([block]).instruction).toContain("原图");
  expect(block.original).toEqual(text);
  expect(dailyPolicy["source-note"]).toMatchObject({
    level: "P3",
    action: "record",
  });
});

it.each([
  note,
  "The scale changes the estimate.",
  "See the chart below. " + note,
  text + " But see the next curve.",
  "Risk increased. (Note that this is on a logarithmic scale and excludes floods.)",
])(
  "Q77 does not treat an unbound or substantive statement as a caption %s",
  (original) => {
    expect(figureNoteContext([{ id: "p0033", original }])).toEqual({
      instruction: "",
      data: {},
    });
  },
);

it("Q77 binds the note to the full three-level review, never overrides refusals or low scores", () => {
  const dir = mkdtempSync(join(tmpdir(), "source-note-"));
  root.push(dir);
  const f = syntheticFixture(dir, { number: 33, text });
  const { source, versions } = f.article("1");
  const req = reviewRequest(
    { source: licensedSource(source), date: f.date, slot: "1" },
    versions,
    [],
    compactMode,
  );
  expect(req.data).toMatchObject({ scaleNotes: ["p0033"] });
  expect(req.data.paragraphs[32].source).toBe(text);
  expect(req.instruction).toContain("source_missing");
  const receipt = { ...f.journal.calls[0], stage: req.stage };
  const rejected = {
    ...pass,
    approved: false,
    learningValue: 3,
    issues: [
      {
        basis: "source",
        term: null,
        reason: "The claim needs the missing series.",
        locations: [
          {
            kind: "source_missing",
            field: null,
            target: "S.p0033",
            references: ["S.p0034"],
          },
        ],
      },
    ],
  };
  const record = req.record(rejected, receipt);
  expect(req.read(record, receipt).decision).toBe("source-review");
  expect(() => req.read({ ...record, request: "stale" }, receipt)).toThrow();
  expect(() => req.record({ ...pass, learningValue: 3 }, receipt)).toThrow();
  expect(req.read(req.record(pass, receipt), receipt).decision).toBe(
    "approved",
  );
});

it("Q77 rejects an already queued broken list before the first billable chunk", async () => {
  const dir = mkdtempSync(join(tmpdir(), "source-preflight-"));
  root.push(dir);
  const f = syntheticFixture(dir, {
    number: 34,
    text: "Use the following tools to organize discussion. Each tool serves a different purpose.",
  });
  const fetch = vi.fn().mockRejectedValue(new Error("No live calls"));
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("OPENAI_API_KEY", "synthetic-mock-key-no-network");
  try {
    await expect(
      runDaily({
        ...f,
        articleCount: 1,
        prepareOnly: true,
        start: true,
        reviewProtocol: compactMode,
      }),
    ).rejects.toThrow("missing-list");
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

it("Q77 checks the next seven actual dates across batches, isolates missing slots and never reads reserves as published slots", () => {
  const dir = mkdtempSync(join(tmpdir(), "source-calendar-"));
  root.push(dir);
  const fixture = syntheticFixture(dir, { number: 33, text });
  const first = JSON.parse(readFileSync(fixture.sourcePath, "utf8"));
  const path = join(fixture.output, "sources", "2027-01-01.json");
  const second = {
    ...first.general,
    attribution: {
      ...first.general.attribution,
      title: "New report",
      url: "https://ourworldindata.org/new-report",
    },
    markdown: first.general.markdown + "\n\nUse the following tools.",
  };
  second.sha256 = digest(JSON.stringify([second.attribution, second.markdown]));
  writeFileSync(
    path,
    JSON.stringify({ date: "2027-01-01", week: "2026-12-30", general: second }),
  );
  const { rows } = auditReadingWindow(fixture.output, fixture.date);
  expect(rows).toHaveLength(14);
  expect(rows[0]).toMatchObject({
    date: fixture.date,
    section: "tech",
    status: "ok",
    scaleNotes: ["p0033"],
  });
  expect(rows[2]).toMatchObject({
    date: "2026-12-27",
    status: "invalid",
    reason: "missing",
  });
  expect(rows[12]).toMatchObject({
    date: "2027-01-01",
    section: "tech",
    status: "invalid",
  });
  expect(rows[13]).toMatchObject({
    date: "2027-01-01",
    section: "general",
    reason: "missing-list",
  });
});

it("Q84 stops an omitted end-of-article sidebar before the first billable chunk", async () => {
  const dir = mkdtempSync(join(tmpdir(), "source-sidebar-"));
  root.push(dir);
  const f = syntheticFixture(dir, {
    number: 5,
    text: "In the box at the end of this article I discuss the debate over measurements in more detail.",
  });
  const fetch = vi.fn().mockRejectedValue(new Error("No live calls"));
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("OPENAI_API_KEY", "synthetic-mock-key-no-network");
  try {
    await expect(
      runDaily({
        ...f,
        articleCount: 1,
        prepareOnly: true,
        start: true,
        reviewProtocol: compactMode,
      }),
    ).rejects.toThrow("missing-sidebar");
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

// OWID, Hannah Ritchie and Pablo Rosado, CC BY 4.0. See the reviewed passages in daily-source-cues.
const observations = [
  // © Open Source Guides authors, CC BY 4.0, https://opensource.guide/starting-a-project/
  [
    "An open source license guarantees that others can use, copy, modify, and contribute back to your project without repercussions.",
    "An open source license grants permissions subject to the license terms.",
  ],
  [
    "If the project cost money to use, anyone could legally make a copy and use the free version instead.",
    "Some open source projects charge a fee.",
  ],
  [
    "oil crops such as soybean and palm oil (which are grown in the US, Brazil, and Indonesia).",
    "oil crops such as soybean and oil palm (which are grown in the US, Brazil, and Indonesia).",
  ],
  [
    "So if a country’s material footprint is 60 million tonnes, it extracts 60 million tonnes of “stuff” per year.",
    "A country's material footprint is not necessarily the amount it extracts.",
  ],
] as const;

it.each(observations)(
  "Q88 checks a reviewed passage before any paid request and releases corrected text: %s",
  async (text, fixed) => {
    const dir = mkdtempSync(join(tmpdir(), "source-claim-"));
    root.push(dir);
    const f = syntheticFixture(dir, {
      number: 5,
      text: "The study examines " + text,
    });
    const network = vi.fn().mockRejectedValue(new Error("No live calls"));
    vi.stubGlobal("fetch", network);
    vi.stubEnv("OPENAI_API_KEY", "synthetic-mock-key-no-network");
    try {
      await expect(
        runDaily({
          ...f,
          articleCount: 1,
          prepareOnly: true,
          start: true,
          reviewProtocol: "review-v9-compact-v2",
        }),
      ).rejects.toThrow("questioned-passage");
      expect(network).not.toHaveBeenCalled();
      expect(sourceCue(fixed)).toBeUndefined();
      expect(
        sourceCue(
          "An introduction.\n\n" +
            text.replaceAll(" ", "   ").replaceAll("’", "'"),
        ),
      ).toBe("questioned-passage");
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  },
);

it("Q88 shows the weekly editor a complete unobserved classification outside the old three slices at the same size limit", () => {
  const padding = "The group examined the report. ".repeat(38);
  const claim = "Some food crops such as corn are grown for fuel.";
  const source = padding + "\n\n" + claim + "\n\n" + padding.repeat(4);
  const excerpt = editorialSample(source);
  expect(excerpt).toContain(claim);
  expect(excerpt.length).toBeLessThanOrEqual(400);
  expect(source).toContain(excerpt);
  const plain = padding.repeat(6);
  const mid = Math.floor(plain.length / 2);
  expect(editorialSample(plain)).toBe(plain.slice(mid - 200, mid + 200));
});
