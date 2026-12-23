// The acceptance test of Automations, step by step (A1 to A10 of the approved Plan), as one scripted
// run in a temporary home: a local receiver (`Bun.serve`), a command script, a
// stand-in agent for planning, the built binary and its local server. No real agent takes part.
// The tests share one world and run in order, as the Plan's steps do.

import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { createHash, createHmac } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { listRuns } from "../../src/core/run/registry.ts"
import { findChrome, launchChrome } from "../helpers/chrome.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(240_000)

type Json = Record<string, unknown>
type Payload = {
  id: string
  event: string
  at: string
  version: number
  project: { id: string; name: string }
  task: { id: string; slug: string; title: string; type: string; step: string; link: string }
  data: Record<string, unknown>
}
type Hit = { path: string; headers: Record<string, string>; body: string }

let world: TmpRepo
let cockpit: Cockpit
let receiver: { hits: Hit[]; port: number; stop(): void; up: boolean }
let otherRepo = ""
const handsOff: { args: string[]; changed: string[] }[] = []

const homeOf = () => world.env.QUALITYLAYER_HOME as string
const commandOut = () => join(world.root, "command-out.ndjson")
const commandEvents = () => join(world.root, "command-events.txt")
const urlOf = (path = "/hook") => `http://127.0.0.1:${receiver.port}${path}`

/** Poll until `read` gives something, for as long as a delivery to a local port can take. */
// Only a hang reaches the limit (inside the 240 s case limit): a spawned command may take its time.
async function until<T>(what: string, read: () => T | Promise<T> | undefined, ms = 120_000) {
  const deadline = Date.now() + ms
  for (;;) {
    const found = await read()
    if (found !== undefined && found !== false && found !== null) return found
    if (Date.now() > deadline) throw new Error(`gave up waiting for ${what}`)
    await Bun.sleep(40)
  }
}

/** A `Bun.serve` receiver on a port of its own; `stop` closes it for real, `again` reopens that port. */
function startReceiver(port = 0, hits: Hit[] = []) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    async fetch(request) {
      hits.push({
        path: new URL(request.url).pathname,
        headers: Object.fromEntries(request.headers),
        body: await request.text(),
      })
      return new Response("ok")
    },
  })
  return {
    hits,
    port: server.port as number,
    up: true,
    stop() {
      server.stop(true)
      this.up = false
    },
  }
}

const bodiesAt = (path: string): Payload[] =>
  receiver.hits.filter((hit) => hit.path === path).map((hit) => JSON.parse(hit.body) as Payload)
const commandBodies = (): Payload[] =>
  existsSync(commandOut())
    ? readFileSync(commandOut(), "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as Payload)
    : []

// ---------------------------------------------------------------------------------- the world

/** Every gate and question record of every task of this home, by path: what a person decided or said. */
function personsRecords(): Record<string, string> {
  const found: Record<string, string> = {}
  const projects = join(homeOf(), "projects")
  if (!existsSync(projects)) return found
  for (const project of readdirSync(projects)) {
    const tasks = join(projects, project, "tasks")
    if (!existsSync(tasks)) continue
    for (const task of readdirSync(tasks))
      for (const file of readdirSync(join(tasks, task)))
        if (
          /^(gate|question)[^/]*\.json$/.test(file) ||
          /^(gate|question)[^/]*\.ndjson$/.test(file)
        ) {
          const path = join(tasks, task, file)
          found[path] = createHash("sha256").update(readFileSync(path)).digest("hex")
        }
  }
  return found
}

/**
 * The binary as a script runs it. Every `automations` and `task start` call keeps the person's gate
 * and question records as they were: the records before and after are compared (A10 reads the list).
 */
async function run(args: string[], options: { cwd?: string; env?: Record<string, string> } = {}) {
  const watched = args[0] === "automations" || (args[0] === "task" && args[1] === "start")
  const before = watched ? personsRecords() : {}
  const result = await world.run(args, options)
  if (watched) {
    const after = personsRecords()
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
      (path) => before[path] !== after[path],
    )
    handsOff.push({ args, changed })
  }
  return result
}

const STAND_IN = `import { appendFileSync } from "node:fs"
if (process.argv.includes("--version")) {
  console.log("codex-cli 0.162.1")
  process.exit(0)
}
appendFileSync(
  process.env.QL_STANDIN_LOG as string,
  \`\${JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), task: process.env.QUALITYLAYER_TASK })}\\n\`,
)
setInterval(() => {}, 1000)
`

beforeAll(async () => {
  world = await tmpRepo()
  world.env.SHELL = "/bin/sh"
  // The stand-in is the planning agent of A9; the receiver and the script are this test's own.
  world.env.QUALITYLAYER_CODEX_BIN = fakeExecutable(world.root, "codex", STAND_IN)
  world.env.QL_STANDIN_LOG = join(world.root, "stand-in.jsonl")
  mkdirSync(join(world.home, ".qualitylayer"), { recursive: true })
  writeFileSync(
    join(world.home, ".qualitylayer", "config.json"),
    // The person answers in the App; without the choice a machine with no screen (CI on Linux)
    // would start a script's task in the terminal, and no card would wait.
    JSON.stringify({
      answers: "app",
      answerPlaceChosen: true,
      planning: { defaults: { agent: "codex" } },
    }),
  )
  receiver = startReceiver()
  writeFileSync(
    join(world.root, "on-event.sh"),
    `#!/bin/sh\ncat >> "${commandOut()}"\nprintf '\\n' >> "${commandOut()}"\nprintf '%s\\n' "$QUALITYLAYER_EVENT" >> "${commandEvents()}"\n`,
    { mode: 0o755 },
  )
  // A second project on this computer, for an automation limited to it. Its task exists before any
  // automation does, so it tells nobody.
  otherRepo = join(world.root, "other")
  mkdirSync(otherRepo)
  await world.git(["init", "--quiet", "--initial-branch=main"], otherRepo)
  writeFileSync(join(otherRepo, "README.md"), "# other\n")
  await world.git(["add", "README.md"], otherRepo)
  await world.git(
    ["-c", "user.email=t@example.invalid", "-c", "user.name=T", "commit", "--quiet", "-m", "init"],
    otherRepo,
  )
  const registered = await world.run(["task", "start", "Seed the other project"], {
    cwd: otherRepo,
  })
  expect(registered.json.ok).toBe(true)
  cockpit = await startCockpit(world)
}, 240_000)

/** The planning run of A9 ends with the test: its stand-in agent only waits. */
async function stopRuns() {
  const cookie = (await cockpit.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  for (const entry of listRuns(homeOf()))
    await cockpit.api(`/api/agent-runs/${entry.id}/control`, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({ action: "stop", generation: entry.generation }),
    })
  const deadline = Date.now() + 20_000
  while (
    Date.now() < deadline &&
    listRuns(homeOf()).some((entry) => !["stopped", "failed"].includes(entry.status))
  )
    await Bun.sleep(50)
}

afterAll(async () => {
  receiver?.stop()
  await stopRuns().catch(() => {})
  await cockpit?.kill()
  world?.cleanup()
})

/**
 * In the page: what is wrong with the failed lines of Recent deliveries. A result has to sit inside
 * its line and be drawn over neither the event's name nor the receiver. Empty when all is well.
 */
const RESULT_OVERLAPS = `(() => {
  const box = (el) => el.getBoundingClientRect()
  const over = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
  const lines = [...document.querySelectorAll('.au-log li.bad')]
  if (lines.length === 0) return ['no failed line']
  return lines.flatMap((li) => {
    const result = box(li.querySelector('.au-res'))
    const wrong = []
    if (result.left < box(li).left - 1) wrong.push('result starts before its line')
    if (result.right > box(li).right + 1) wrong.push('result ends after its line')
    if (over(result, box(li.querySelector('code')))) wrong.push('result over the event')
    if (over(result, box(li.querySelector('.au-to')))) wrong.push('result over the receiver')
    return wrong
  })
})()`

/**
 * In the page: the lines of Recent deliveries whose result text does not end at the line's right
 * edge. A result box that fills its column but leaves its text at the start (a short `200` or
 * `exit 0` drifting left, away from the other results) is listed. Empty when all is well.
 */
const RESULTS_NOT_AT_END = `(() => {
  const lines = [...document.querySelectorAll('.au-log li')]
  if (lines.length === 0) return ['no line']
  return lines
    .filter((li) => Math.abs(li.querySelector('.au-res-t').getBoundingClientRect().right - li.getBoundingClientRect().right) > 1)
    .map((li) => li.querySelector('.au-res-t').textContent)
})()`

/** The person's side of the App: the task's id as the routes name it. */
const taskRoute = (slug: string) => encodeURIComponent(`${state.project}~${slug}`)

/**
 * The agent asks one question and waits for it (`question ask`, as in a real session); the person
 * answers it in the App over HTTP, as the card does. Returns the question's words and the answer.
 */
async function askAndAnswer(slug: string) {
  const ask = {
    id: "format",
    question: "Which export format?",
    choices: ["Plain text MARKER-ANSWER-7731", "Rich text"],
    recommended: 0,
    ahead: 1,
  }
  const first = await run(["question", "ask", JSON.stringify(ask), "--task", slug])
  expect(first.json).toMatchObject({ ok: true, status: "waiting", id: ask.id })
  await until("the card showing the question", async () => {
    const detail = (await cockpit.json(`/api/tasks/${taskRoute(slug)}`)).task as {
      question: { id: string } | null
    }
    return detail.question?.id === ask.id ? true : undefined
  })
  const answered = await cockpit.api(`/api/tasks/${taskRoute(slug)}/question/answer`, {
    method: "POST",
    body: JSON.stringify({ id: ask.id, choice: 0 }),
  })
  expect((await answered.json()).ok).toBe(true)
  const picked = await run(["question", "ask", JSON.stringify(ask), "--task", slug])
  expect(picked.json).toMatchObject({ ok: true, status: "answered" })
  return ask
}

const state: {
  urlId: string
  secret: string
  commandId: string
  otherId: string
  task: string
  slug: string
  task2: string
  slug2: string
  task3: string
  project: string
  /** The gate and question records as the scripted person left them (end of A5). */
  left: Record<string, string>
} = {
  left: {},
  task3: "",
  urlId: "",
  secret: "",
  commandId: "",
  otherId: "",
  task: "",
  slug: "",
  task2: "",
  slug2: "",
  project: "",
}

describe("Automations, from adding one to a task that is never held up", () => {
  test("A1", async () => {
    const url = await run(["automations", "add", "--url", urlOf("/hook")])
    expect(url.code).toBe(0)
    expect(url.json).toMatchObject({ ok: true, kind: "url", on: true, events: "all" })
    state.urlId = String(url.json.id)
    state.secret = String(url.json.secret)
    expect(state.urlId).toMatch(/^au_/)
    expect(state.secret.length).toBeGreaterThan(16)

    const script = `sh "${join(world.root, "on-event.sh")}"`
    const command = await run(["automations", "add", "--command", script])
    expect(command.code).toBe(0)
    expect(command.json).toMatchObject({ ok: true, kind: "command", on: true, events: "all" })
    state.commandId = String(command.json.id)

    // A third, limited to the other project (A3 shows it receives nothing).
    const limited = await run([
      "automations",
      "add",
      "--url",
      urlOf("/other"),
      "--projects",
      basename(otherRepo),
    ])
    expect(limited.code).toBe(0)
    state.otherId = String(limited.json.id)

    const listed = await run(["automations", "list"])
    const rows = listed.json.automations as Json[]
    expect(rows.map((row) => row.id)).toEqual([state.urlId, state.commandId, state.otherId])
    expect(rows[0]).toMatchObject({ kind: "url", target: urlOf("/hook"), on: true, events: "all" })
    expect(rows[1]).toMatchObject({ kind: "command", target: script, on: true, events: "all" })
    expect(rows[2]?.projects).not.toBe("all")
    // The list masks the signing secret; `automations secret` shows it.
    expect(JSON.stringify(listed.json)).not.toContain(state.secret)
  })

  test("A2", async () => {
    const started = await run(["task", "start", "Add CSV export"])
    expect(started.code).toBe(0)
    expect(started.json).toMatchObject({
      ok: true,
      title: "Add CSV export",
      step: "plan",
      planning: "waiting",
    })
    state.task = String(started.json.id)
    state.slug = String(started.json.task)
    state.project = state.task.slice(0, state.task.indexOf("~"))

    const tasks = await run(["tasks"], {})
    const mine = (tasks.json.tasks as Json[]).find((task) => task.id === state.task)
    expect(mine).toMatchObject({ id: state.task, step: "plan", title: "Add CSV export" })

    // No agent process was started: no run, no session, no stand-in call.
    expect(listRuns(homeOf())).toEqual([])
    expect(existsSync(world.env.QL_STANDIN_LOG as string)).toBe(false)
    expect(
      existsSync(join(homeOf(), "projects", state.project, "tasks", state.slug, "session.json")),
    ).toBe(false)
  })

  test("A3", async () => {
    const created = await until("task.created at the URL", () => bodiesAt("/hook")[0])
    const sent = receiver.hits.find((hit) => hit.path === "/hook") as Hit
    expect(bodiesAt("/hook").filter((body) => body.event === "task.created")).toHaveLength(1)

    // The signature checks out with the automation's secret.
    const signature = sent.headers["qualitylayer-signature"] ?? ""
    const [t, v1] = signature.split(",").map((part) => part.slice(part.indexOf("=") + 1))
    expect(signature).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/)
    expect(v1).toBe(createHmac("sha256", state.secret).update(`${t}.${sent.body}`).digest("hex"))
    expect(sent.headers["content-type"]).toContain("application/json")
    expect(sent.headers["qualitylayer-event"]).toBe("task.created")
    expect(sent.headers["qualitylayer-delivery"]).toBe(created.id)

    // The body names the project and the task's id, title, step and link.
    expect(created).toMatchObject({
      event: "task.created",
      version: 1,
      project: { id: state.project, name: basename(world.repo) },
      task: { id: state.task, title: "Add CSV export", step: "plan", type: "feature" },
    })
    expect(created.task.link).toBe(
      `http://127.0.0.1:${cockpit.port}/#/task/${encodeURIComponent(state.task)}`,
    )

    // The command's file holds the same body, and the command heard the event's name.
    const fromCommand = await until("the command's file", () => commandBodies()[0])
    expect(fromCommand).toEqual(created)
    expect(readFileSync(commandEvents(), "utf8").trim().split("\n")).toEqual(["task.created"])

    // The automation limited to the other project received nothing.
    expect(bodiesAt("/other")).toEqual([])
    const log = await run(["automations", "log", state.otherId])
    expect(log.json.log).toEqual([])
  })

  test("A4", async () => {
    const asked = { done: false }
    const trace = await runAgent(world, "", {
      answers: "app",
      build: true,
      onLabel: async (label) => {
        if (label !== "plan" || asked.done) return
        asked.done = true
        await askAndAnswer(state.slug)
      },
    })
    // The scripted agent and the scripted person (the App's approve over HTTP) reached shipped.
    expect(trace.final.json).toMatchObject({ ok: true, done: true })
    expect(trace.phases.filter(Boolean)).toEqual([
      "plan",
      "stop:implement",
      "implement",
      "verify",
      "final",
    ])
    await until("task.shipped at the URL and in the command's file", () =>
      [bodiesAt("/hook"), commandBodies()].every((bodies) =>
        bodies.some((body) => body.event === "task.shipped" && body.task.id === state.task),
      ),
    )

    const story = (bodies: Payload[]) => bodies.filter((body) => body.task.id === state.task)
    const atUrl = story(bodiesAt("/hook"))
    // Each event has its own id, and they were told in the order they happened.
    expect(new Set(atUrl.map((body) => body.id)).size).toBe(atUrl.length)
    const times = atUrl.map((body) => Date.parse(body.at))
    expect(times).toEqual([...times].sort((a, b) => a - b))
    // The command was told the same events in the same order.
    expect(story(commandBodies())).toEqual(atUrl)
    // What the person answered stays on this computer: no payload carries it.
    expect(JSON.stringify(atUrl)).not.toContain("MARKER-ANSWER")
    expect(JSON.stringify(atUrl)).not.toContain("Rich text")

    const question = atUrl.find((body) => body.event === "question.asked")
    expect(question?.data).toEqual({ count: 1, questions: ["Which export format?"] })
    expect(atUrl.find((body) => body.event === "question.answered")?.data).toEqual({
      question: "Which export format?",
    })
    expect(atUrl.find((body) => body.event === "task.verified")?.data).toEqual({ round: 1 })
    expect(atUrl.find((body) => body.event === "task.shipped")?.data).toEqual({ slices: 2 })

    const told = atUrl.map((body) =>
      body.event === "task.step_changed"
        ? `${body.event} ${body.data.from}>${body.data.to}`
        : typeof body.data.for === "string"
          ? `${body.event} ${body.data.for}`
          : body.event,
    )
    expect(told).toEqual([
      "task.created",
      "question.asked",
      "question.answered",
      "approval.requested plan",
      "approval.decided plan",
      "task.step_changed plan>implement",
      "task.step_changed implement>verify",
      "task.verified",
      "approval.requested verify",
      "approval.decided verify",
      "task.step_changed verify>shipped",
      "task.shipped",
    ])
    expect(
      atUrl
        .filter((body) => body.event === "approval.decided")
        .map((body) => [body.data.for, body.data.decision]),
    ).toEqual([
      ["plan", "approved"],
      ["verify", "approved"],
    ])
  })

  test("A5", async () => {
    const before = bodiesAt("/hook").length
    const port = receiver.port
    receiver.stop()

    // The receiver is down: the task is started, the agent takes it on to the Plan's approval, and
    // every command returns as it would with nobody listening.
    const started = await run(["task", "start", "Fix the export header"])
    expect(started.json).toMatchObject({ ok: true, step: "plan" })
    state.task2 = String(started.json.id)
    state.slug2 = String(started.json.task)
    const trace = await runAgent(world, "", { gate: leaveAtPlan, build: true })
    expect(
      trace.steps.every((step) => step.result.json.ok === true || step.command[0] === "gate"),
    ).toBe(true)
    expect(trace.taskSlug).toBe(state.slug2)
    expect(trace.phases.at(-1)).toBe("plan")

    // The log shows the failed try with its reason; nothing reached the URL meanwhile.
    const failed = (await until("the failed try in the log", async () => {
      const log = (await run(["automations", "log", state.urlId])).json.log as Json[]
      const lines = log.filter((line) => !/^(2\d\d|exit 0)$/.test(String(line.result)))
      return lines.length > 0 ? lines : undefined
    })) as Json[]
    const lost = failed.find((line) => line.event === "task.created") as Json
    expect(lost).toBeDefined()
    expect(String(lost.result)).toMatch(/^error: .+/)
    expect(lost.gave_up).toBe(false)
    expect(bodiesAt("/hook")).toHaveLength(before)
    // The command automation went on meanwhile: the task's events reached it.
    const told2 = () => commandBodies().filter((body) => body.task.id === state.task2)
    await until("the command told of the Plan's approval", () =>
      told2().some((body) => body.event === "approval.requested") ? true : undefined,
    )
    const commandTold = told2()
    // The task starts at its Plan: no step changes before the Plan's approval is asked for.
    expect(commandTold.map((body) => body.event)).toEqual(["task.created", "approval.requested"])

    // The receiver is back. The retry of the lost event is due now, and it goes out with the same
    // id; the events that waited behind it follow in order.
    receiver = startReceiver(port, receiver.hits)
    const queue = join(homeOf(), "automations", "queue")
    for (const name of readdirSync(queue)) {
      const entry = JSON.parse(readFileSync(join(queue, name), "utf8")) as {
        automation: string
        next: number
        payload: Payload
      }
      if (entry.payload.id === lost.id)
        writeFileSync(join(queue, name), JSON.stringify({ ...entry, next: 0 }))
    }
    const flushed = await cockpit.api("/api/automations/flush", { method: "POST" })
    expect(flushed.ok).toBe(true)
    await until("the retried events at the URL", () =>
      bodiesAt("/hook").filter((body) => body.task.id === state.task2).length === commandTold.length
        ? true
        : undefined,
    )
    const retried = bodiesAt("/hook").filter((body) => body.task.id === state.task2)
    expect(retried[0]?.id).toBe(String(lost.id))
    expect(retried[0]?.event).toBe("task.created")
    expect(
      receiver.hits.find((hit) => hit.body.includes(String(lost.id)))?.headers[
        "qualitylayer-delivery"
      ],
    ).toBe(String(lost.id))
    // Same events, same ids, same order as the command was told.
    expect(retried).toEqual(commandBodies().filter((body) => body.task.id === state.task2))
    expect(new Set(retried.map((body) => body.id)).size).toBe(retried.length)
    // The person has said all they say in this run: the first task's questions, Plan and Review
    // are decided, the second task's Plan waits. A10 reads these records again at the end.
    state.left = personsRecords()
    expect(Object.keys(state.left).length).toBeGreaterThan(0)
  })

  test("A6", async () => {
    // The Plan of the second task waits for the person: a script reads the step and the wait.
    const status = await run(["status", "--task", state.slug2])
    expect(status.code).toBe(0)
    expect(status.json).toMatchObject({
      ok: true,
      task: { slug: state.slug2, id: state.task2, stage: "plan" },
      gate: { target: "01-plan.md" },
      waiting_on: { kind: "person" },
    })
    expect(typeof (status.json.waiting_on as { reason: unknown }).reason).toBe("string")
  })

  test("A7", async () => {
    // Each task has an agent session on record, as the agents' own files hold it: the fixture's
    // transcript, once per task.
    const transcript = readFileSync(
      join(import.meta.dir, "..", "fixtures", "transcripts", "claude", "s1.jsonl"),
      "utf8",
    )
    const projectsDir = join(world.home, ".claude", "projects", "-repo")
    mkdirSync(projectsDir, { recursive: true })
    for (const [slug, id] of [
      [state.slug, "session-one"],
      [state.slug2, "session-two"],
    ] as const) {
      writeFileSync(
        join(homeOf(), "projects", state.project, "tasks", slug, "cost-sessions.json"),
        JSON.stringify([{ agent: "claude-code", id, at: 1 }]),
      )
      writeFileSync(join(projectsDir, `${id}.jsonl`), transcript.replaceAll("msg_", `${id}_`))
    }

    const priced = await run(["tasks", "--cost", "--since", "1d"])
    expect(priced.code).toBe(0)
    expect(priced.json).toMatchObject({ ok: true, complete: true, pending: 0 })
    const rows = priced.json.tasks as { id: string; step: string; cost: Json | null }[]
    expect(rows.map((row) => [row.id, row.step]).sort()).toEqual(
      [
        [state.task, "shipped"],
        [state.task2, "plan"],
      ].sort(),
    )
    for (const row of rows) {
      expect(Object.keys(row.cost ?? {}).sort()).toEqual(["active_ms", "tokens", "usd"])
      expect(row.cost?.usd as number).toBeGreaterThan(0)
      expect(row.cost?.active_ms as number).toBeGreaterThan(0)
      expect(row.cost?.tokens as number).toBeGreaterThan(0)
    }

    // With the time limit at zero no task is read: the tasks come back without cost, and say so.
    const exhausted = await run(["tasks", "--cost", "--since", "1d"], {
      env: { QUALITYLAYER_COST_BUDGET_MS: "0" },
    })
    expect(exhausted.json).toMatchObject({ ok: true, complete: false, pending: 2 })
    const unread = exhausted.json.tasks as { id: string; step: string; cost: unknown }[]
    expect(unread.map((row) => row.cost)).toEqual([null, null])
    expect(unread.map((row) => row.id).sort()).toEqual([state.task, state.task2].sort())
  })

  test("A8", async () => {
    // The receiver stops once more. A test send that fails is no failed delivery (33f3ad557): it
    // says what came back and leaves the automation's health alone.
    receiver.stop()
    const sent = await run(["automations", "test", state.urlId])
    expect(sent.json).toMatchObject({ ok: true, delivered: false })
    // An event of the person's own that cannot be delivered is what makes it the failing one.
    const started = await run(["task", "start", "Rename the export column"])
    expect(started.json).toMatchObject({ ok: true, step: "plan" })
    await until("the failed delivery in the log", async () => {
      const log = (await run(["automations", "log", state.urlId])).json.log as Json[]
      return log.some(
        (line) => line.event === "task.created" && /^error: .+/.test(String(line.result)),
      )
        ? true
        : undefined
    })

    const chrome = findChrome()
    if (!chrome) throw new Error("The Settings page is driven in a browser: Chrome is required")
    const browser = await launchChrome(chrome, { window: { width: 1440, height: 1000 } })
    try {
      const page = await browser.open(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/settings/webhooks`,
      )
      const row = (id: string) => `document.querySelector('[data-testid="webhook-${id}"]')`
      await page.waitFor(`${row(state.urlId)} && ${row(state.commandId)}`)
      const text = (id: string) => page.evaluate<string>(`${row(id)}.textContent`)

      // Both automations are listed with their last delivery; the failing one is marked.
      expect(await text(state.urlId)).toContain(urlOf("/hook"))
      expect(await text(state.urlId)).toMatch(/Failing since .*error/)
      expect(await page.evaluate<boolean>(`!!${row(state.urlId)}.querySelector('.au-fail')`)).toBe(
        true,
      )
      expect(await text(state.commandId)).toContain("sh ")
      expect(await text(state.commandId)).toMatch(/All events · Ran /)
      expect(
        await page.evaluate<boolean>(`!!${row(state.commandId)}.querySelector('.au-fail')`),
      ).toBe(false)
      // The deliveries fold is open while one fails, and lists the failed try beside the others.
      expect(
        await page.evaluate<number>(
          "document.querySelectorAll('details.q-sg-more[open] .au-log li.bad').length",
        ),
      ).toBeGreaterThan(0)
      expect(
        await page.evaluate<number>("document.querySelectorAll('.au-log li:not(.bad)').length"),
      ).toBeGreaterThan(0)
      // A long failed result stays in its own column, over neither the event nor the receiver.
      expect(await page.evaluate<string[]>(RESULT_OVERLAPS)).toEqual([])
      // Every result, short or cut, still ends at the line's right edge.
      expect(await page.evaluate<string[]>(RESULTS_NOT_AT_END)).toEqual([])

      // One added with the form appears in `automations list`.
      const clickText = (label: string) =>
        page.evaluate<boolean>(
          `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true })()`,
        )
      expect(await clickText("Add")).toBe(true)
      await page.waitFor(
        "document.querySelector('[data-testid=automation-new] #automation-target')",
      )
      await page.type("#automation-target", urlOf("/from-the-form"))
      // A new webhook starts with no events and a limited project scope.
      await page.click('[data-testid=automation-new] input[aria-label="All events"]')
      await page.evaluate(
        `[...document.querySelectorAll('[data-testid=automation-new] [aria-label="Projects"] [role=radio]')].find(button => button.textContent.trim() === 'All').click()`,
      )
      await page.waitFor(
        "[...document.querySelectorAll('button')].some((x) => x.textContent.trim() === 'Save' && !x.disabled)",
      )
      expect(await clickText("Save")).toBe(true)
      await page.waitFor(
        `[...document.querySelectorAll('[data-testid^="webhook-au_"] .au-target')].some((x) => x.textContent === ${JSON.stringify(urlOf("/from-the-form"))})`,
      )
      const listed = await run(["automations", "list"])
      const added = (listed.json.automations as Json[]).find(
        (automation) => automation.target === urlOf("/from-the-form"),
      )
      expect(added).toMatchObject({ kind: "url", on: true, events: "all", projects: "all" })

      // One turned off by command shows off on the page.
      const off = await run(["automations", "set", state.commandId, "--off"])
      expect(off.json).toMatchObject({ ok: true, on: false })
      // The person comes back to the window: the page reads the files again, no reload.
      await page.evaluate("window.dispatchEvent(new Event('focus'))")
      await page.waitFor(
        `${row(state.commandId)}?.closest('.au-row').classList.contains('off') === true`,
      )
      expect(
        await page.evaluate<boolean>(
          `${row(state.commandId)}.closest('.au-row').classList.contains('off')`,
        ),
      ).toBe(true)
      expect(await text(state.commandId)).toMatch(/Off$/)
      expect(page.errors).toEqual([])
    } finally {
      await browser.close()
    }

    // The same failed line on a phone: still inside its line and over nothing.
    const phone = await launchChrome(chrome, {
      window: { width: 390, height: 1400 },
      viewport: { width: 390, height: 1400, mobile: true },
    })
    try {
      // The legacy Automations link still lands on Webhooks.
      const page = await phone.open(
        `${cockpit.base}/?token=${cockpit.token}&in=app#/settings/automations`,
      )
      await page.waitFor("document.querySelector('.au-log li.bad')")
      expect(await page.evaluate<string[]>(RESULT_OVERLAPS)).toEqual([])
      expect(await page.evaluate<string[]>(RESULTS_NOT_AT_END)).toEqual([])
    } finally {
      await phone.close()
    }
    // The command goes on again for the rest of the run.
    expect((await run(["automations", "set", state.commandId, "--on"])).json).toMatchObject({
      ok: true,
      on: true,
    })
  })

  test("A9", async () => {
    const before = listRuns(homeOf()).length
    const started = await run(["task", "start", "Rename the export", "--plan"])
    expect(started.code).toBe(0)
    expect(started.json).toMatchObject({ ok: true, step: "plan", planning: "started" })
    const runs = listRuns(homeOf())
    expect(runs).toHaveLength(before + 1)
    const planning = runs.find(
      (entry) => entry.purpose.kind === "task" && entry.purpose.task === started.json.id,
    )
    expect(planning).toMatchObject({
      agent: "codex",
      purpose: { kind: "task", task: started.json.id, phase: "planning" },
    })

    // The stand-in was started once, with the planning prompt for this task.
    const starts = (await until("the stand-in agent's start", () => {
      const log = world.env.QL_STANDIN_LOG as string
      const lines = existsSync(log)
        ? readFileSync(log, "utf8")
            .split("\n")
            .filter((line) => line !== "")
        : []
      return lines.length > 0 ? lines : undefined
    })) as string[]
    expect(starts).toHaveLength(1)
    expect(starts[0]).toContain(String(started.json.task))

    // The task's status shows an agent at work.
    const status = await run(["status", "--task", String(started.json.task)])
    expect(status.json).toMatchObject({ ok: true, task: { stage: "plan" } })
    const detail = (await cockpit.json(`/api/tasks/${encodeURIComponent(String(started.json.id))}`))
      .task as Json
    expect(detail).toMatchObject({ stage: "plan", planningStart: { agent: "codex" } })
    expect(planning?.status).not.toMatch(/^(stopped|failed)$/)
    state.task3 = String(started.json.id)
  })

  test("A10", async () => {
    // Every `automations` and `task start` call of this run left the gate and question records as
    // they were: the records before and after each were compared as the calls were made.
    const calls = handsOff.map((call) => call.args.slice(0, 2).join(" "))
    expect(calls.filter((call) => call.startsWith("automations"))).not.toHaveLength(0)
    // Four: A2's, A5's, the one A8 starts for a real failed delivery, and A9's.
    expect(calls.filter((call) => call === "task start")).toHaveLength(4)
    expect(handsOff.filter((call) => call.changed.length > 0)).toEqual([])

    // One more round of calls, with the events they send, changes none of them.
    for (const args of [
      ["automations", "list"],
      ["automations", "events"],
      ["automations", "test", state.commandId],
      ["automations", "log"],
      ["automations", "secret", state.urlId],
      ["automations", "set", state.urlId, "--events", "task.shipped"],
      ["automations", "set", state.urlId, "--events", "all"],
      ["task", "start", "One more request"],
    ])
      expect((await run(args)).code).toBe(0)
    // The server has sent what these calls queued (the command was told of the last task) before
    // the records are read again.
    await until("the command told of the last task", () =>
      commandBodies().some((body) => body.task.title === "One more request") ? true : undefined,
    )
    // The records of the person's gates and questions are, byte for byte, what they left at A5.
    const now = personsRecords()
    for (const [path, hash] of Object.entries(state.left))
      expect([path, now[path]]).toEqual([path, hash])
    // The tasks this run started afterwards have no record of the person at all.
    expect(Object.keys(now).filter((path) => !(path in state.left))).toEqual([])
    expect(handsOff.filter((call) => call.changed.length > 0)).toEqual([])

    // The records show what the person decided, and nothing else: the Review of the first task is
    // approved, the Plan of the second still waits.
    const gate = JSON.parse(
      readFileSync(
        join(homeOf(), "projects", state.project, "tasks", state.slug, "gate.json"),
        "utf8",
      ),
    ) as Json
    expect(gate).toMatchObject({ target: "final", decision: "approved" })
    const second = JSON.parse(
      readFileSync(
        join(homeOf(), "projects", state.project, "tasks", state.slug2, "gate.json"),
        "utf8",
      ),
    ) as Json
    expect(second).toMatchObject({ target: "01-plan.md", decision: "pending" })
  })
})
