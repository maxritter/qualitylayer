// The grammar of what QualityLayer writes between its markers in 02-implement.md and 03-verify.md,
// and Verify's summary (docs/artifacts/step-pages.md, "What QualityLayer writes"): a summary is the counts joined by ` · `
// and then the state in one sentence; a stage is a numbered line with its name and a few words; and
// a lane that changes changes the summary in the same refresh. One test per rule, on a task in memory.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { parseMarkers } from "../../src/core/docs/markers.ts"
import { type LaneRow, stageRows, stagesText, summaryText } from "../../src/core/pages/lanes.ts"
import { pageState } from "../../src/core/pages/state.ts"
import { parseStages } from "../helpers/stage-lines.ts"
import { planWithDoneMeans, replaceBody } from "../helpers/taskDocs.ts"
import { type TaskWorld, taskWorld } from "../helpers/taskRecords.ts"

const section = (markdown: string, name: string) =>
  parseMarkers(markdown).markers.find((m) => m.name === name)?.fallback ?? ""

/** The first line is the counts joined by ` · `, the second a sentence; returns both. */
function twoLines(summary: string): { counts: string[]; state: string } {
  const lines = summary.split("\n\n")
  expect(lines).toHaveLength(2)
  const counts = (lines[0] ?? "").split(" · ")
  expect(counts.length).toBeGreaterThanOrEqual(1)
  return { counts, state: lines[1] ?? "" }
}

/** The Plan with five Done means points, one step each. */
const FIVE_POINTS = planWithDoneMeans([
  "The binary prints its version.",
  "The help text names the flag.",
  "The environment check runs.",
  "The release notes read well.",
  "The flag is documented.",
])

const VERIFY_BLOCK = [
  "### Iteration 1",
  "",
  "**Judge:** fresh helper",
  "",
  "- [PASS] acceptance A1: the flag printed the version and exited 0",
  "- [FAIL] acceptance A2: the help text still omits the flag",
  "- [MISSING] acceptance A3: environment: the staging service is not reachable from here",
  "- [USER] acceptance A4: only the author can judge the wording",
  "- [PASS] acceptance A5: the README names the flag",
  "- [NOTE] review polish: The usage line sits above the flags, not under them.",
  "",
  "**Result:** fail",
  "",
].join("\n")

describe("the grammar helpers", () => {
  test("a summary is the counts joined by a dot, a blank line, then the state (two paragraphs in Markdown); no counts is the sentence alone", () => {
    expect(summaryText(["14 of 28 tasks", "5 of 11 slices"], "Building now.")).toBe(
      "14 of 28 tasks · 5 of 11 slices\n\nBuilding now.",
    )
    expect(summaryText([], "The build has not started.")).toBe("The build has not started.")
    expect(summaryText(["  ", ""], "Waiting.")).toBe("Waiting.")
  })

  test("the four stages read back as numbered lines with their facts, in the order Verify runs them", () => {
    const lanes: LaneRow[] = [
      { id: "checks", who: "QualityLayer itself", state: "done", result: "done · 3 checks" },
      { id: "scans", who: "QualityLayer itself", state: "done", result: "done · no findings" },
      { id: "security", who: "a fresh agent", state: "done", result: "done · 1 medium fixed" },
      { id: "judge", who: "a fresh agent", state: "running", result: "running · point 8 of 18" },
      { id: "second", who: "Codex", state: "skipped", result: "not run" },
      { id: "fix", who: "the build session", state: "waiting", result: "" },
    ]
    const text = stagesText(stageRows(lanes, { state: "waiting", result: "after a fix round" }))
    expect(text.split("\n")).toEqual([
      "1. Checks and security · 3 checks, no findings, 1 medium fixed",
      "2. Independent review · running · point 8 of 18",
      "3. Fix round · waiting",
      "4. Recheck · waiting · after a fix round",
    ])
    expect(parseStages(text).map((stage) => [stage.n, stage.name, stage.detail])).toEqual([
      [1, "Checks and security", "3 checks, no findings, 1 medium fixed"],
      [2, "Independent review", "running · point 8 of 18"],
      [3, "Fix round", "waiting"],
      [4, "Recheck", "waiting · after a fix round"],
    ])
    // A stage whose lanes all skipped says so.
    const skipped = stageRows(
      lanes.map((lane) =>
        lane.id === "judge" ? { ...lane, state: "skipped" as const, result: "not run" } : lane,
      ),
      { state: "skipped", result: "not needed" },
    )
    expect(skipped[1]?.state).toBe("skipped")
    expect(stagesText(skipped)).toContain("2. Independent review · Not needed\n")
    expect(stagesText(skipped)).toContain("4. Recheck · Not needed")
    // The reason stands with it, and a check that is switched off is never called not needed.
    const because = (result: string) =>
      stagesText(
        stageRows(
          lanes.map((lane) =>
            lane.id === "judge" ? { ...lane, state: "skipped" as const, result } : lane,
          ),
          { state: "skipped", result: "not needed" },
        ),
      )
    expect(because("not run · the change is small")).toContain(
      "2. Independent review · Not needed · the change is small\n",
    )
    expect(because("not run · off in Settings")).toContain(
      "2. Independent review · Not run · off in Settings\n",
    )
  })
})

describe("02-implement.md's summary", () => {
  test("counts the tasks, slices and checkpoints on the first line and says the state on the second", async () => {
    const w = await taskWorld()
    await w.refresh()
    const { counts, state } = twoLines(section(await w.read("02-implement.md"), "summary"))
    expect(counts[0]).toMatch(/^\d+ of \d+ tasks?$/)
    expect(counts[1]).toMatch(/^\d+ of \d+ slices?$/)
    expect(state).toMatch(/^[A-Z][^\n]*\.$/)
  })

  test("a build that is over says Built and not Building now", async () => {
    const w = await taskWorld()
    await w.refresh()
    const { state } = twoLines(section(await w.read("02-implement.md"), "summary"))
    expect(state).toMatch(/^Built\b/)
    expect(state).not.toMatch(/Building now/)
  })
})

// 03-verify.md has no Summary in the three steps (plan §3.4): Verify's summary is the page's record.
const verifySummary = async (w: TaskWorld) =>
  (await pageState(w.ctx, w.task)).records?.verifySummary ?? ""

describe("Verify's summary", () => {
  test("is the state alone before any point is judged, then the counts and the state", async () => {
    const w = await taskWorld()
    await w.refresh()
    expect(await verifySummary(w)).not.toContain("\n")
    await w.ctx.fs.writeFile(
      w.path("01-plan.md"),
      replaceBody(await w.read("01-plan.md"), FIVE_POINTS),
    )
    await w.ctx.fs.writeFile(
      w.path("agents/03-verify.md"),
      appendToSection(await w.read("agents/03-verify.md"), "Verification", VERIFY_BLOCK),
    )
    // Until QualityLayer counts the round the judge is still at work: no points are proven yet.
    await w.refresh()
    expect(await verifySummary(w)).not.toContain("Done means proven")
    w.task.iterations = 1
    await w.refresh()
    const { counts, state } = twoLines(await verifySummary(w))
    expect(counts[0]).toBe("2 of 5 Done means proven")
    expect(state).toMatch(/\.$/)
  })

  test("a lane that changes changes the summary in the same refresh", async () => {
    const w = await taskWorld()
    await w.refresh()
    const before = await verifySummary(w)
    const checksLane = async () =>
      (await pageState(w.ctx, w.task)).records?.lanes.find((l) => l.id === "checks")
    expect((await checksLane())?.state).not.toBe("done")
    await w.ctx.fs.writeFile(
      join(w.task.runtimeDir, "checks.json"),
      JSON.stringify([
        { scope: "all", command: "bun run lint", exit: 0, revision: "3f2a1c9", at: 1, ran: true },
      ]),
    )
    await w.refresh()
    const after = await verifySummary(w)
    expect((await checksLane())?.state).toBe("done")
    expect(after).not.toBe(before)

    // A failing project check: the lane fails and the summary names it, both from one refresh.
    await w.ctx.fs.writeFile(
      join(w.task.runtimeDir, "checks.json"),
      JSON.stringify([
        { scope: "all", command: "bun run lint", exit: 1, revision: "3f2a1c9", at: 2, ran: true },
      ]),
    )
    await w.refresh()
    const failed = await w.read("03-verify.md")
    expect((await checksLane())?.state).toBe("fail")
    expect(await verifySummary(w)).toContain("Project checks failed")
    expect(parseStages(section(failed, "stages"))[0]?.detail).toContain("failed")
  })
})

describe("the lanes behind the stage lines", () => {
  test("a refresh in Verify keeps the lanes the board draws, in run order, beside the people's file", async () => {
    const w = await taskWorld()
    await w.refresh()
    const { readVerifyLanes } = await import("../../src/core/pages/record.ts")
    const record = await readVerifyLanes(w.ctx, w.task.runtimeDir)
    expect(record?.lanes.map((lane) => lane.id)).toEqual([
      "checks",
      "scans",
      "security",
      "judge",
      "second",
      "fix",
    ])
    // The people's file holds only the stage lines; who runs each check is the record.
    expect(await w.read("03-verify.md")).not.toContain("ql:lanes")
  })
})
