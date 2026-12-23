// What the demo shows at each stop: the drawn page, its rows and its facts, the code beside it, and the one
// request it carries out. The website, the tour, the docs and the pictures all open these moments.

import { describe, expect, test } from "bun:test"
import { isVerificationScreens } from "../../src/core/review/screen-evidence.ts"
import { createDemoApi } from "../../src/ui/demo/api.ts"
import { asksForCap, REDRAW_MS } from "../../src/ui/demo/cap-request.ts"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import { BUG_TASK } from "../../src/ui/demo/items.ts"
import { isDemoPage } from "../../src/ui/demo/pages/index.ts"
import { MOMENT_IDS, type Moment } from "../../src/ui/demo/task/moments.ts"
import { DONE_MEANS } from "../../src/ui/demo/task/story-data.ts"

const at = (moment: Moment) => createDemoApi(() => {}, "plan", {}, moment)
const taskAt = (moment: Moment) => at(moment).api.task(DEMO_TASK_ID)

const PLAN_PAGE: Moment[] = ["plan-findings", "plan-approve", "plan-capped", "plan-light"]
const NO_PAGE: Moment[] = [
  "plan-reading",
  "plan-q",
  "plan-choices",
  "plan-work",
  "plan-quiet",
  "plan-decide",
]
const RESULT: Moment[] = [
  "verify",
  "verify-rechecking",
  "verify-outside",
  "verify-light-ready",
  "approved-opening",
  "approved",
  "approved-recheck",
  "pr-open",
  "pr-threads",
  "pr-merged",
]

describe("the billing task's stops", () => {
  test.each(PLAN_PAGE)("%s shows the drawn Plan", async (moment) => {
    const { stops } = await taskAt(moment)
    expect(isDemoPage(stops?.plan?.page?.revision ?? "")).toBe(true)
    expect(stops?.verify).toBeUndefined()
  })

  test.each(NO_PAGE)("%s has no page and no rows yet", async (moment) => {
    const { stops } = await taskAt(moment)
    expect(stops?.plan?.page ?? null).toBeNull()
    expect(stops?.plan?.proof).toEqual([])
  })

  test.each(RESULT)("%s shows the result with its facts", async (moment) => {
    const stop = (await taskAt(moment)).stops?.verify
    expect(stop?.page?.revision).toEndWith("/verify")
    expect(stop?.facts).not.toBeNull()
    expect(stop?.state).toBe(moment.startsWith("verify") ? "open" : "decided")
  })

  test("the rows are the six results of the Plan, all proven once Verify is the person's", async () => {
    const planned = (await taskAt("plan-capped")).stops?.plan?.proof ?? []
    const proven = (await taskAt("verify")).stops?.verify?.proof ?? []
    expect(planned.map((row) => row.title)).toEqual(DONE_MEANS.map((point) => point.text))
    expect(proven.map((row) => row.title)).toEqual(planned.map((row) => row.title))
    expect(planned.every((row) => row.state === "planned" && row.evidence.length === 0)).toBe(true)
    expect(proven.map((row) => row.state)).toEqual(Array(6).fill("proven"))
    expect(proven.every((row) => row.evidence.length > 0)).toBe(true)
  })

  test("every recorded proof opens: a picture for a screen, the run's own output for a test", async () => {
    for (const moment of ["verify", "verify-light-ready"] as const) {
      const { api } = at(moment)
      const rows = (await api.task(DEMO_TASK_ID)).stops?.verify?.proof ?? []
      for (const { kind, file } of rows.flatMap((row) => row.evidence)) {
        const found = await api.evidence(DEMO_TASK_ID, file.replace(/^evidence\//, ""))
        if (kind === "picture") expect(found).toMatchObject({ kind: "image", type: "image/webp" })
        else expect(found.kind === "text" && found.text).not.toContain("the demo runs no scenario")
      }
    }
  })

  test("the recorded screens read as the server's records do, each beside its design", async () => {
    const { api } = at("verify")
    const recorded = await (
      api as unknown as { verificationScreens: (id: string) => Promise<unknown> }
    ).verificationScreens(DEMO_TASK_ID)
    expect(isVerificationScreens(recorded)).toBe(true)
    const walk = await (
      api as unknown as { walkthrough: (id: string) => Promise<{ screens?: { built?: string }[] }> }
    ).walkthrough(DEMO_TASK_ID)
    expect(walk.screens?.map((screen) => screen.built?.slice(0, 15))).toEqual([
      "data:image/webp",
      "data:image/webp",
    ])
  })

  test("there is no code before the first step, 27 files while building and 61 at the end", async () => {
    const files = async (moment: Moment) =>
      (await at(moment).api.changes(DEMO_TASK_ID)).files.length
    for (const moment of ["plan-q", "plan-approve", "impl-start"] as const)
      expect(await files(moment)).toBe(0)
    expect(await files("now")).toBe(27)
    expect(await files("verify")).toBe(61)
    expect(await files("verify-light-ready")).toBe(4)
  })

  test("after the approval nothing works on the task any more", async () => {
    for (const moment of ["approved", "pr-open", "pr-merged"] as const) {
      const task = await taskAt(moment)
      expect(task.stage).toBe("shipped")
      expect(Date.now() - (task.session?.heartbeat ?? 0)).toBeGreaterThan(5 * 60_000)
    }
  })

  test("no moment carries a time from another year", async () => {
    const year = 365 * 86_400_000
    for (const moment of MOMENT_IDS)
      for (const [, digits] of JSON.stringify(await taskAt(moment)).matchAll(/:(1\d{12})\b/g))
        expect(Math.abs(Date.now() - Number(digits))).toBeLessThan(year)
  })
})

describe("a cap on the extra", () => {
  test("the words that ask for it", () => {
    expect(asksForCap("Put a cap on the extra.")).toBe(true)
    expect(asksForCap("Keep the capital letters.")).toBe(false)
  })

  test("Request changes draws the page again, keeps the earlier one and waits once more", async () => {
    const { api } = at("plan-approve")
    const before = await api.task(DEMO_TASK_ID)
    expect(before.stops?.plan?.page?.compare).toBeFalsy()
    await api.gate(DEMO_TASK_ID, "changes", "Put a cap on the extra.", before.gate?.id)
    await Bun.sleep(REDRAW_MS + 100)
    const after = await api.task(DEMO_TASK_ID)
    expect(after.stops?.plan?.page).toMatchObject({
      revision: "usage-billing/plan-capped",
      compare: true,
    })
    expect(after.gate?.decision).toBe("pending")
  })
})

describe("the bug on the Bugfix factory's stages", () => {
  type State = "bug" | "bug-cause" | "bug-fix" | "bug-verify"
  const pages = (state: State) => createDemoApi(() => {}, "plan", { state }).api.task(BUG_TASK)

  test("each stage has the pages read so far, and only Verify has facts", async () => {
    const read = async (state: State) =>
      Object.entries((await pages(state)).stops ?? {})
        .filter(([, stop]) => stop.page)
        .map(([id]) => id)
    expect(await read("bug")).toEqual(["reproduce"])
    expect(await read("bug-cause")).toEqual(["reproduce", "root-cause"])
    expect(await read("bug-fix")).toEqual(["reproduce", "root-cause"])
    expect(await read("bug-verify")).toEqual(["reproduce", "root-cause", "verify"])
    expect((await pages("bug-verify")).stops?.verify?.facts?.words).toStartWith("3 of 3 proven")
  })

  test("nothing is decided before the person has read the reproduction", async () => {
    expect((await pages("bug")).answeredQuestions ?? []).toEqual([])
    expect((await pages("bug-cause")).answeredQuestions).toHaveLength(1)
  })
})
