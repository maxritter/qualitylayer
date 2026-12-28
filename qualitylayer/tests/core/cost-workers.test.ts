// The result page names the agents and models that built and reviewed the change. The line comes from the
// calls the cost view keeps, for whichever agents' records name a model.
import { expect, test } from "bun:test"
import { noteCostSession } from "../../src/core/cost/index.ts"
import type { LedgerCall } from "../../src/core/cost/ledger.ts"
import { workersField, workersWords } from "../../src/core/cost/workers.ts"
import type { FlowStepId } from "../../src/core/flow.ts"
import type { Task } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

const STEPS: FlowStepId[] = ["plan", "implement", "verify"]
/** Hour 0 is Plan, 1 Implement, 2 Verify. */
const stepAt = (at: number | null) => STEPS[at ?? 2] as FlowStepId
const call = (at: number, over: Partial<LedgerCall>) =>
  ({ at, agent: "claude-code", role: "session", output: 10, helper: null, ...over }) as LedgerCall

test("who built and who reviewed, each agent with its models, whoever did most first", () => {
  const rows = [
    call(0, { model: "claude-sonnet-5-6" }),
    call(0, { model: "gpt-6.1-sol", agent: "codex", role: "review" }),
    call(1, { model: "claude-sonnet-5-6", role: "slice" }),
    call(1, { model: "claude-opus-5-6", output: 90 }),
    call(1, { model: "gemini-4-neon-high", agent: "antigravity", role: "own-helper", output: 5 }),
    call(2, { model: "claude-opus-5-6" }),
    call(2, { model: "claude-opus-5-6", role: "judge" }),
    call(2, { model: "gpt-6.1-sol", agent: "codex", role: "review", output: 40 }),
  ]
  expect(workersWords(rows, stepAt)).toBe(
    "Built by Claude Code (Opus 5.6, Sonnet 5.6) and Antigravity (Gemini 4 Neon (High)). Reviewed by Codex (GPT-6.1 Sol) and Claude Code (Opus 5.6).",
  )
})

test("what no record says is left out", () => {
  expect(workersWords([], stepAt)).toBe("")
  expect(workersWords([call(1, { model: "unknown" })], stepAt)).toBe("")
  expect(workersWords([call(2, { model: "gpt-6.1-sol", role: "judge" })], stepAt)).toBe(
    "Reviewed by Claude Code (GPT-6.1 Sol).",
  )
})

test("a session's own transcript names the builder, its helper's the reviewer", async () => {
  const HOME = "/home/test"
  const { ctx } = memCtx({ env: { HOME, CLAUDE_CODE_SESSION_ID: "s1" } })
  const runtimeDir = `${HOME}/.qualitylayer/projects/p/tasks/t`
  const task = { runtimeDir, slug: "t", stage: "verify" } as Task
  expect(await workersField(ctx, task)).toEqual({})
  await noteCostSession(ctx, task)
  const at = Date.parse("2026-10-03T09:00:00Z")
  await ctx.fs.writeFile(
    `${runtimeDir}/events.ndjson`,
    `${JSON.stringify({ ts: at - 1, event: "gate_approved", to: "implement" })}\n${JSON.stringify({ ts: at + 60_000, event: "x", to: "verify" })}\n`,
  )
  const line = (id: string, model: string, ms: number, content: unknown[] = []) =>
    `${JSON.stringify({
      type: "assistant",
      timestamp: new Date(at + ms).toISOString(),
      message: { id, model, content, usage: { input_tokens: 10, output_tokens: 10 } },
    })}\n`
  const project = `${HOME}/.claude/projects/-repo`
  await ctx.fs.writeFile(`${project}/s1.jsonl`, line("a", "claude-opus-5-6", 0))
  // A reviewer ends with the command its brief names.
  const command = "qualitylayer progress done --agent j1-abc --task t"
  const done = [{ type: "tool_use", id: "t1", name: "Bash", input: { command } }]
  await ctx.fs.writeFile(
    `${project}/s1/subagents/agent-r.jsonl`,
    line("b", "claude-sonnet-5-6", 120_000, done),
  )
  expect(await workersField(ctx, task)).toEqual({
    agents_and_models: "Built by Claude Code (Opus 5.6). Reviewed by Claude Code (Sonnet 5.6).",
  })
})
