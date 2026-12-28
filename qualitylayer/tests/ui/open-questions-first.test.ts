// Home and the sidebar say the same about a task's open questions and about a task nobody works on:
// questions stand first until they are answered, whatever is known of the agent that asked.

import { describe, expect, test } from "bun:test"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import type { TaskSummary } from "../../src/ui/api.ts"
import { needsRow } from "../../src/ui/home-rows.ts"
import { forYouIn } from "../../src/ui/model.ts"
import { askWords } from "../../src/ui/shell/ask-words.ts"
import { shellGroups } from "../../src/ui/shell/model.ts"
import { rowLook } from "../../src/ui/sidebar/row-look.ts"
import { pendingGate, summary } from "../helpers/uiFixtures.ts"

const MIN = 60_000
const NOW = 1_800_000_000_000

type Signals = NonNullable<NonNullable<TaskSummary["live"]>["signals"]>

/** An agent QualityLayer cannot name: it only ran the CLI, `ago` milliseconds before now. */
const unnamed = (ago: number, patch: Partial<Signals> = {}): Signals =>
  ({
    agent: null,
    session: "s1",
    hook: null,
    tool: null,
    transcript: null,
    cli: { at: NOW - ago, command: "question ask" },
    question: null,
    process: "alive",
    end: null,
    agents: [],
    ...patch,
  }) as unknown as Signals

const planning = (signals: Signals | null, openItems: number): TaskSummary =>
  summary({
    id: "p~plan",
    title: "Download invoices",
    stage: "plan",
    session: null,
    created: NOW - 10 * MIN,
    openItems,
    live: { signals, progress: null, needs: [], refusal: null, question: null },
  })

function both(task: TaskSummary) {
  const { items } = forYouIn({ tasks: [task], project: "", agent: "", now: NOW })
  const [item] = items
  const groups = shellGroups([task], "", "", NOW)
  const group = (["you", "running", "idle"] as const).find((name) => groups[name].length > 0)
  if (group === undefined) throw new Error("in no group")
  return {
    home: item && needsRow(item, { now: NOW, building: false }),
    group,
    side: rowLook({ task, group, interaction: true, now: NOW, runs: [] }),
  }
}

describe("open questions stand first in Home and the sidebar", () => {
  const cases: [string, Signals | null][] = [
    ["an agent without a name", unnamed(1_000)],
    ["one that has been quiet", unnamed(4 * MIN)],
    ["one that ended", unnamed(4 * MIN, { process: "gone" })],
    ["a named one that ended", unnamed(4 * MIN, { agent: "codex", process: "gone" })],
    ["no agent at all", null],
  ]
  for (const [who, signals] of cases)
    test(who, () => {
      const { home, group, side } = both(planning(signals, 2))
      expect(home).toMatchObject({ move: "Answer 2 questions", tone: "you" })
      expect(group).toBe("you")
      expect(side).toMatchObject({ sub: "2 questions", mark: "you", tone: "amb" })
      expect(side.state).toBe("waits-for-you")
    })
})

test("the list and the task's first row say the same number at an approval", () => {
  const task: TaskSummary = {
    ...planning(unnamed(1_000), 0),
    action: "review" as const,
    gate: pendingGate("01-plan.md"),
    questionsOpen: 2,
  }
  expect(both(task).side.sub).toBe("2 questions")
  const attention = resolveTaskAttention(task, NOW)
  if (attention === null) throw new Error("nothing is asked")
  const reads = { viewed: "plan", stage: null, approving: true }
  expect(askWords(attention, reads, [])?.words).toBe("2 questions for you")
})

test("answered questions give the row back to the agent's own state", () => {
  const { home, group, side } = both(planning(unnamed(4 * MIN), 0))
  expect(home).toBeUndefined()
  expect(group).toBe("running")
  expect(side.sub).toBe("Quiet 4 min")
})

test("a task no agent ever worked on stands under No agent in both, and counts for nobody", () => {
  const { home, group, side } = both(planning(null, 0))
  expect(home).toBeUndefined()
  expect(group).toBe("idle")
  expect(side).toMatchObject({ sub: "No agent is attached", mark: "open", live: null })
})

test("an approval that waits stays under Needs you with no agent attached", () => {
  const task = { ...planning(null, 0), action: "review" as const, gate: pendingGate("01-plan.md") }
  const { home, group } = both(task)
  expect(home).toMatchObject({ move: "Review the Plan", tone: "you" })
  expect(group).toBe("you")
})
