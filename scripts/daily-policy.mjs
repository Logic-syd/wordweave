// Severity describes harm. Scope alone determines whether the sibling may run.
// A stage retry is a separate decision and never grants another request.
const isolate = /** @type {const} */ {
  level: "P1",
  scope: "slot",
  action: "isolate",
};
const quarantine = /** @type {const} */ { ...isolate, level: "P0" };
const stop = /** @type {const} */ {
  level: "P1",
  scope: "generation",
  action: "stop",
};
const freeze = /** @type {const} */ { ...stop, level: "P0", scope: "delivery" };
const repair = /** @type {const} */ {
  level: "P2",
  scope: "slot",
  action: "repair-revalidate",
};
const note = /** @type {const} */ {
  level: "P3",
  scope: "slot",
  action: "record",
};

const stalls = /** @type {const} */ {
  unchanged: isolate,
  cycle: isolate,
  "repeated-issue": isolate,
  "repair-limit": isolate,
  "source-copy": isolate,
  "needs-candidates": isolate,
  "unconfirmed-request": isolate,
  "validation-limit": isolate,
  "ambiguous-card": isolate,
  "source-review": isolate,
  "needs-evidence": isolate,
  "terminology-residual": quarantine,
  "scope-only": { level: "normal", scope: "slot", action: "hold" },
  retention: isolate,
};

export const dailyPolicy = /** @type {const} */ {
  ...stalls,
  article: isolate,
  source: isolate,
  "source-integrity": quarantine,
  replay: isolate,
  approval: quarantine,
  refusal: isolate,
  timeout: isolate,
  network: isolate,
  input_length: isolate,
  output_length: isolate,
  transient: isolate,
  authentication: stop,
  configuration: stop,
  quota: stop,
  cooldown: stop,
  cancelled: stop,
  persistence: stop,
  journal: { ...stop, level: "P0", scope: "journal" },
  credential: { ...stop, level: "P0" },
  published: freeze,
  staging: freeze,
  delivery: { ...freeze, level: "P1" },
  "local-repair": repair,
  "term-id": repair,
  "word-band": note,
  "source-note": note,
};
