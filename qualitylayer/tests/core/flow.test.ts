// The three steps every surface names, and the scaling rules that size the one flow.

import { describe, expect, test } from "bun:test"
import {
  APPROVAL_STEPS,
  FLOW_STEPS,
  flowStepOf,
  isAutonomousBuildStage,
  VERIFY_LANES,
} from "../../src/core/flow.ts"
import {
  applyOverrides,
  crossesBoundary,
  type FlowSignals,
  flowFor,
  flowLine,
  HELPER_ROLES,
  NO_SIGNALS,
  OVERRIDES,
  planReviewWhen,
  riskyPlan,
} from "../../src/core/scaling.ts"
import { parseCards } from "../helpers/cardFiles.ts"
import { cardsOfSlices, FIXTURE_CARDS } from "../helpers/fixtures.ts"

const plain = { ui: false, overrides: [] as string[] }

describe("the steps", () => {
  test("are three: Plan, Implement and Verify; the user approves at two", () => {
    expect(FLOW_STEPS.map((s) => s.label)).toEqual(["Plan", "Implement", "Verify"])
    expect(FLOW_STEPS.filter((s) => s.you !== null).map((s) => s.id)).toEqual(["plan", "verify"])
    expect(APPROVAL_STEPS).toEqual(["plan", "verify"])
    expect(FLOW_STEPS.find((s) => s.id === "implement")?.caption).toBe(
      "Agents split it into steps and build it test first.",
    )
  })

  test("a shipped build shows on Verify; an unknown or retired stage on none", () => {
    expect(flowStepOf("shipped")).toBe("verify")
    expect(flowStepOf("implement")).toBe("implement")
    expect(flowStepOf("verify")).toBe("verify")
    for (const retired of ["discuss", "research", "outline", "review"])
      expect(flowStepOf(retired)).toBeNull()
    expect(flowStepOf("capped")).toBeNull()
    expect(flowStepOf("framing")).toBeNull()
    expect(flowStepOf("abandoned")).toBeNull()
  })

  test("Verify's six lanes run in a fixed order, each with a short line and a full one", () => {
    expect(VERIFY_LANES.map((lane) => [lane.id, lane.name])).toEqual([
      ["checks", "Project checks"],
      ["scans", "Security scans"],
      ["security", "Security review"],
      ["judge", "Independent review"],
      ["second", "Second opinion"],
      ["fix", "Fix rounds"],
    ])
    for (const lane of VERIFY_LANES) {
      expect(lane.short.length).toBeGreaterThan(10)
      expect(lane.description.length).toBeGreaterThan(lane.short.length)
    }
  })
})

describe("the scaling rules", () => {
  test("a two-slice Plan is built in the session, and its independent reviewer adds the missing tests", () => {
    const plan = parseCards(FIXTURE_CARDS)
    const flow = flowFor(plain, plan)
    expect(flow).toMatchObject({
      security: false,
      combinedReview: true,
      changeSecondOpinion: false,
      splitProposal: false,
      researchHelpers: false,
    })
    expect(flowLine(flow, plan)).toBe(
      "2 slices in 2 waves, longest path 3 tasks, built in this session, the independent reviewer also adds the missing tests.",
    )
  })

  test("three code slices are built in the session too: no slice helpers, no checkpoints", () => {
    const plan = parseCards(cardsOfSlices([{}, {}, {}]))
    const flow = flowFor(plain, plan)
    expect(Object.keys(flow)).not.toContain("sliceHelpers")
    expect(Object.keys(flow)).not.toContain("checkpointSlices")
    expect(flowLine(flow, plan)).toBe(
      "3 slices in 1 wave, longest path 1 task, built in this session, the independent reviewer also adds the missing tests.",
    )
  })

  test("security runs across a trust boundary, or when the user asks; -security wins", () => {
    const plan = parseCards(FIXTURE_CARDS)
    const crossing = { ...NO_SIGNALS, trustBoundary: "network input from the local server" }
    expect(crossesBoundary("none")).toBe(false)
    expect(crossesBoundary("None: nothing crosses")).toBe(false)
    expect(crossesBoundary(null)).toBe(false)
    expect(crossesBoundary("files from users")).toBe(true)
    expect(flowFor(plain, plan, crossing).security).toBe(true)
    expect(flowFor({ ...plain, overrides: ["+security"] }, plan).security).toBe(true)
    expect(flowFor({ ...plain, overrides: ["-security"] }, plan, crossing).security).toBe(false)
    const stop = flowLine(flowFor(plain, plan, crossing), plan, crossing)
    expect(stop).toContain("security review (the Plan names a trust boundary)")
    expect(stop).not.toContain("local server")
  })

  test("the second opinion follows the Plan's risk: its Risks or a trust boundary; the overrides decide the rest", () => {
    const calm = parseCards(cardsOfSlices([{}, {}]))
    const risky = calm
    const crossing = { ...NO_SIGNALS, trustBoundary: "the team backend" }
    const migration = { ...NO_SIGNALS, risks: "A migration of the task folders." }
    expect(flowFor(plain, calm).changeSecondOpinion).toBe(false)
    expect(flowFor(plain, calm, { ...NO_SIGNALS, trustBoundary: "none" }).changeSecondOpinion).toBe(
      false,
    )
    expect(flowFor(plain, risky, migration).changeSecondOpinion).toBe(true)
    expect(flowFor(plain, calm, crossing).changeSecondOpinion).toBe(true)
    expect(flowFor(plain, null, crossing).changeSecondOpinion).toBe(true)
    // -second-opinion beats both; +second-opinion turns it on for a calm Plan.
    const off = { ...plain, overrides: ["-second-opinion"] }
    expect(flowFor(off, risky, crossing).changeSecondOpinion).toBe(false)
    expect(flowFor({ ...plain, overrides: ["+second-opinion"] }, calm).changeSecondOpinion).toBe(
      true,
    )
    // Switched off in Settings it never runs by itself, only for a task that asks for one.
    const switchedOff = { secondOpinion: false }
    expect(flowFor(plain, risky, crossing, switchedOff).changeSecondOpinion).toBe(false)
    expect(
      flowFor({ ...plain, overrides: ["+second-opinion"] }, calm, NO_SIGNALS, switchedOff)
        .changeSecondOpinion,
    ).toBe(true)
  })

  test("the flow line names the reason: a risky Plan, or just asked for", () => {
    const calm = parseCards(cardsOfSlices([{}, {}]))
    const line = (task: typeof plain, plan: typeof calm, signals = NO_SIGNALS) =>
      flowLine(flowFor(task, plan, signals), plan, signals)
    expect(line(plain, calm, { ...NO_SIGNALS, risks: "A new dependency." })).toContain(
      "second opinion (risky Plan)",
    )
    expect(line(plain, calm, { ...NO_SIGNALS, trustBoundary: "the team backend" })).toContain(
      "second opinion (risky Plan)",
    )
    const asked = line({ ...plain, overrides: ["+second-opinion"] }, calm)
    expect(asked).toContain("second opinion")
    expect(asked).not.toContain("risky Plan")
  })

  test("the Risks name the reason; a boundary counts too", () => {
    const calm = parseCards(cardsOfSlices([{}, {}]))
    const line = (signals: typeof NO_SIGNALS, change?: { off: boolean }) =>
      flowLine(flowFor(plain, calm, signals), calm, signals, change)
    const migration = { ...NO_SIGNALS, risks: "A migration of the task folders." }
    expect(riskyPlan(calm, migration)).toBe(true)
    expect(line(migration)).toContain("second opinion (risky Plan)")
    expect(line(migration, { off: false })).toContain("second opinion on the change (risky Plan)")
    // Risks that rule a migration out leave the change calm.
    const none = { ...NO_SIGNALS, risks: "No migration and no new dependency." }
    expect(riskyPlan(calm, none)).toBe(false)
    expect(flowFor(plain, calm, none).changeSecondOpinion).toBe(false)
    expect(line(none, { off: false })).toContain("no second opinion on the change (not risky)")
    // A boundary still counts.
    expect(riskyPlan(calm, { ...NO_SIGNALS, trustBoundary: "network input" })).toBe(true)
  })

  test("the Plan review: the second opinion on every Plan by default, a Sonnet review without another vendor, none when switched off", () => {
    const calm = parseCards(cardsOfSlices([{}, {}]))
    const crossing = { ...NO_SIGNALS, trustBoundary: "the team backend" }
    // Settings' default is On the Plan: Always.
    expect(flowFor(plain, calm).planReview).toBe("second-opinion")
    expect(flowFor(plain, null).planReview).toBe("second-opinion")
    // When risky: a calm Plan has none, a risky one has it.
    const risky = { secondOpinion: true, plan: "risky" as const }
    expect(flowFor(plain, calm, NO_SIGNALS, risky).planReview).toBe("none")
    expect(flowFor(plain, calm, crossing, risky).planReview).toBe("second-opinion")
    // No other vendor installed: a fresh Sonnet reviewer reads the Plan with the same lens.
    const alone = { secondOpinion: true, otherVendor: false }
    expect(flowFor(plain, calm, NO_SIGNALS, alone).planReview).toBe("sonnet")
    // Switched off, or turned off for this task, nobody reviews the Plan; asked for, it runs.
    expect(flowFor(plain, calm, NO_SIGNALS, { secondOpinion: false }).planReview).toBe("none")
    const offPlan = { ...plain, overrides: ["-second-opinion:plan"] }
    expect(flowFor(offPlan, calm).planReview).toBe("none")
    expect(flowFor({ ...plain, overrides: ["-second-opinion"] }, calm).planReview).toBe("none")
    const asked = { ...plain, overrides: ["+second-opinion:plan"] }
    expect(flowFor(asked, calm, NO_SIGNALS, { secondOpinion: false }).planReview).toBe(
      "second-opinion",
    )
  })

  test("the second opinion on the change: when risky by default, Always on request, the change overrides", () => {
    const calm = parseCards(cardsOfSlices([{}, {}]))
    expect(flowFor(plain, calm).changeSecondOpinion).toBe(false)
    expect(
      flowFor(plain, calm, NO_SIGNALS, { secondOpinion: true, change: "always" })
        .changeSecondOpinion,
    ).toBe(true)
    expect(
      flowFor({ ...plain, overrides: ["+second-opinion:change"] }, calm).changeSecondOpinion,
    ).toBe(true)
    const migration = { ...NO_SIGNALS, risks: "A migration of the task folders." }
    expect(
      flowFor({ ...plain, overrides: ["-second-opinion:change"] }, calm, migration)
        .changeSecondOpinion,
    ).toBe(false)
  })

  test("either second-opinion scope stays Off on risky work without disabling the other", () => {
    const risky = parseCards(cardsOfSlices([{}, {}]))
    const crossing = { ...NO_SIGNALS, trustBoundary: "the team backend" }
    const planOff = { secondOpinion: true, plan: "off", change: "always" } as const
    const changeOff = { secondOpinion: true, plan: "always", change: "off" } as const
    expect(flowFor(plain, risky, crossing, planOff).planReview).toBe("none")
    expect(flowFor(plain, risky, crossing, planOff).changeSecondOpinion).toBe(true)
    expect(flowFor(plain, risky, crossing, changeOff).planReview).toBe("second-opinion")
    expect(flowFor(plain, risky, crossing, changeOff).changeSecondOpinion).toBe(false)
    const bothOff = { secondOpinion: true, plan: "off", change: "off" } as const
    expect(flowFor(plain, risky, crossing, bothOff)).toMatchObject({
      planReview: "none",
      changeSecondOpinion: false,
    })
    expect(
      flowFor({ ...plain, overrides: ["+second-opinion:plan"] }, risky, crossing, bothOff),
    ).toMatchObject({ planReview: "second-opinion", changeSecondOpinion: false })
    expect(
      flowFor({ ...plain, overrides: ["+second-opinion:change"] }, risky, crossing, bothOff),
    ).toMatchObject({ planReview: "none", changeSecondOpinion: true })
  })

  test("the helpers are named for what they read; the retired build helpers have no role", () => {
    expect(HELPER_ROLES["plan-review"]).toBe("Plan review")
    for (const retired of ["cold-read", "checkpoint", "polish"])
      expect(Object.keys(HELPER_ROLES)).not.toContain(retired)
  })

  // The Plan's text: a small task is read by the agent itself (no questions); otherwise each
  // question for helpers goes to a helper (plan.md, "Read by size").
  test("blind research helpers once the Plan holds questions for helpers or an untraced area", () => {
    expect(flowFor(plain, null, NO_SIGNALS).researchHelpers).toBe(false)
    expect(flowFor(plain, null, { ...NO_SIGNALS, researchQuestions: 1 }).researchHelpers).toBe(true)
    expect(flowFor(plain, null, { ...NO_SIGNALS, untraced: true }).researchHelpers).toBe(true)
  })

  test("a Plan above eight slices or 25 tasks is proposed as several tasks", () => {
    const nine = parseCards(cardsOfSlices(Array.from({ length: 9 }, () => ({}))))
    const flow = flowFor(plain, nine)
    expect(flow.splitProposal).toBe(true)
    expect(flowLine(flow, nine)).toContain("too big for one task: propose a split")
    const eight = parseCards(cardsOfSlices(Array.from({ length: 8 }, () => ({}))))
    expect(flowFor(plain, eight).splitProposal).toBe(false)
  })

  test("the current approved one-task choice removes only its split proposal", () => {
    const nine = parseCards(cardsOfSlices(Array.from({ length: 9 }, () => ({}))))
    const kept = { ...NO_SIGNALS, oneTaskApproved: true }
    const before = flowFor(plain, nine)
    const after = flowFor(plain, nine, kept)
    expect(after).toEqual({ ...before, splitProposal: false })
    expect(flowLine(after, nine, kept)).not.toContain("propose a split")
  })
})

describe("the small change", () => {
  // The first look's three files in one area, then the Plan's own lines: about one slice, a Trust
  // boundary of none, Risky none. The first look proposed it (`profile: small`).
  const small = { ui: false, overrides: [] as string[], profile: "small" as const }
  const smallPlan: FlowSignals = {
    ...NO_SIGNALS,
    firstLookFiles: [
      "src/cli/usage-report.ts",
      "src/usage/report.ts",
      "tests/usage/report.test.ts",
    ],
    screens: [],
    plannedSlices: 1,
    trustBoundary: "none",
  }
  const one = parseCards(cardsOfSlices([{}]))
  const line = (task: typeof small, plan: typeof one | null, signals: FlowSignals) =>
    flowLine(flowFor(task, plan, signals), plan, signals, { off: false })

  test("a one-slice Plan with its bounds held is a small change: no Plan review, the same fresh reviewer", () => {
    const flow = flowFor(small, one, smallPlan)
    expect(flow).toMatchObject({ light: true, combinedReview: true, planReview: "none" })
    expect(line(small, one, smallPlan)).toBe(
      "One build step in this session, no second opinion on the change (not risky), small change: no Plan review, the independent reviewer also adds the missing tests.",
    )
    // At the Plan's gate the cards do not exist yet: the Plan's lines alone decide.
    expect(flowFor(small, null, smallPlan)).toMatchObject({ light: true, combinedReview: true })
  })

  test("only the first look's proposal or the person's +small makes it small; -small keeps it full", () => {
    expect(flowFor(plain, one, smallPlan).light).toBe(false)
    expect(flowFor({ ...plain, overrides: ["+small"] }, one, smallPlan).light).toBe(true)
    expect(flowFor({ ...small, overrides: ["-small"] }, one, smallPlan).light).toBe(false)
  })

  test("a task's own +second-opinion brings the Plan review back for a small change", () => {
    const asked = { ...small, overrides: ["+second-opinion"] }
    expect(flowFor(asked, one, smallPlan).planReview).toBe("second-opinion")
    expect(flowFor(plain, one, smallPlan).planReview).toBe("second-opinion")
  })

  test("two slices, a named boundary, risks that name a migration, a missing line or a broken first-look bound make it ordinary", () => {
    for (const signals of [
      { ...smallPlan, plannedSlices: 2 },
      { ...smallPlan, trustBoundary: "the local API" },
      { ...smallPlan, risks: "A migration of the stored tasks." },
      { ...smallPlan, plannedSlices: null },
      { ...smallPlan, trustBoundary: null },
      { ...smallPlan, untraced: true },
      { ...smallPlan, firstLookFiles: null },
      { ...smallPlan, firstLookFiles: undefined },
      { ...smallPlan, firstLookFiles: ["src/a.ts", "db/migrations/0001.sql"] },
    ] as FlowSignals[]) {
      const flow = flowFor(small, one, signals)
      expect(flow).toMatchObject({ light: false, combinedReview: true })
      expect(line(small, one, signals)).not.toContain("small change")
    }
  })

  test("screen count and artifact origin do not select the workflow depth", () => {
    const ui = { ...small, ui: true }
    const existing = [".qualitylayer/artifacts/app-model/settings.html#workflow"]
    expect(flowFor(ui, one, { ...smallPlan, screens: existing }).light).toBe(true)
    for (const screens of [[], ["artifacts/new-screen.html#panel"], [...existing, ...existing]])
      expect(flowFor(ui, one, { ...smallPlan, screens }).light).toBe(true)
  })

  test("a Plan that names no slice at all, or a negative one, is not small", () => {
    for (const plannedSlices of [0, -1])
      expect(flowFor(small, null, { ...smallPlan, plannedSlices })).toMatchObject({
        light: false,
        combinedReview: true,
      })
  })

  test("the cards' code slices confirm it: two or more make it ordinary", () => {
    const two = parseCards(cardsOfSlices([{}, {}]))
    expect(flowFor(small, two, smallPlan)).toMatchObject({ light: false, combinedReview: true })
  })

  test("the judge, the checks and the Security review are untouched: +security stays small, a trust boundary does not", () => {
    const flow = flowFor({ ...small, overrides: ["+security"] }, one, smallPlan)
    expect(flow).toMatchObject({ light: true, security: true })
    expect(flowFor(small, one, { ...smallPlan, trustBoundary: "a network input" })).toMatchObject({
      light: false,
      security: true,
    })
  })
})

describe("overrides", () => {
  test("only the vocabulary is accepted, and the last word about a rule counts", () => {
    expect(OVERRIDES).toContain("+security")
    expect(applyOverrides([], ["+security"])).toEqual({ ok: true, data: ["+security"] })
    expect(applyOverrides(["+security"], ["-security"])).toEqual({
      ok: true,
      data: ["-security"],
    })
    // The second opinion keeps its word for both, and has one for the Plan and one for the change.
    for (const word of [
      "+second-opinion",
      "-second-opinion",
      "+second-opinion:plan",
      "-second-opinion:plan",
      "+second-opinion:change",
      "-second-opinion:change",
    ])
      expect(OVERRIDES as readonly string[]).toContain(word)
    expect(applyOverrides(["-second-opinion:plan"], ["+second-opinion:plan"])).toEqual({
      ok: true,
      data: ["+second-opinion:plan"],
    })
    expect(applyOverrides(["-second-opinion:plan"], ["+second-opinion:change"])).toEqual({
      ok: true,
      data: ["-second-opinion:plan", "+second-opinion:change"],
    })
    // The way a task runs: a word for the small change and one to keep it full; the last word counts.
    expect(applyOverrides(["-small"], ["+small"])).toEqual({ ok: true, data: ["+small"] })
    // The words of retired mechanisms are no longer overrides.
    for (const retired of [
      "+checkpoint",
      "-checkpoint",
      "+checkpoint:all",
      "-ui-review",
      "-polish",
      "+cold-read",
      "-cold-read",
      "+slice-helpers",
    ])
      expect(applyOverrides([], [retired]).ok).toBe(false)
    const refused = applyOverrides([], ["+lint"])
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.message).toContain("not an override")
    expect(applyOverrides([], []).ok).toBe(false)
  })
})

describe("when Settings sends the Plan to review", () => {
  const plan = parseCards(FIXTURE_CARDS)
  const reviewed = (enabled: boolean, task = plain, signals: FlowSignals = NO_SIGNALS) =>
    flowFor(task, plan, signals, {
      secondOpinion: enabled,
      plan: planReviewWhen({ enabled }),
      change: "risky",
    }).planReview

  test("off is off, on reads a risky Plan", () => {
    expect(planReviewWhen({ enabled: false })).toBe("off")
    expect(planReviewWhen({ enabled: true })).toBe("risky")
  })

  test("a Plan without a risk is not reviewed, and the task's own words win either way", () => {
    expect(reviewed(true)).toBe("none")
    expect(reviewed(true, { ...plain, overrides: ["+second-opinion"] })).toBe("second-opinion")
    expect(reviewed(false, { ...plain, overrides: ["-second-opinion"] })).toBe("none")
  })
})

test("the agents work on their own in Implement and in Verify until it is the person's: an asked question or a recheck holds nothing", () => {
  expect(isAutonomousBuildStage("implement")).toBe(true)
  for (const mode of ["checking", "fixing", "asked", "rechecking"])
    expect(isAutonomousBuildStage("verify", mode)).toBe(true)
  expect(isAutonomousBuildStage("verify", "yours")).toBe(false)
  for (const stage of ["plan", "shipped", "chat"]) expect(isAutonomousBuildStage(stage)).toBe(false)
})
