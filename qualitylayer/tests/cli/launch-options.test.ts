import { expect, test } from "bun:test"
import {
  launchPlace,
  launchProblem,
  takeLaunchOptions,
} from "../../src/cli/commands/launch-options.ts"

const ALL = ["agent", "model", "effort", "workers", "branch", "worktree", "attach"] as const
const at = { checkout: "/work/app", name: "rename-export", prefix: "feat/" }

test("launch options are taken out wherever they stand, and the words stay", () => {
  const words = ["Add", "--model=opus", "a flag", "--attach", "a.md", "--attach=b.md", "--worktree"]
  expect(takeLaunchOptions([...words, "--plan"], ALL)).toEqual({
    ok: true,
    data: {
      options: { model: "opus", attach: ["a.md", "b.md"], worktree: true },
      rest: ["Add", "a flag", "--plan"],
    },
  })
  for (const wrong of [["--model"], ["--model", "--effort"], ["--worktree="], ["--branch="]])
    expect(takeLaunchOptions(wrong, ALL).ok).toBe(false)
  expect(takeLaunchOptions(["--model", "a", "--model", "b"], ALL).ok).toBe(false)
  expect(takeLaunchOptions(["--worktree=reports", "--worktree"], ALL).ok).toBe(false)
  // An option the command does not have stays for its own parser to refuse.
  expect(takeLaunchOptions(["--workers", "opus"], ["model"])).toMatchObject({
    data: { rest: ["--workers", "opus"] },
  })
})

test("the place is this checkout, a new branch, or a worktree with the App's folder and branch", () => {
  expect(launchPlace({}, at)).toEqual({ ok: true, data: { works: "checkout" } })
  expect(launchPlace({ branch: "feat/x" }, at)).toEqual({
    ok: true,
    data: { works: "branch", branch: "feat/x" },
  })
  expect(launchPlace({ worktree: true }, at)).toEqual({
    ok: true,
    data: {
      works: "worktree",
      branch: "feat/rename-export",
      worktreePath: "/work/.qualitylayer-worktrees/app-rename-export",
    },
  })
  expect(launchPlace({ worktree: "../up" }, at).ok).toBe(false)
  expect(launchPlace({ worktree: true, branch: "x" }, at).ok).toBe(false)
})

test("a model, an effort and a helper model must be ones the agent takes", () => {
  const none = { attach: [] }
  expect(launchProblem("claude-code", { ...none, model: "opus", effort: "high" })).toBeNull()
  expect(launchProblem("claude-code", { ...none, effort: "extreme" })).toContain("not extreme")
  expect(launchProblem("cursor", { ...none, effort: "high" })).toContain("in the model")
  expect(launchProblem("claude-code", { ...none, workers: "two words" })).toContain("helpers")
})
