// A session without permission prompts must not stall on its agent's folder trust question.

import { expect, test } from "bun:test"
import { trustedFolders } from "../../src/core/run/folder-trust.ts"
import type { LaunchSpecInput } from "../../src/core/run/launch-spec.ts"
import { memCtx } from "../helpers/memCtx.ts"

const HOME = "/fake-home/u"
const FILE = `${HOME}/.claude.json`
const REPO = "/work/shop"
const input = (
  agent: LaunchSpecInput["agent"],
  perm: LaunchSpecInput["perm"],
): LaunchSpecInput => ({
  agent,
  perm,
  managed: true,
  purpose: { kind: "task", task: "demo" },
})

async function claude(
  saved: string | null,
  options: { perm?: LaunchSpecInput["perm"]; cwd?: string; from?: string; purpose?: "chat" } = {},
) {
  const { ctx, fs } = memCtx()
  ctx.git = { ...ctx.git, commonDir: async () => `${REPO}/.git`, topLevel: async () => REPO }
  if (saved !== null) fs.files.set(FILE, saved)
  const start = input("claude-code", options.perm ?? "bypass")
  await trustedFolders(
    ctx,
    options.purpose ? { ...start, purpose: { kind: "terminal" } } : start,
    { cwd: options.cwd ?? REPO, sourceCheckout: options.from },
    { HOME },
  )
  return fs.files.get(FILE)
}

test("Claude Code gets its documented trust entry, and everything else stays byte for byte", async () => {
  const saved = {
    b: 3,
    a: "\u00e9",
    projects: { "/other": { x: 1 }, [REPO]: { allowedTools: [] } },
  }
  for (const [indent, end] of [
    [2, ""],
    [2, "\n"],
    [0, ""],
  ] as const) {
    const text = JSON.stringify(saved, null, indent) + end
    const next = (await claude(text)) ?? ""
    const added = { ...saved.projects[REPO], hasTrustDialogAccepted: true }
    expect(next).toBe(
      JSON.stringify({ ...saved, projects: { ...saved.projects, [REPO]: added } }, null, indent) +
        end,
    )
  }
  expect(JSON.parse((await claude("{}")) ?? "").projects).toEqual({
    [REPO]: { hasTrustDialogAccepted: true },
  })
})

test("a worktree of the project trusts the project; a folder inside another repository trusts nothing", async () => {
  expect(await claude("{}", { cwd: "/work/shop-worktree", from: REPO })).toContain(REPO)
  expect(await claude("{}", { cwd: `${REPO}/packages/api` })).toBe("{}")
})

test("an answer that is there stays, a no too, and so does a file that cannot be kept as it is", async () => {
  for (const answer of [true, false]) {
    const text = `{"projects":{"${REPO}":{"hasTrustDialogAccepted":${answer}}}}`
    expect(await claude(text)).toBe(text)
  }
  for (const text of ["{ broken", "[]", '{ "oddly":   "spaced" }', '{"projects":[]}'])
    expect(await claude(text)).toBe(text)
  expect(await claude(null)).toBeUndefined()
})

test("kept prompts and sessions without a task never trust a folder", async () => {
  expect(await claude("{}", { perm: "own" })).toBe("{}")
  expect(await claude("{}", { purpose: "chat" })).toBe("{}")
})

test("Codex takes the project for the session, only without prompts and never the home folder", async () => {
  const { ctx } = memCtx()
  const folders = (agent: "codex" | "antigravity", perm: LaunchSpecInput["perm"], cwd = REPO) =>
    trustedFolders(ctx, input(agent, perm), { cwd }, { HOME })
  expect(await folders("codex", "bypass")).toEqual([REPO])
  expect(await folders("codex", "own")).toBeUndefined()
  expect(await folders("codex", "bypass", HOME)).toBeUndefined()
  expect(await folders("antigravity", "own")).toEqual([REPO])
})

test("an answer in the person's Codex settings stays: the session argument is left out", async () => {
  const folders = async (text: string | null, env: Record<string, string> = { HOME }) => {
    const { ctx, fs } = memCtx()
    const home = env.CODEX_HOME ?? `${HOME}/.codex`
    if (text !== null) fs.files.set(`${home}/config.toml`, text)
    return trustedFolders(ctx, input("codex", "bypass"), { cwd: REPO }, env)
  }
  for (const level of ["untrusted", "trusted"])
    expect(await folders(`[projects."${REPO}"]\ntrust_level = "${level}"\n`)).toBeUndefined()
  const untrusted = `[projects."${REPO}"]\ntrust_level = "untrusted"\n`
  expect(await folders(untrusted, { HOME, CODEX_HOME: "/work/codex" })).toBeUndefined()
  expect(await folders("projects = [ broken")).toBeUndefined()
  expect(await folders('[projects."/other"]\ntrust_level = "untrusted"\n')).toEqual([REPO])
  expect(await folders(null)).toEqual([REPO])
})
