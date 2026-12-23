import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BINARY_VARIABLES } from "../../src/core/agents/binary.ts"
import type { NativeAgent } from "../../src/core/agents/ids.ts"
import { writeConfig } from "../../src/core/config.ts"
import { anotherReviewer } from "../../src/core/review/another.ts"
import { crossReviewStep } from "../../src/core/review/cross.ts"
import { buildingModel, selectedReviewer, signedOutAgents } from "../../src/core/review/vendors.ts"
import type { Task } from "../../src/core/task/store.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { memCtx } from "../helpers/memCtx.ts"

const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-reviewer-selection-")))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const HOME = "/home/u"
const FOLDERS: Record<NativeAgent, string> = {
  "claude-code": ".claude",
  codex: ".codex",
  pi: ".pi/agent",
  "oh-my-pi": ".omp/agent",
  opencode: ".config/opencode",
  cursor: ".cursor",
  grok: ".grok",
  copilot: ".copilot",
  antigravity: ".gemini",
}

/** A machine with these agents installed; the state home is a real temporary folder for run records. */
function machine(set: readonly NativeAgent[]) {
  const stateHome = mkdtempSync(join(root, "home-"))
  const mem = memCtx({
    env: {
      HOME,
      PATH: join(root, "empty-path"),
      ...Object.fromEntries(
        set.map((a) => [BINARY_VARIABLES[a], fakeExecutable(root, `fixture-${a}`, "")]),
      ),
    },
  })
  mem.ctx.home = stateHome
  for (const a of set) mem.fs.dirs.add(`${HOME}/${FOLDERS[a]}`)
  return { ...mem, stateHome }
}

/** The last sign-in check an agent's own status command made, as Settings keeps it. */
async function signedOut(mem: ReturnType<typeof machine>, agent: NativeAgent) {
  await mem.ctx.fs.writeFile(
    join(mem.ctx.home, "agent-health.json"),
    JSON.stringify({
      schema: 1,
      agents: [
        {
          agent,
          status: "available",
          checkedAt: 1,
          path: "/bin/x",
          version: "1",
          detail: null,
          accountCheck: { state: "signed-out", checkedAt: 1, source: `${agent} status` },
        },
      ],
    }),
  )
}

/** A run of a task, the way the registry keeps it. */
function run(stateHome: string, id: string, agent: NativeAgent, runtimeDir: string, model: string) {
  const dir = join(stateHome, "runs", id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, "run.json"),
    JSON.stringify({
      id,
      agent,
      cwd: "/work",
      purpose: { kind: "task", task: "t" },
      generation: 1,
      status: "running",
      startedAt: "2026-10-22T08:00:00.000Z",
      updatedAt: "2026-10-22T08:00:00.000Z",
      idempotencyKey: id,
      startPhase: "running",
      taskRuntimeDir: runtimeDir,
      settings: { perm: "own", typeFrom: "keyPaired", onQuit: "keep", windowMode: "fold", model },
    }),
  )
}

const session = (mem: ReturnType<typeof machine>, runtimeDir: string, agent: NativeAgent) =>
  mem.ctx.fs
    .mkdir(runtimeDir)
    .then(() => mem.ctx.fs.writeFile(join(runtimeDir, "session.json"), JSON.stringify({ agent })))

describe.skipIf(process.platform === "win32")("who reviews, on a machine", () => {
  test("Claude Code and Codex review each other, and the pick says why", async () => {
    const mem = machine(["claude-code", "codex"])
    expect(await selectedReviewer(mem.ctx, "claude-code")).toMatchObject({
      agent: "codex",
      sameFamily: false,
      why: "Codex (GPT) checks Claude's work.",
    })
    expect(await selectedReviewer(mem.ctx, "codex")).toMatchObject({
      agent: "claude-code",
      why: "Claude Code (Claude) checks GPT's work.",
    })
  })

  test("Pi and OpenCode both on GPT are one model looking twice: the pick is marked the same family", async () => {
    const mem = machine(["pi", "opencode"])
    expect(await selectedReviewer(mem.ctx, "pi")).toMatchObject({
      agent: "opencode",
      sameFamily: true,
      why: "Only OpenAI models are available, so a fresh OpenCode session reviews.",
    })
  })

  test("a reviewer model of another maker makes the pick another family", async () => {
    const mem = machine(["pi", "codex", "opencode"])
    await writeConfig(mem.ctx, {
      secondOpinion: { models: { opencode: "alibaba-token-plan/deepseek-v4" } },
    })
    // Codex is first in the stable order but runs GPT like Pi: OpenCode on DeepSeek reviews.
    expect(await selectedReviewer(mem.ctx, "pi")).toMatchObject({
      agent: "opencode",
      sameFamily: false,
      why: "OpenCode (DeepSeek) checks GPT's work.",
    })
  })

  test("the building session's model is the one its run was started with, else the Implement start's", async () => {
    const mem = machine(["pi", "opencode"])
    const task = { runtimeDir: "/runtime/t" }
    expect(await buildingModel(mem.ctx, "pi", task)).toBe("openai/gpt-6.3-astra")
    expect(await buildingModel(mem.ctx, "unknown", task)).toBeNull()
    run(mem.stateHome, "run-a", "pi", task.runtimeDir, "anthropic/claude-sonnet-5-5")
    // Another task's run, and another agent's, do not count.
    run(mem.stateHome, "run-b", "pi", "/runtime/other", "openai/gpt-6-luna")
    run(mem.stateHome, "run-c", "codex", task.runtimeDir, "gpt-6-luna")
    expect(await buildingModel(mem.ctx, "pi", task)).toBe("anthropic/claude-sonnet-5-5")
    // Pi building on a Claude model is reviewed by OpenCode's GPT: another family.
    expect(await selectedReviewer(mem.ctx, "pi", task)).toMatchObject({
      agent: "opencode",
      sameFamily: false,
      why: "OpenCode (GPT) checks Claude's work.",
    })
    expect(await selectedReviewer(mem.ctx, "pi")).toMatchObject({ sameFamily: true })
  })

  test("an agent whose own status command said signed out does not review; an unknown sign-in does", async () => {
    const mem = machine(["claude-code", "codex", "grok"])
    expect(await signedOutAgents(mem.ctx)).toEqual([])
    expect((await selectedReviewer(mem.ctx, "claude-code"))?.agent).toBe("codex")
    await signedOut(mem, "codex")
    expect(await signedOutAgents(mem.ctx)).toEqual(["codex"])
    expect(await selectedReviewer(mem.ctx, "claude-code")).toMatchObject({
      agent: "grok",
      why: "Grok checks Claude's work.",
    })
    // A named agent saved by an older Settings page is not followed: the pick stays automatic.
    await writeConfig(mem.ctx, { secondOpinion: { agent: "codex" } })
    expect((await selectedReviewer(mem.ctx, "claude-code"))?.agent).toBe("grok")
  })

  test("a review the written Plan brought in says so, beside who reads it", async () => {
    const why = async (boundary: string, id: string) => {
      const mem = machine(["claude-code", "codex"])
      await writeConfig(mem.ctx, { secondOpinion: { enabled: true, plan: "always" } })
      const task = {
        ...{ slug: id, repoId: "p", stage: "plan", type: "feature", overrides: [], ui: false },
        ...{ dir: `/repo/docs/plans/${id}`, repoRoot: "/repo", runtimeDir: `/home/u/state/${id}` },
      } as unknown as Task
      await mem.ctx.fs.writeFile(
        `${task.dir}/01-plan.md`,
        `# Plan\n\n**Trust boundary:** ${boundary}\n`,
      )
      return (await crossReviewStep(mem.ctx, task, "plan"))?.why ?? ""
    }
    const named = "The written Plan names a trust boundary, so it is reviewed. "
    const crossing = await why("the public API reads what a person types", "one")
    expect(crossing).toStartWith(named)
    expect(crossing.length).toBeGreaterThan(named.length)
    expect(await why("none", "two")).not.toContain("trust boundary")
  })

  test("Settings › Models names who reads an agent's work and on which model; one not here falls back", async () => {
    const mem = machine(["claude-code", "codex", "grok", "pi"])
    await writeConfig(mem.ctx, {
      secondOpinion: {
        reviewers: { "claude-code": { agent: "grok", model: "grok-4.7", effort: "low" } },
      },
    })
    expect(await selectedReviewer(mem.ctx, "claude-code")).toMatchObject({
      agent: "grok",
      model: "grok-4.7",
      effort: "low",
      why: "Grok was chosen in Settings.",
    })
    // Another agent's work keeps its automatic pick, on the reviewer's own second-opinion model.
    expect(await selectedReviewer(mem.ctx, "codex")).toMatchObject({
      agent: "claude-code",
      model: "opus",
    })
    // No model named: the chosen agent's own second-opinion model.
    await writeConfig(mem.ctx, {
      secondOpinion: { reviewers: { "claude-code": { agent: "pi", model: "" } } },
    })
    expect(await selectedReviewer(mem.ctx, "claude-code")).toMatchObject({
      agent: "pi",
      model: "openai/gpt-6.3-astra",
    })
    // Signed out, or not on this computer: the automatic pick instead.
    await signedOut(mem, "pi")
    expect(await selectedReviewer(mem.ctx, "claude-code")).toMatchObject({
      agent: "codex",
      model: "gpt-6.3-astra",
    })
    await writeConfig(mem.ctx, {
      secondOpinion: { reviewers: { "claude-code": { agent: "antigravity", model: "" } } },
    })
    expect((await selectedReviewer(mem.ctx, "claude-code"))?.agent).toBe("codex")
  })

  test("the reviewer is always another family's agent, never the one that built the change", async () => {
    const mem = machine(["claude-code", "codex"])
    await writeConfig(mem.ctx, { secondOpinion: { agent: "claude-code" } })
    expect((await selectedReviewer(mem.ctx, "codex"))?.agent).toBe("claude-code")
    expect((await selectedReviewer(mem.ctx, "claude-code"))?.agent).toBe("codex")
  })

  test("Ask another reviewer prefers another maker's model, and skips a signed-out agent", async () => {
    const mem = machine(["pi", "codex", "opencode"])
    const task = { runtimeDir: "/runtime/t" }
    await session(mem, task.runtimeDir, "pi")
    await writeConfig(mem.ctx, {
      secondOpinion: { models: { opencode: "alibaba-token-plan/deepseek-v4" } },
    })
    expect(await anotherReviewer(mem.ctx, task)).toMatchObject({
      by: "opencode",
      model: "alibaba-token-plan/deepseek-v4",
    })
    await signedOut(mem, "opencode")
    expect(await anotherReviewer(mem.ctx, task)).toMatchObject({ by: "codex" })
  })
})
