// What the task's two rows say and give up when they get narrow: the steps that fold, the facts that stay,
// the request in its words, and the factory a task runs on.

import { describe, expect, test } from "bun:test"
import type { TaskAttention } from "../../src/interaction/contracts.ts"
import type { StageTab } from "../../src/ui/model.ts"
import { askWords } from "../../src/ui/shell/ask-words.ts"
import {
  byWeight,
  countThatFits,
  factWords,
  REST,
  restLabel,
} from "../../src/ui/shell/bar-facts.ts"
import { fitsWhole, foldSteps, LINK, wholeRow } from "../../src/ui/shell/bar-fold.ts"
import { factoryFacts, ownValues } from "../../src/ui/shell/factory-facts.ts"
import { detail } from "../helpers/uiFixtures.ts"

const TONES = ["done", "done", "done", "live", "todo", "todo", "todo"] as const
const steps = TONES.map((tone) => ({ tone }))
const widths = steps.map(() => 100)
const WHOLE = 7 * 100 + 6 * LINK
const row = (current: number, room: number, of: Parameters<typeof foldSteps>[0] = steps) =>
  foldSteps(of, widths, current, room).map(({ from, to, words }) => words ?? `${from}-${to}`)

describe("the steps that do not fit", () => {
  test("none folds while there is room for every name", () => {
    expect(fitsWhole(widths, WHOLE)).toBe(true)
    expect(fitsWhole(widths, WHOLE - 1)).toBe(false)
    expect(wholeRow(steps)).toHaveLength(7)
    expect(row(3, WHOLE)).toEqual(["0-0", "1-1", "2-2", "3-3", "4-4", "5-5", "6-6"])
  })

  test("finished steps before the open one give way first, then the last of those still to come", () => {
    expect(row(3, 620)).toEqual(["3 done", "3-3", "4-4", "5-5", "6-6"])
    expect(row(3, 420)).toEqual(["3 done", "3-3", "3 more"])
  })

  test("the open step and one that runs, waits or failed keep their names however narrow it is", () => {
    expect(row(0, 0)).toEqual(["0-0", "2 done", "3-3", "3 more"])
    const waits = [{ tone: "done" }, { tone: "bad" }, { tone: "you" }, { tone: "todo" }] as const
    expect(row(3, 0, waits)).toEqual(["1 done", "1-1", "2-2", "3-3"])
  })

  test("a step nobody needed folds with the finished ones, and one fold alone gives its name back", () => {
    const skipped = [{ tone: "done" }, { tone: "todo", skipped: true }, { tone: "live" }] as const
    expect(row(2, 230, skipped)).toEqual(["2 done", "2-2"])
    expect(row(1, 222, [{ tone: "done" }, { tone: "live" }])).toEqual(["0-0", "1-1"])
  })
})

describe("the facts", () => {
  test("a problem stands first; the others keep their order", () => {
    const facts = [
      { key: "a" },
      { key: "b", tone: "warn" },
      { key: "c" },
      { key: "d", tone: "bad" },
    ]
    expect(
      byWeight(facts as { key: string; tone?: "bad" | "warn" }[]).map(({ key }) => key),
    ).toEqual(["d", "b", "a", "c"])
  })

  test("as many stand as fit beside the button for the rest, which the last one does not need", () => {
    expect(countThatFits([100, 100, 100], 300)).toBe(3)
    expect(countThatFits([100, 100, 100], 299)).toBe(2)
    expect(countThatFits([100, 100, 100], 200 + REST - 1)).toBe(1)
    expect(countThatFits([100], 40)).toBe(0)
  })

  test("the button for the rest counts them, or says Details where none stands", () => {
    expect(restLabel(2, 1)).toEqual({ words: "+1", name: "1 more fact" })
    expect(restLabel(1, 3)).toEqual({ words: "+3", name: "3 more facts" })
    expect(restLabel(0, 3).words).toBe("Details")
    expect(factWords({ strong: "4 of 6", words: "proven" })).toBe("4 of 6 proven")
    expect(factWords({ words: "Read only" })).toBe("Read only")
  })
})

describe("the request beside the task's name", () => {
  const tab = (step: string, label: string, stageId?: string) =>
    ({ key: step, step, label, stageId }) as unknown as StageTab
  const tabs = [tab("plan", "Plan"), tab("implement", "Implement"), tab("verify", "Verify")]
  const ask = (over: Partial<TaskAttention>): TaskAttention => ({
    kind: "questions",
    summary: "2 questions waiting",
    actionLabel: "Answer",
    target: { surface: "step", step: "plan" },
    since: 1,
    ...over,
  })
  const elsewhere = { viewed: "implement", stage: null, approving: false }

  test("questions, a permission and a stopped agent each say what they want in a few words", () => {
    expect(askWords(ask({}), elsewhere, tabs)).toEqual({
      words: "2 questions for you",
      short: "2 questions",
      action: "Answer",
      tone: "amber",
    })
    // Asked in the agent's own window, the row says where and only shows them.
    expect(askWords(ask({}), { ...elsewhere, askedIn: "Codex" }, tabs)).toMatchObject({
      words: expect.stringMatching(/questions? in Codex$/),
      action: "Show",
    })
    expect(askWords(ask({ summary: "Question waiting" }), elsewhere, tabs)?.words).toBe(
      "A question for you",
    )
    const permission = ask({
      kind: "permission",
      summary: "Permission · Running gh pr create --fill",
      actionLabel: "Open terminal",
    })
    expect(askWords(permission, elsewhere, tabs)).toMatchObject({
      words: "Asks to run gh pr create --fill",
      short: "Permission",
    })
    const stopped = ask({ kind: "session-stalled", summary: "Claude Code stopped" })
    expect(askWords(stopped, elsewhere, tabs)?.tone).toBe("danger")
  })

  test("a step that waits for a decision leads there, and says nothing twice on its own page", () => {
    const verify = ask({
      kind: "verify-approval",
      summary: "Result ready",
      target: { surface: "change-review" },
    })
    expect(askWords(verify, elsewhere, tabs)).toMatchObject({
      words: "Verify waits for you",
      action: "Open Verify",
    })
    expect(askWords(verify, { ...elsewhere, viewed: "verify" }, tabs)).toBeNull()
  })

  test("a factory's own stage is named by its tab, and is decided on its own page", () => {
    const own = [...tabs, tab("implement", "Reproduce", "reproduce")]
    const gate = ask({
      kind: "factory-gate",
      target: {
        surface: "factory-stage",
        stageId: "reproduce",
        attemptId: "a1",
      } as TaskAttention["target"],
    })
    expect(askWords(gate, elsewhere, own)?.action).toBe("Open Reproduce")
    expect(askWords(gate, { ...elsewhere, stage: "reproduce" }, own)).toBeNull()
  })

  test("a Plan that was never written is said on its page too, without a button that leads nowhere", () => {
    const missing = ask({ kind: "plan-unwritten", summary: "No Plan was written" })
    expect(askWords(missing, { ...elsewhere, viewed: "plan" }, tabs)).toMatchObject({
      words: "No Plan was written",
      action: null,
    })
  })
})

describe("the factory in the menu", () => {
  test("Standard is named alone, a repository's own with its stages, and none is Classic", () => {
    const of = (patch: object) => factoryFacts(detail(patch))
    expect(of({ factoryId: "ql/standard", stageCount: 3 })).toMatchObject({
      note: "Standard",
      about: "Built-in · 3 stages",
    })
    expect(of({ factoryId: "delivery", displayName: "Delivery", stageCount: 1 })).toMatchObject({
      note: "Delivery, 1 stage",
      about: "Repository · 1 stage",
    })
    expect(of({ isClassic: true })).toMatchObject({ name: "Classic", classic: true })
  })

  test("only values the person set for this run are listed", () => {
    const factoryRun = {
      parameters: {
        limit: { origin: "task", value: 5 },
        mode: { origin: "factory", value: "fast" },
      },
      pinnedSpec: { parameters: { limit: { label: "Rounds" } } },
    }
    expect(ownValues(detail({ factoryRun } as never))).toEqual([
      { key: "limit", label: "Rounds", value: "5" },
    ])
  })
})
