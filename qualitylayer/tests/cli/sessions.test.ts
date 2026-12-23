// `qualitylayer sessions` and `task wake` as an agent runs them: real processes, a real local server
// and a real agent host. The stand-in named `claude` is the agent whose chat holds the person's words.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdirSync, realpathSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import {
  createRun,
  readHost,
  readLaunch,
  readRun,
  startHost,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import {
  type AgentJob,
  agentAnswers,
  agentJobs,
  agentProgram,
  runInAgent,
  typedIn,
} from "../helpers/agentProcess.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { BINARY, ensureBuilt, type RunResult, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { recordingAgent, stopWakeSession, typedText, until } from "../helpers/wakeSession.ts"
import { budget } from "../helpers/windowsBudget.ts"

const CHAT = "the-persons-chat"

let repo: TmpRepo
let ctx: Ctx
let server: Cockpit
let typed: string
const runs: string[] = []

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  ctx = realCtx({ env: repo.env, cwd: repo.repo })
  typed = join(repo.root, "typed.txt")
  repo.env.SHELL = "/bin/sh"
  repo.env.QUALITYLAYER_CODEX_BIN = recordingAgent(repo.root, typed)
  server = await startCockpit(repo)
}, budget(240_000))

afterAll(async () => {
  for (const id of runs) await stopWakeSession(ctx, id)
  await server?.stop()
  repo?.cleanup()
}, budget(60_000))

const chat = (session: string, ...said: string[]) => typedIn(repo, session, ...said)

const jsonOf = async (answers: Promise<RunResult[]>) => (await answers).map(({ json }) => json)

/** The commands as an agent outside the App runs them in this chat. */
const inChat = (session: string, jobs: AgentJob[]) =>
  jsonOf(runInAgent(repo, jobs, { env: { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: session } }))

async function startRun(name: string, agent: string) {
  const made = createRun(ctx.home, {
    agent: "codex",
    cwd: repo.repo,
    purpose: { kind: "terminal" },
    idempotencyKey: name,
    settings: { perm: "own", typeFrom: "keyPaired", onQuit: "keep", model: "some-model" },
  })
  runs.push(made.id)
  updateRun(ctx.home, made.id, made.generation, { nativeSession: `native-${name}` })
  writeLaunch(ctx.home, made.id, {
    argv: [agent],
    cwd: repo.repo,
    env: { ...repo.env, QUALITYLAYER_RUN: made.id },
    cols: 40,
    rows: 10,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  await startHost(ctx.home, made.id, [BINARY, "agent-host", "--run", made.id])
  await until(() => readRun(ctx.home, made.id)?.status === "running")
  return readRun(ctx.home, made.id) as RunRecord
}

/** The session has ended a turn and waits. */
function settle({ id }: RunRecord) {
  const run = readRun(ctx.home, id) as RunRecord
  const caller = readHost(ctx.home, id)?.lead
  if (!caller) throw new Error("no owned lead")
  const sequence = (run.eventSequence ?? 0) + 2
  const stop = { generation: run.generation, sequence, at: new Date().toISOString() }
  updateRun(ctx.home, id, run.generation, {
    eventSequence: sequence,
    lastPrompt: { generation: run.generation, sequence: sequence - 1 },
    runEvents: [
      {
        ...stop,
        nativeSession: run.nativeSession ?? "",
        event: "Stop",
        caller,
        lead: true,
        accepted: true,
      },
    ],
  })
}

const messageOf = (reply: Record<string, unknown> | undefined) =>
  String((reply?.error as { message?: string } | undefined)?.message ?? JSON.stringify(reply))

test(
  "an agent lists the sessions, and steers one only with what the person typed in its own chat",
  async () => {
    const target = await startRun("target", recordingAgent(repo.root, typed))
    settle(target)
    const said = "Use the new API everywhere."
    chat(CHAT, `Tell the codex session this: ${said} Then stop it.`)
    chat("another-chat", "Unrelated")
    const id = target.id.slice(0, 8)

    const [listed, none, invented, part, elsewhere, copied, helper, unknown, sent] = [
      ...(await inChat(CHAT, [
        { args: ["sessions", "list"] },
        { args: ["sessions", "stop", id] },
        { args: ["sessions", "send", id, "--asked", "Delete the old API."] },
        { args: ["sessions", "send", id, "--asked", "Use the new API"] },
        {
          args: ["sessions", "send", id, "--asked", said],
          env: { CLAUDE_CODE_SESSION_ID: "another-chat" },
        },
        { args: ["sessions", "send", id, "--asked", said], env: { QUALITYLAYER_RUN: target.id } },
        { args: ["sessions", "send", id, "--asked", said], helper: CHAT },
        { args: ["sessions", "stop", id, "--force", "--asked", "Then stop it."] },
        { args: ["sessions", "send", id, "--asked", said] },
      ])),
    ]

    expect(listed).toMatchObject({
      ok: true,
      sessions: [
        {
          id: target.id,
          agent: "codex",
          model: "some-model",
          state: expect.stringContaining("Idle"),
        },
      ],
    })
    expect(messageOf(none)).toContain("Only the person stops an agent session")
    for (const refused of [invented, part, elsewhere])
      expect(messageOf(refused)).toContain("not whole sentences the person typed")
    expect(messageOf(copied)).toContain("names another session")
    expect(messageOf(helper)).toContain("A helper cannot decide")
    expect(messageOf(unknown)).toContain("usage: qualitylayer sessions stop")
    expect(sent).toMatchObject({ ok: true, state: "delivered", sent: said })
    await until(() => typedText(typed).includes(said))
    expect(typedText(typed).split("\x1b[200~")).toHaveLength(2)
    expect(typedText(typed)).not.toContain("Delete")

    const [stopped, again] = await inChat(CHAT, [
      { args: ["sessions", "stop", id, "--asked", "Then stop it"] },
      { args: ["sessions", "stop", id, "--asked", "Then stop it"] },
    ])
    expect(stopped).toMatchObject({ ok: true, stopped: true })
    expect(again).toMatchObject({ ok: true, message: "This session had already stopped." })
    expect(readRun(ctx.home, target.id)?.status).toBe("stopped")
    // No record of its conversation is left on this computer, so it is not offered to resume.
    const [all] = await inChat(CHAT, [{ args: ["sessions", "list", "--all"] }])
    expect(all).toMatchObject({ ok: true, sessions: [] })
  },
  budget(120_000),
)

test(
  "a session of the App cannot write to or stop itself, nor pass as another",
  async () => {
    const other = await startRun("other", recordingAgent(repo.root, typed))
    settle(other)
    const before = typedText(typed)
    chat("native-lead", "Go on with the work.")
    const words = ["--asked", "Go on with the work."]
    const lead = createRun(ctx.home, {
      agent: "claude-code",
      cwd: repo.repo,
      purpose: { kind: "terminal" },
      idempotencyKey: "lead",
    })
    runs.push(lead.id)
    updateRun(ctx.home, lead.id, lead.generation, { nativeSession: "native-lead" })
    const file = agentJobs(repo, [
      { args: ["sessions", "send", lead.id, ...words] },
      { args: ["sessions", "stop", lead.id, ...words] },
      { args: ["sessions", "send", other.id, ...words], env: { QUALITYLAYER_RUN: other.id } },
      { args: ["sessions", "send", other.id, ...words], helper: "native-lead" },
      { args: ["sessions", "send", lead.id, ...words], env: { QUALITYLAYER_RUN: "" } },
    ])
    const env = {
      CLAUDECODE: "1",
      CLAUDE_CODE_SESSION_ID: "native-lead",
      QL_JOBS: file,
      QL_STAY: "1",
    }
    writeLaunch(ctx.home, lead.id, {
      argv: agentProgram(repo),
      cwd: repo.repo,
      env: { ...repo.env, QUALITYLAYER_RUN: lead.id, ...env },
      cols: 40,
      rows: 10,
      colors: { fg: 0, bg: 0xffffff, cursor: 0 },
    })
    await startHost(ctx.home, lead.id, [BINARY, "agent-host", "--run", lead.id])
    const answers = await jsonOf(agentAnswers(file))
    const [send, stop, copied, helper, unmarked] = answers.map(messageOf)
    for (const refused of [send, stop, unmarked]) expect(refused).toContain("write to itself")
    expect(copied).toContain("names another session")
    expect(helper).toContain("A helper cannot decide")
    expect(typedText(typed)).toBe(before)
    expect(readRun(ctx.home, lead.id)?.status).toBe("running")
  },
  budget(120_000),
)

test(
  "task wake says when nothing waits, and leaves a session the person stopped alone",
  async () => {
    const created = await repo.run(["task", "start", "Rename the export", "--json"])
    const id = String(created.json.id)
    const task = String(created.json.task)
    const [idle] = await inChat(CHAT, [{ args: ["task", "wake", task] }])
    expect(idle).toMatchObject({
      ok: true,
      woken: false,
      message: expect.stringContaining("Nothing"),
    })

    const run = createRun(ctx.home, {
      agent: "codex",
      cwd: repo.repo,
      purpose: { kind: "task", task: id },
      idempotencyKey: "stopped-by-the-person",
    })
    updateRun(ctx.home, run.id, run.generation, {
      status: "stopped",
      nativeSession: "native-stopped",
      recovery: { generation: run.generation, state: "cancelled", at: new Date().toISOString() },
    })
    const [left] = await inChat(CHAT, [{ args: ["task", "wake", task] }])
    expect(messageOf(left)).toContain(`sessions resume ${run.id}`)
  },
  budget(60_000),
)

test(
  "a stopped session resumes with its conversation, and a new model waits for the turn to end",
  async () => {
    const run = await startRun("kept", recordingAgent(repo.root, typed))
    settle(run)
    // Codex keeps a conversation under the day it began.
    const day = new Date().toISOString().slice(0, 10).split("-")
    const records = join(repo.home, ".codex", "sessions", ...day)
    mkdirSync(records, { recursive: true })
    const meta = { id: "native-kept", cwd: realpathSync(repo.repo) }
    writeFileSync(
      join(records, "rollout-fixture-native-kept.jsonl"),
      [
        { type: "session_meta", payload: meta },
        { type: "event_msg", payload: { type: "user_message", message: "Rename it" } },
        { type: "event_msg", payload: { type: "agent_message", message: "Renamed." } },
      ]
        .map((row) => `${JSON.stringify({ timestamp: new Date().toISOString(), ...row })}\n`)
        .join(""),
    )
    const said = `Stop session ${run.id.slice(0, 8)}, then resume it and switch it to gpt-6.1-sol on low`
    chat(CHAT, said)
    const asked = ["--asked", said]
    const [up, stopped, all, silent, resumed] = await inChat(CHAT, [
      { args: ["sessions", "resume", run.id, ...asked] },
      { args: ["sessions", "stop", run.id, ...asked] },
      { args: ["sessions", "list", "--all"] },
      { args: ["sessions", "resume", run.id] },
      { args: ["sessions", "resume", run.id, ...asked] },
    ])
    expect(messageOf(up)).toContain("is running")
    expect(stopped).toMatchObject({ ok: true, stopped: true })
    expect(all?.sessions).toContainEqual(
      expect.objectContaining({ id: run.id, state: "Stopped", model: "some-model" }),
    )
    expect(messageOf(silent)).toContain("Only the person resumes")
    expect(resumed).toMatchObject({ ok: true, status: "running" })
    expect(readRun(ctx.home, run.id)).toMatchObject({ generation: 2, nativeSession: "native-kept" })
    expect(readLaunch(ctx.home, run.id).argv.join(" ")).toContain("native-kept")

    const choice = ["--model", "gpt-6.1-sol", "--effort", "low"]
    const [busy, wrong] = await inChat(CHAT, [
      { args: ["sessions", "set", run.id, ...choice, ...asked] },
      { args: ["sessions", "set", run.id, "--model", "two words", ...asked] },
    ])
    expect(busy).toMatchObject({
      ok: true,
      applied: false,
      message: expect.stringContaining("turn"),
    })
    expect(messageOf(wrong)).toContain("Invalid model")
    settle(run)
    await until(() => readRun(ctx.home, run.id)?.generation === 3)
    await until(() => readRun(ctx.home, run.id)?.status === "running")
    expect(readRun(ctx.home, run.id)?.settings).toMatchObject({
      model: "gpt-6.1-sol",
      effort: "low",
    })
  },
  budget(120_000),
)
