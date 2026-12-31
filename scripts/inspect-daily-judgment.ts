// Q67: inspect offline responses only. No provider, budget or journal access.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { calibration } from "../tests/fixtures/daily-judgment";
import { blindInput, measure } from "./daily-judgment-eval";

const [arm, action, dir, ...extra] = process.argv.slice(2);
if ((arm !== "direct" && arm !== "facts") || extra.length)
  throw new Error(
    "Expected direct or facts, then initial, final or score <dir>.",
  );
if (action === "score" && dir) {
  const load = (phase: "initial" | "final") => {
    const read = (suffix: string) =>
      JSON.parse(
        readFileSync(join(dir, arm + "." + phase + suffix + ".json"), "utf8"),
      );
    if (
      JSON.stringify(read("")) !==
      JSON.stringify(blindInput(calibration, arm, phase))
    )
      throw new Error("Different calibration request.");
    return [read(".1"), read(".2"), read(".3")];
  };
  const scores = measure(calibration, arm, load("initial"), load("final"));
  console.log(
    JSON.stringify(
      {
        reference: scores.filter((row) => !row.provisional),
        provisional: scores.filter((row) => row.provisional),
      },
      null,
      2,
    ),
  );
} else if ((action === "initial" || action === "final") && !dir) {
  console.log(JSON.stringify(blindInput(calibration, arm, action)));
} else throw new Error("Expected initial, final or score <dir>.");
