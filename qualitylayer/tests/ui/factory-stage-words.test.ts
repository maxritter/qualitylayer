// What a factory's pages call things and where they lead: the names of its checks, the one line a
// result gets, the stage the track marks and a stage out of fix rounds as the person's decision.
import { describe, expect, test } from "bun:test"
import type { Task } from "../../src/core/task/store.ts"
import type {
  ComponentCheckRecord,
  FactorySpec,
  LocalRoleBinding,
  ResolvedFactoryRun,
} from "../../src/factory-contracts.ts"
import { factorySummaryOf } from "../../src/server/api-summary-factory.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import {
  bindingAgent,
  bindingProblem,
  blockName,
  roleName,
  stageRunner,
} from "../../src/ui/factory/factory-words.ts"
import { viewedFactoryStage } from "../../src/ui/model-tabs-factory.ts"
import {
  checkName,
  detailOf,
  firstSentence,
  gistOf,
  statusWords,
} from "../../src/ui/steps/factory/stage-words.ts"

const run = {
  runId: "r1",
  factoryId: "ql/bugfix",
  factoryName: "Bugfix",
  status: "waiting-human",
  executingStageId: "checks",
  executingAttemptId: "a6",
  pinnedSpec: {
    parameters: { riskyChange: { id: "riskyChange", label: "Risky change" } },
    reviews: { code: { id: "code", label: "Root-cause review" } },
    suites: { pre: { id: "pre", steps: [{ id: "regression-test", label: "Regression test" }] } },
    blueprint: {
      stageOrder: ["root-cause", "fix", "checks", "verify"],
      stages: {
        "root-cause": { id: "root-cause", surface: "plan", gates: {}, to: [] },
        fix: { id: "fix", surface: "build", gates: {}, to: [] },
        checks: {
          id: "checks",
          surface: "checks",
          gates: {},
          to: [{ stage: "fix", fact: "suite.failed" }],
        },
        verify: { id: "verify", surface: "verify", gates: {}, to: [] },
      },
    },
  },
  attempts: [
    {
      attemptId: "a6",
      stageId: "checks",
      stageLabel: "Pre-PR Checks",
      surface: "checks",
      status: "blocked-recovery",
      gates: [],
      checkRecords: [{ point: "suite", outcome: "failed" }],
      recoveryAction: { label: "Pre-PR Checks used up its 5 fix rounds" },
    },
  ],
} as unknown as ResolvedFactoryRun
const spec = run.pinnedSpec

const record = (over: Partial<ComponentCheckRecord>): ComponentCheckRecord =>
  ({
    stepId: "betterleaks",
    component: "ql/check/betterleaks",
    point: "suite",
    outcome: "passed",
    summary: "Check passed (exit 0).",
    findings: [],
    notChecked: [],
    ...over,
  }) as ComponentCheckRecord

describe("names", () => {
  test("a check goes by the factory's label, else by what it looks at", () => {
    expect(checkName(spec, { stepId: "regression-test", component: null })).toBe("Regression test")
    expect(checkName(spec, { stepId: "code", component: null })).toBe("Root-cause review")
    expect(checkName(spec, record({}))).toBe("Secrets")
    expect(checkName(spec, { stepId: "seat-audit", component: "local/seat-audit" })).toBe(
      "Seat audit",
    )
    expect(blockName("ql/plan/blast-radius-map")).toBe("Blast radius map")
    expect(roleName("security-reviewer")).toBe("Security reviewer")
  })

  test("a stage says who runs it, a role why no agent can", () => {
    const workers = { lead: { uses: "ql/builder" } } as unknown as FactorySpec["workers"]
    const runner = (id: string, worker: string) => stageRunner({ runner: id, worker }, workers)
    expect(runner("ql/local-shell", "lead")).toBe("QualityLayer, no agent")
    // The role's name, as Settings › Models says it, whatever the factory calls its worker.
    expect(runner("ql/local-cli", "lead")).toBe("Builder")
    expect(runner("ql/local-cli", "constructor")).toBe("Constructor")
    const missing = {
      status: "missing-cli",
      resolvedAgent: null,
      remediation: { targetAgent: "claude-code" },
    } as unknown as LocalRoleBinding
    expect(`${bindingAgent(missing)} is ${bindingProblem(missing)}`).toBe(
      "Claude Code is not installed or turned off",
    )
  })
})

describe("one line per result", () => {
  test("it says what was found and never repeats the result", () => {
    expect(gistOf(spec, record({}))).toBe("")
    expect(gistOf(spec, record({ summary: "1 command passed" }))).toBe("1 command passed")
    const missing = record({
      outcome: "unavailable",
      summary: "Not run",
      reason: "Betterleaks is not installed here; run qualitylayer quality setup",
    })
    expect(gistOf(spec, missing)).toBe("Betterleaks is not installed here")
    // The setup command waits in the row, one click away.
    expect(detailOf(spec, missing)).toContain("qualitylayer quality setup")
  })

  test("a check that was not needed names the switch as New task does", () => {
    const off = record({ outcome: "not-needed", reason: "Runs only when riskyChange is true." })
    expect(gistOf(spec, off)).toBe("only with Risky change")
    const unread = record({ outcome: "not-needed", summary: "Nothing changed in **/uv.lock." })
    expect(gistOf(spec, unread)).toBe("nothing it reads changed")
  })

  test("a stage's line is the first sentence that says something", () => {
    const text = "## Reproduction\n\nRun this:\n\n```sh\nbun x\n```\n\nIt prints `-5`. Expected 0."
    expect(firstSentence(text)).toBe("It prints -5")
    expect(firstSentence("")).toBe("")
  })
})

describe("where the person is", () => {
  const task = (action: string | null) => ({ factoryRun: run, action }) as unknown as TaskDetail

  test("the track marks the page that is shown", () => {
    expect(viewedFactoryStage(task(null), { stageId: "fix", doc: null })).toBe("fix")
    expect(viewedFactoryStage(task(null), { doc: "verify" })).toBe("verify")
    expect(viewedFactoryStage(task(null), { doc: null })).toBe("checks")
    // The finished build, read while a later stage runs, is the build's page.
    expect(viewedFactoryStage(task(null), { doc: "checkpoint" })).toBe("fix")
    // An approved Plan nobody builds yet is what the task opens on.
    expect(viewedFactoryStage(task("implement"), { doc: null })).toBe("root-cause")
  })

  test("a stage out of fix rounds waits for the person, with its reason", () => {
    const summary = factorySummaryOf({ slug: "t", factory: undefined } as unknown as Task, run)
    expect(summary?.stageLabel).toBe("Pre-PR Checks")
    expect(summary?.gate?.prompt).toBe("Pre-PR Checks used up its 5 fix rounds")
    const working = {
      ...run,
      status: "running",
      attempts: [{ ...run.attempts[0], status: "running" }],
    } as unknown as ResolvedFactoryRun
    expect(factorySummaryOf({ slug: "t" } as unknown as Task, working)?.gate).toBeUndefined()
  })
})

test("an open stage is in work only while an agent works on the task", () => {
  const attempt = (status: string) => ({ status }) as never
  expect(statusWords(attempt("running"))).toBe("in work")
  expect(statusWords(attempt("running"), true)).toBe("current")
  expect(statusWords(attempt("queued"), true)).toBe("current")
  expect(statusWords(attempt("passed"), true)).toBe("done")
})
