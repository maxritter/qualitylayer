// How the plugins QualityLayer generates for Pi, Oh My Pi and OpenCode report the end of a turn. The
// events are the ones the published programs send (Pi 1.11, Oh My Pi 19.8, OpenCode 2.6), in their
// order: a fake that names an event the program does not have proves nothing.

import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { nativeIntegrationFiles } from "../../src/core/install/native-integrations.ts"

const NAMES = [
  "QUALITYLAYER_SESSION_HOOKS",
  "QUALITYLAYER_AGENT",
  "QUALITYLAYER_NATIVE_PID",
  "PI_SESSION_ID",
]
const saved = NAMES.map((name) => [name, process.env[name]] as const)
const root = mkdtempSync(join(tmpdir(), "ql-turn-end-"))
beforeEach(() => {
  delete process.env.QUALITYLAYER_SESSION_HOOKS
})
afterAll(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  rmSync(root, { recursive: true, force: true })
})

type Handler = (event: object, ctx: object) => Promise<unknown> | unknown
let made = 0

/** The generated plugin beside a stand-in binary, whose Stop hook asks a clean turn to go on. */
async function plugin(agent: "pi" | "oh-my-pi" | "opencode") {
  const dir = join(root, `${agent}-${made++}`)
  mkdirSync(dir)
  const binary = join(dir, "cli")
  const log = join(dir, "stops.ndjson")
  writeFileSync(
    binary,
    `#!${process.execPath}
import { appendFileSync } from "node:fs"
let text = ""
for await (const chunk of process.stdin) text += chunk
const { reason, stop_reason } = JSON.parse(text || "{}")
if (process.argv[3] === "stop") {
  appendFileSync(${JSON.stringify(log)}, JSON.stringify({ reason, stop_reason }) + "\\n")
  if (!reason && !stop_reason) console.log(JSON.stringify({ decision: "block", reason: "GO_ON" }))
}
`,
  )
  chmodSync(binary, 0o755)
  const stub = join(dir, "stub.mjs")
  writeFileSync(
    stub,
    "export const Plugin = { define: (x) => x }; export const Type = new Proxy({}, { get: () => () => ({}) })\n",
  )
  const files = nativeIntegrationFiles(binary, {
    agent,
    label: agent,
    skills: join(dir, "skills"),
  })
  const entry = files.find((file) => file.path.endsWith("index.ts"))
  if (!entry) throw new Error("Missing native integration")
  mkdirSync(dirname(entry.path), { recursive: true })
  const url = JSON.stringify(pathToFileURL(stub).href)
  writeFileSync(entry.path, entry.text.replace('"@opencode/plugin"', url).replace('"typebox"', url))
  const stops = (): object[] =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : []
  return { dir, stops, load: (await import(pathToFileURL(entry.path).href)).default }
}

async function piLike(agent: "pi" | "oh-my-pi", kind: "main" | "sub" = "main") {
  const { dir, stops, load } = await plugin(agent)
  const handlers = new Map<string, Handler>()
  const sent: string[] = []
  load({
    registerTool: () => {},
    on: (name: string, handler: Handler) => handlers.set(name, handler),
    sendMessage: (message: { content: string }) => sent.push(message.content),
  })
  const ctx = {
    cwd: dir,
    isIdle: () => true,
    agent: { kind },
    sessionManager: { getSessionId: () => "s-1", getSessionFile: () => join(dir, "s.jsonl") },
  }
  const fire = async (type: string, event: object = {}) =>
    handlers.get(type)?.({ type, ...event }, ctx)
  return { handlers, stops, sent, fire }
}

const answer = (stopReason: string) => ({ role: "assistant", stopReason })

describe("Pi", () => {
  test("a clean end goes on, and Esc in the turn that went on is recorded", async () => {
    const pi = await piLike("pi")
    await pi.fire("before_agent_start", { prompt: "build" })
    await pi.fire("agent_end", { messages: [answer("stop")] })
    expect(await pi.fire("agent_before_settle", { outcome: "completed" })).toMatchObject({
      continue: true,
      entries: [{ content: "GO_ON" }],
    })
    // Pi goes on without `before_agent_start`; an aborted run skips `agent_before_settle`.
    await pi.fire("agent_end", { messages: [answer("aborted")] })
    await pi.fire("agent_settled", { aborted: true })
    expect(pi.stops()).toEqual([{}, { reason: "interrupted" }])
    expect(pi.sent).toEqual([])
  })

  test("Esc while the Stop hook runs ends the turn", async () => {
    const pi = await piLike("pi")
    await pi.fire("before_agent_start", { prompt: "build" })
    await pi.fire("agent_end", { messages: [answer("stop")] })
    await pi.fire("agent_before_settle", { outcome: "completed" })
    await pi.fire("agent_settled", { aborted: true })
    expect(pi.stops()).toEqual([{}, { reason: "interrupted" }])
    expect(pi.sent).toEqual([])
  })

  test("a turn that ended on a provider error says so and is not sent on", async () => {
    const pi = await piLike("pi")
    await pi.fire("before_agent_start", { prompt: "build" })
    await pi.fire("agent_end", { messages: [answer("error")] })
    expect(await pi.fire("agent_before_settle", { outcome: "error" })).toBeUndefined()
    await pi.fire("agent_settled", { aborted: false })
    expect(pi.stops()).toEqual([{ stop_reason: "error" }])
  })
})

describe("Oh My Pi", () => {
  const settle = (stopReason: string) => ({
    messages: [answer(stopReason)],
    last_assistant_message: answer(stopReason),
    signal: new AbortController().signal,
  })

  test("its own stop event sends a clean turn on, and Esc in that turn is recorded", async () => {
    const omp = await piLike("oh-my-pi")
    expect(omp.handlers.has("agent_before_settle")).toBe(false)
    expect(omp.handlers.has("agent_settled")).toBe(false)
    await omp.fire("before_agent_start", { prompt: "build" })
    expect(await omp.fire("session_stop", settle("stop"))).toEqual({
      decision: "block",
      reason: "GO_ON",
    })
    await omp.fire("agent_end", { messages: [answer("stop")], willContinue: true })
    // An aborted run skips `session_stop`. `agent_end` carries the whole session.
    await omp.fire("agent_end", { messages: [answer("stop"), answer("aborted")] })
    expect(omp.stops()).toEqual([{}, { reason: "interrupted" }])
    // The next turn ends on its own although the session still holds the aborted answer.
    await omp.fire("before_agent_start", { prompt: "continue" })
    expect(await omp.fire("session_stop", settle("stop"))).toMatchObject({ decision: "block" })
    expect(omp.sent).toEqual([])
  })

  test("a provider error says so once, and Esc while the Stop hook runs ends the turn", async () => {
    const omp = await piLike("oh-my-pi")
    await omp.fire("before_agent_start", { prompt: "build" })
    expect(await omp.fire("session_stop", settle("error"))).toBeUndefined()
    await omp.fire("agent_end", { messages: [answer("error")] })
    expect(omp.stops()).toEqual([{ stop_reason: "error" }])
    await omp.fire("before_agent_start", { prompt: "again" })
    const esc = { ...settle("stop"), signal: AbortSignal.abort() }
    expect(await omp.fire("session_stop", esc)).toBeUndefined()
    await omp.fire("agent_end", { messages: [answer("stop")] })
    expect(omp.stops().slice(1)).toEqual([{}, { reason: "interrupted" }])
    expect(omp.sent).toEqual([])
  })

  test("a subagent's end is not the lead's", async () => {
    const sub = await piLike("oh-my-pi", "sub")
    await sub.fire("agent_end", { messages: [answer("stop")] })
    expect(sub.stops()).toEqual([])
  })
})

test("OpenCode: each way its execution ends is reported once, and only a clean one is sent on", async () => {
  const { dir, stops, load } = await plugin("opencode")
  const prompts: unknown[] = []
  let finished = () => {}
  const done = new Promise<void>((resolve) => {
    finished = resolve
  })
  const turn = (sessionID: string, end: string, extra: object = {}, step = true) =>
    ["execution.started", ...(step ? ["step.started", "step.ended"] : []), `execution.${end}`].map(
      (type) => ({ type: `session.${type}`, data: { sessionID, ...extra } }),
    )
  const dispose = await load.setup({
    location: { directory: dir },
    tool: { transform: async () => {}, hook: async () => {} },
    shell: { hook: async () => {} },
    permission: { hook: async () => {} },
    session: { hook: async () => {}, prompt: async (input: unknown) => prompts.push(input) },
    event: {
      subscribe: async function* () {
        yield* turn("ses_clean", "succeeded")
        yield* turn("ses_error", "failed", { error: { message: "401" } })
        yield* turn("ses_esc", "interrupted", { reason: "user" })
        // A server that closes resumes the turn later; a compaction alone was no turn.
        yield* turn("ses_closing", "interrupted", { reason: "shutdown" })
        yield* turn("ses_compact", "succeeded", {}, false)
        finished()
      },
    },
  })
  await done
  expect(stops()).toEqual([{}, { stop_reason: "error" }, { reason: "interrupted" }])
  expect(prompts).toEqual([
    {
      sessionID: "ses_clean",
      text: "GO_ON",
      delivery: "queue",
      metadata: { qualitylayerContinuation: true },
    },
  ])
  await dispose()
})

test("the Stop hook gets longer than the others: it may check the turn's code first", async () => {
  const limits: number[] = []
  const real = globalThis.setTimeout
  globalThis.setTimeout = ((run: () => void, ms: number) => {
    limits.push(ms)
    return real(run, ms)
  }) as typeof setTimeout
  try {
    for (const [agent, end] of [
      ["pi", "agent_before_settle"],
      ["oh-my-pi", "session_stop"],
    ] as const) {
      const { fire } = await piLike(agent)
      await fire("session_start")
      await fire(end, {})
    }
  } finally {
    globalThis.setTimeout = real
  }
  // The code check alone may take 8 s; Oh My Pi ends a handler at 30 s.
  expect(limits).toEqual([5000, 15_000, 5000, 15_000])
})
