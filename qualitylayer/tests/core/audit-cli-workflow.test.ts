// Unit tests for CLI & workflow reliability audit fixes (#1-#10).

import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { inboxCmd } from "../../src/cli/commands/inbox.ts"
import { extractTaskFlag, parseArgs } from "../../src/cli/commands/shared.ts"
import { lifecycleCmd } from "../../src/cli/commands/task-lifecycle.ts"
import { judgeHelper } from "../../src/core/briefs-judge.ts"
import { verifyDiffArgs } from "../../src/core/git/verify-range.ts"
import { movesOf } from "../../src/core/next/moves.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { Assignment } from "../../src/core/verification.ts"
import { realCtx } from "../../src/ctx.ts"
import { parseInvocation } from "../../src/main-dispatch.ts"

const REPO_SRC = join(import.meta.dir, "../../src")

const stubTask = (overrides: Partial<Task> = {}): Task =>
  ({
    slug: "sample-task",
    title: "Sample task",
    type: "feature",
    stage: "verify",
    ui: false,
    profile: "small",
    repoId: "repo1",
    repoRoot: "/tmp/repo",
    dir: "/tmp/repo/docs/plans/sample-task",
    runtimeDir: "/tmp/ql-home/tasks/sample-task",
    iterations: 1,
    overrides: [],
    answers: "app",
    approvals: "app",
    ...overrides,
  }) as Task

describe("#1 uncommitted working-tree diff ranges", () => {
  test("verifyDiffArgs uses single rev when base === head and triple-dot when commits exist", () => {
    const sha = "1234567890abcdef1234567890abcdef12345678"
    const other = "abcdef1234567890abcdef1234567890abcdef12"
    const uncommitted = verifyDiffArgs({ base: sha, head: sha })
    expect(uncommitted).toContain(sha)
    expect(uncommitted).not.toContain(`${sha}...${sha}`)

    const committed = verifyDiffArgs({ base: sha, head: other })
    expect(committed).toContain(`${sha}...${other}`)
  })

  test("judgeHelper rerun diff uses single rev when after.head === head (no empty head..head)", () => {
    const sha = "1234567890abcdef1234567890abcdef12345678"
    const assignment: Assignment = {
      id: "asgn-2",
      iteration: 2,
      head: sha,
      context: "ctx-2",
      revision: "rev-2",
      after: { iteration: 1, head: sha },
    }
    const helper = judgeHelper(
      stubTask(),
      2,
      sha,
      `git diff '${sha}' -- . ':(exclude)docs/plans/**'`,
      { read: [], onDemand: [] },
      assignment,
    )
    expect(helper.brief).not.toContain(`${sha}..${sha}`)
    expect(helper.brief).toContain(`git diff '${sha}'`)
  })
})

describe("#2 global --json and --task extraction stops at --", () => {
  test("parseInvocation preserves --json and --task after -- for child commands", () => {
    const base = realCtx()
    const parsed = parseInvocation(
      ["verdict", "run", "asgn-1", "--", "bun", "test", "--json", "--task", "child-arg"],
      base,
      new Set(),
    )
    expect(parsed.json).toBe(false)
    expect(parsed.badTaskFlag).toBe(false)
    expect(parsed.ctx.invocationTask).toBeUndefined()
    expect(parsed.command).toBe("verdict")
    expect(parsed.rest).toEqual([
      "run",
      "asgn-1",
      "--",
      "bun",
      "test",
      "--json",
      "--task",
      "child-arg",
    ])
  })

  test("parseInvocation still extracts --json and --task before --", () => {
    const base = realCtx()
    const parsed = parseInvocation(
      ["--json", "verdict", "run", "asgn-1", "--task", "my-slug", "--", "bun", "test", "--json"],
      base,
      new Set(),
    )
    expect(parsed.json).toBe(true)
    expect(parsed.badTaskFlag).toBe(false)
    expect(parsed.ctx.invocationTask).toBe("my-slug")
    expect(parsed.rest).toEqual(["run", "asgn-1", "--", "bun", "test", "--json"])
  })

  test("extractTaskFlag ignores --task and --task= after --", () => {
    const out = extractTaskFlag(["check", "step", "A1", "--", "mycli", "--task=nested"])
    expect(out.bad).toBeUndefined()
    expect(out.slug).toBeUndefined()
    expect(out.args).toEqual(["check", "step", "A1", "--", "mycli", "--task=nested"])
  })
})

describe("#3, #4, #5, #6, #7 workflow phase text, moves, and background worker", () => {
  test("#3 implement.md enters Verify through build done's `then_do`, naming no second command", () => {
    const text = readFileSync(join(REPO_SRC, "workflow/phases/implement.md"), "utf8")
    expect(text).toContain("run `qualitylayer build done` and follow its `then_do`")
    expect(text).not.toContain("qualitylayer verify --json")
  })

  test("#4 movesOf avoids blocking-wait polling copy, fixes changes self-loop, and lists verify --json", () => {
    const openMoves = movesOf({ stage: "plan", gate: "open" })
    expect(openMoves[0]?.does).toContain("end your turn cleanly")
    expect(openMoves[0]?.does).not.toContain("again while it says pending")

    const changesMoves = movesOf({ stage: "plan", gate: "changes" })
    expect(changesMoves[0]?.command).toBe("qualitylayer comments take")

    const verifyChecking = movesOf({ stage: "verify", mode: "checking" })
    expect(verifyChecking.some((m) => m.command === "qualitylayer verify --json")).toBe(true)
  })

  test("#5 plan.md documents **Project checks:** line", () => {
    const text = readFileSync(join(REPO_SRC, "workflow/phases/plan.md"), "utf8")
    expect(text).toContain("**Project checks:**")
  })

  test("#6 checks-commands.ts passes QUALITYLAYER_TASK to detached background worker", () => {
    const src = readFileSync(join(REPO_SRC, "core/checks-commands.ts"), "utf8")
    expect(src).toContain("QUALITYLAYER_TASK: task.slug")
  })

  test("#7 draft.ts and gate-types.ts do not expose misleading wait_background", () => {
    const draftSrc = readFileSync(join(REPO_SRC, "core/gate/draft.ts"), "utf8")
    const typesSrc = readFileSync(join(REPO_SRC, "core/gate/gate-types.ts"), "utf8")
    expect(draftSrc).not.toContain("wait_background")
    expect(typesSrc).not.toContain("wait_background")
  })
})

describe("#8, #9, #10 CLI flag parity and parsing", () => {
  test("#8 lifecycleCmd falls back to QUALITYLAYER_TASK when no positional slug or --task is passed", async () => {
    const base = realCtx()
    const envCtx = {
      ...base,
      invocationTask: undefined,
      env: {
        cwd: () => "/tmp",
        get: (name: string) => (name === "QUALITYLAYER_TASK" ? "env-task-slug" : undefined),
      },
    }
    const res = await lifecycleCmd(envCtx, "restore", [])
    expect(res.ok).toBe(false)
    // Must get past usage validation (which only fails when rawName is empty) to repo/task lookup.
    if (!res.ok) {
      expect(res.error.message).not.toContain("usage: qualitylayer task restore")
    }
  })

  test("#9 inbox resolve does not misparse comment IDs as a task slug when QUALITYLAYER_TASK is set", async () => {
    const base = realCtx()
    const envCtx = {
      ...base,
      invocationTask: undefined,
      env: {
        cwd: () => "/tmp",
        get: (name: string) => (name === "QUALITYLAYER_TASK" ? "env-task-slug" : undefined),
      },
    }
    const res = await inboxCmd(envCtx, ["resolve", "c1-abc", "c2-def", "--answer", "Fixed"])
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error.message).not.toContain("c1-abc")
    }
  })

  test("#10 parseArgs splits --flag=value only for valued flags", () => {
    const parsed = parseArgs(
      ['--batch={"id":"b1"}', "--file=plan.json", "--terminal=other", "pos"],
      ["batch", "file"],
    )
    expect(parsed.flags.batch).toBe('{"id":"b1"}')
    expect(parsed.flags.file).toBe("plan.json")
    expect(parsed.flags.terminal).toBeUndefined()
    expect(parsed.flags["terminal=other"]).toBe(true)
    expect(parsed.positional).toEqual(["pos"])
  })
})
