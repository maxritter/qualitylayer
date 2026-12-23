// The final approval question answered in the agent's own picker after `verify recheck` reopened
// the review: the pick is the person's approval of the review they were asked about, so it saves
// and closes the task as the App's Approve button does. The native proof stays required: the
// client's own transcript holds the call and its answer. Real git, the built binary, temp home.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { appendFile } from "node:fs/promises"
import { join } from "node:path"
import { ensureFinalReview } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { listTasks } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import {
  appendClaudeAnswer,
  appendCodexAnswer,
  writeClaudeAsk,
  writeClaudePick,
  writeCodexAsk,
  writeCodexPick,
} from "../helpers/pickerTranscript.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const QUESTION = "Approve the Plan?"
const CHOICES = [{ label: "Approve" }, { label: "Request changes" }]

async function runtimeFile(repo: TmpRepo, name: string): Promise<Record<string, unknown>> {
  const [path] = await Array.fromAsync(
    new Bun.Glob(`projects/*/tasks/*/${name}`).scan({ cwd: join(repo.home, ".qualitylayer") }),
  )
  return Bun.file(join(repo.home, ".qualitylayer", path as string)).json()
}

async function stageOf(repo: TmpRepo): Promise<string> {
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error(found.error.message)
  return (await listTasks(ctx, found.data))[0]?.stage ?? ""
}

/** A built task whose final approval question is on the agent's picker, then sent back to Verify. */
async function recheckedWithQuestion(repo: TmpRepo): Promise<{ id: unknown }> {
  await runAgent(repo, "add a --version flag to the cli", {
    answers: "app",
    build: true,
    gate: (target) => (target === "final" ? "leave" : "approve"),
  })
  const opened = await repo.run(["gate", "open", "final"])
  expect(opened.json.ok, opened.stdout).toBe(true)
  const shown = await repo.run([
    "question",
    "show",
    JSON.stringify({ question: QUESTION, choices: CHOICES, gate: "final" }),
  ])
  expect(shown.json.ok, shown.stdout).toBe(true)
  const gate = await runtimeFile(repo, "gate.json")
  expect(gate).toMatchObject({ target: "final", decision: "pending" })
  // The agent asks for a recheck before the person has answered. Nothing of the task changed, so
  // the standing pass stands: the final gate stays valid through the recheck (plan §3.2), and the
  // review the question shows is still the one open, as its own or an earlier id.
  const rerun = await repo.run(["verify", "recheck"])
  expect(rerun.json.ok, rerun.stdout).toBe(true)
  expect(await stageOf(repo)).toBe("verify")
  const reopened = await runtimeFile(repo, "gate.json")
  expect(reopened).toMatchObject({ target: "final", decision: "pending" })
  expect([reopened.id, ...((reopened.earlier as unknown[] | undefined) ?? [])]).toContain(gate.id)
  return { id: gate.id }
}

/** The pick on the question shown for `id` approves the review open now, and closes the task. */
const closedByThePick = async (repo: TmpRepo, id: unknown) => {
  const decided = await runtimeFile(repo, "gate.json")
  expect(decided).toMatchObject({ decision: "approved", by: "chat", settled: true })
  // The review the question showed: the gate's own id, or the earlier one it approved on.
  expect(decided.approvedOn ?? decided.id).toBe(id)
  expect(await stageOf(repo)).toBe("shipped")
}

beforeAll(async () => {
  await ensureBuilt()
})

describe("the approval question answered in Claude Code's picker during a recheck", () => {
  let repo: TmpRepo
  const SESSION = "11111111-aaaa-4bbb-8ccc-0000000000f4"

  beforeAll(async () => {
    repo = await tmpRepo()
    repo.env.CLAUDE_CODE_SESSION_ID = SESSION
  }, 60_000)
  afterAll(() => repo?.cleanup())

  test("a pick the transcript does not hold saves nothing; the proven pick saves and closes", async () => {
    const { id } = await recheckedWithQuestion(repo)
    const questions = [{ question: QUESTION, header: "Gate", options: [], multiSelect: false }]
    const payload = JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: SESSION,
      cwd: repo.repo,
      tool_name: "AskUserQuestion",
      tool_use_id: "toolu_recheck",
      tool_input: { questions },
      tool_response: { questions, answers: { [QUESTION]: "Approve" }, annotations: {} },
    })
    await repo.run(["hook", "activity"], { input: payload })
    expect(await runtimeFile(repo, "gate.json")).toMatchObject({ decision: "pending" })
    await writeClaudePick({
      session: SESSION,
      id: "toolu_recheck",
      question: QUESTION,
      answer: "Approve",
      home: repo.home,
      cwd: repo.repo,
    })
    expect((await repo.run(["hook", "activity"], { input: payload })).code).toBe(0)
    await closedByThePick(repo, id)
  }, 240_000)
})

describe("the approval question answered in the picker after the same Review opened again", () => {
  let repo: TmpRepo
  const SESSION = "11111111-aaaa-4bbb-8ccc-0000000000e4"

  beforeAll(async () => {
    repo = await tmpRepo()
    repo.env.CLAUDE_CODE_SESSION_ID = SESSION
  }, 60_000)
  afterAll(() => repo?.cleanup())

  test("the pick on the question shown for the earlier id approves the Review that is open now", async () => {
    await runAgent(repo, "add a --version flag to the cli", {
      answers: "app",
      build: true,
      gate: (target) => (target === "final" ? "leave" : "approve"),
    })
    expect((await repo.run(["gate", "open", "final"])).json.ok).toBe(true)
    const shown = await repo.run([
      "question",
      "show",
      JSON.stringify({ question: QUESTION, choices: CHOICES, gate: "final" }),
    ])
    expect(shown.json.ok, shown.stdout).toBe(true)
    const first = await runtimeFile(repo, "gate.json")
    expect(await runtimeFile(repo, "question.json")).toMatchObject({ gateId: first.id })
    // The Review opens again while the question waits: a new id, the first kept among its earlier
    // ids, as a refresh after a code change writes it.
    const [path] = await Array.fromAsync(
      new Bun.Glob("projects/*/tasks/*/gate.json").scan({ cwd: join(repo.home, ".qualitylayer") }),
    )
    await Bun.write(
      join(repo.home, ".qualitylayer", path as string),
      JSON.stringify({ ...first, id: "reopened-review", earlier: [first.id] }),
    )
    const questions = [{ question: QUESTION, header: "Gate", options: [], multiSelect: false }]
    const payload = JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: SESSION,
      cwd: repo.repo,
      tool_name: "AskUserQuestion",
      tool_use_id: "toolu_retained",
      tool_input: { questions },
      tool_response: { questions, answers: { [QUESTION]: "Approve" }, annotations: {} },
    })
    await writeClaudePick({
      session: SESSION,
      id: "toolu_retained",
      question: QUESTION,
      answer: "Approve",
      home: repo.home,
      cwd: repo.repo,
    })
    expect((await repo.run(["hook", "activity"], { input: payload })).code).toBe(0)
    expect(await runtimeFile(repo, "gate.json")).toMatchObject({
      id: "reopened-review",
      decision: "approved",
      by: "chat",
      approvedOn: first.id,
    })
  }, 240_000)
})

describe("the approval question answered in Codex's picker during a recheck", () => {
  let repo: TmpRepo
  const SESSION = "0199c0de-0000-7000-8000-0000000000f4"

  beforeAll(async () => {
    repo = await tmpRepo()
    repo.env.CODEX_SESSION_ID = SESSION
  }, 60_000)
  afterAll(() => repo?.cleanup())

  test("a pick the rollout does not hold saves nothing; the proven pick saves and closes", async () => {
    const { id } = await recheckedWithQuestion(repo)
    const recorded = await Bun.file(
      join(import.meta.dir, "../fixtures/codex-post-tool-use.json"),
    ).json()
    expect(recorded.tool_input.questions[0].question).toBe(QUESTION)
    const payload = JSON.stringify({
      ...recorded,
      session_id: SESSION,
      cwd: repo.repo,
      tool_use_id: "call_recheck",
    })
    await repo.run(["hook", "activity"], { input: payload })
    expect(await runtimeFile(repo, "gate.json")).toMatchObject({ decision: "pending" })
    await writeCodexPick({
      home: repo.home,
      cwd: repo.repo,
      session: SESSION,
      id: "call_recheck",
      key: "approve_plan",
      question: QUESTION,
      answer: "Approve",
    })
    expect((await repo.run(["hook", "activity"], { input: payload })).code).toBe(0)
    await closedByThePick(repo, id)
  }, 240_000)
})

// The picker is already on the person's screen when the Review opens again: its call is in the
// transcript from before the refresh, and only the answer comes after it. The pick is judged
// against the opening the question was asked on, never the later one.

/** A built task in Review with its approval question shown; the gate as it is then. */
async function reviewWithQuestion(repo: TmpRepo): Promise<Record<string, unknown>> {
  await runAgent(repo, "add a --version flag to the cli", {
    answers: "app",
    build: true,
    gate: (target) => (target === "final" ? "leave" : "approve"),
  })
  expect((await repo.run(["gate", "open", "final"])).json.ok).toBe(true)
  const shown = await repo.run([
    "question",
    "show",
    JSON.stringify({ question: QUESTION, choices: CHOICES, gate: "final" }),
  ])
  expect(shown.json.ok, shown.stdout).toBe(true)
  const gate = await runtimeFile(repo, "gate.json")
  expect(await runtimeFile(repo, "question.json")).toMatchObject({ gateId: gate.id })
  return gate
}

/** The task's code changes and the App reads the Review again, which gives it a new opening. */
async function refreshReview(
  repo: TmpRepo,
  first: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const source = join(repo.repo, "src/main.ts")
  await Bun.write(source, `${await Bun.file(source).text()}// changed while the picker was open\n`)
  await repo.git(["add", "--", "src/main.ts"])
  await repo.git(["commit", "--quiet", "-m", "review: a change during Review"])
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const found = await resolveRepo(ctx)
  if (!found.ok) throw new Error(found.error.message)
  const [task] = await listTasks(ctx, found.data)
  if (task === undefined) throw new Error("No task")
  await ensureFinalReview(ctx, task)
  const again = await runtimeFile(repo, "gate.json")
  expect(again.id).not.toBe(first.id)
  expect(again.decision).toBe("pending")
  expect(again.earlier).toContain(first.id)
  expect(Number(again.opened)).toBeGreaterThan(Number(first.opened))
  return again
}

const approvedOnTheEarlierOpening = async (
  repo: TmpRepo,
  first: Record<string, unknown>,
  again: Record<string, unknown>,
) => {
  expect(await runtimeFile(repo, "gate.json")).toMatchObject({
    id: again.id,
    decision: "approved",
    by: "chat",
    approvedOn: first.id,
    settled: true,
    earlierOpened: { [String(first.id)]: first.opened },
  })
  expect(await stageOf(repo)).toBe("shipped")
}

describe("Claude Code's picker opened before the Review refreshed", () => {
  let repo: TmpRepo
  const SESSION = "11111111-aaaa-4bbb-8ccc-0000000000d1"

  beforeAll(async () => {
    repo = await tmpRepo()
    repo.env.CLAUDE_CODE_SESSION_ID = SESSION
  }, 60_000)
  afterAll(() => repo?.cleanup())

  const payload = (id: string) => {
    const questions = [{ question: QUESTION, header: "Gate", options: [], multiSelect: false }]
    return JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: SESSION,
      cwd: repo.repo,
      tool_name: "AskUserQuestion",
      tool_use_id: id,
      tool_input: { questions },
      tool_response: { questions, answers: { [QUESTION]: "Approve" }, annotations: {} },
    })
  }

  test("the answer given after the refresh approves; a call older than the opening it names does not", async () => {
    const first = await reviewWithQuestion(repo)
    const pick = {
      session: SESSION,
      id: "toolu_open",
      question: QUESTION,
      answer: "Approve",
      home: repo.home,
      cwd: repo.repo,
    }
    // The picker opens: its call is in the transcript now, before the Review opens again.
    const { file } = await writeClaudeAsk(pick, "Approve")
    const again = await refreshReview(repo, first)
    // A call made before the first opening, with its answer, names a Review it could not have shown.
    const old = Number(first.opened) - 60_000
    const questions = [
      { question: QUESTION, header: "Gate", options: [{ label: "Approve" }], multiSelect: false },
    ]
    await appendFile(
      file,
      `${JSON.stringify({
        type: "assistant",
        sessionId: SESSION,
        timestamp: new Date(old).toISOString(),
        message: {
          role: "assistant",
          content: [
            { type: "tool_use", id: "toolu_old", name: "AskUserQuestion", input: { questions } },
          ],
        },
      })}\n${JSON.stringify({
        type: "user",
        sessionId: SESSION,
        timestamp: new Date(old + 1).toISOString(),
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "toolu_old", content: "answered" }],
        },
        toolUseResult: { questions, answers: { [QUESTION]: "Approve" }, annotations: {} },
      })}\n`,
    )
    await repo.run(["hook", "activity"], { input: payload("toolu_old") })
    expect(await runtimeFile(repo, "gate.json")).toMatchObject({
      id: again.id,
      decision: "pending",
    })
    // The person answers the picker that was open all along.
    await appendClaudeAnswer(pick)
    expect((await repo.run(["hook", "activity"], { input: payload("toolu_open") })).code).toBe(0)
    await approvedOnTheEarlierOpening(repo, first, again)
  }, 240_000)
})

describe("Codex's picker opened before the Review refreshed", () => {
  let repo: TmpRepo
  const SESSION = "0199c0de-0000-7000-8000-0000000000d1"

  beforeAll(async () => {
    repo = await tmpRepo()
    repo.env.CODEX_SESSION_ID = SESSION
  }, 60_000)
  afterAll(() => repo?.cleanup())

  test("the answer given after the refresh approves; a call older than the opening it names does not", async () => {
    const first = await reviewWithQuestion(repo)
    const recorded = await Bun.file(
      join(import.meta.dir, "../fixtures/codex-post-tool-use.json"),
    ).json()
    const payload = (id: string) =>
      JSON.stringify({ ...recorded, session_id: SESSION, cwd: repo.repo, tool_use_id: id })
    const pick = {
      home: repo.home,
      cwd: repo.repo,
      session: SESSION,
      id: "call_open",
      key: "approve_plan",
      question: QUESTION,
      answer: "Approve",
    }
    const file = await writeCodexAsk(pick)
    const again = await refreshReview(repo, first)
    const old = Number(first.opened) - 60_000
    const questions = [
      { header: "Gate", id: "approve_plan", question: QUESTION, options: [{ label: "Approve" }] },
    ]
    await appendFile(
      file,
      `${JSON.stringify({
        type: "response_item",
        timestamp: new Date(old).toISOString(),
        payload: {
          type: "function_call",
          name: "request_user_input",
          arguments: JSON.stringify({ questions }),
          call_id: "call_old",
        },
      })}\n${JSON.stringify({
        type: "response_item",
        timestamp: new Date(old + 1).toISOString(),
        payload: {
          type: "function_call_output",
          call_id: "call_old",
          output: JSON.stringify({ answers: { approve_plan: { answers: ["Approve"] } } }),
        },
      })}\n`,
    )
    await repo.run(["hook", "activity"], { input: payload("call_old") })
    expect(await runtimeFile(repo, "gate.json")).toMatchObject({
      id: again.id,
      decision: "pending",
    })
    await appendCodexAnswer(pick)
    expect((await repo.run(["hook", "activity"], { input: payload("call_open") })).code).toBe(0)
    await approvedOnTheEarlierOpening(repo, first, again)
  }, 240_000)
})
