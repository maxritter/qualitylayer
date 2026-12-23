import { expect, test } from "bun:test"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { basename, join } from "node:path"
import { patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { approvalFields, gateRevision } from "../../src/core/gate/revision.ts"
import { liveRow, TURN_HOLD_MS } from "../../src/core/interaction-shell/status.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import type { RunSummary, StartRequest } from "../../src/core/run/contracts.ts"
import { acquireRunLeases, refreshRunLeases } from "../../src/core/run/lease.ts"
import { createRun, listRuns, readLaunch, readRun, runDir } from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { locate, type TaskSummary } from "../../src/server/api.ts"
import { Hub, type StreamEvent, startWatching } from "../../src/server/watch.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { BINARY, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { until } from "../helpers/wakeSession.ts"

function registered(fixture: TmpRepo) {
  const home = fixture.env.QUALITYLAYER_HOME as string
  const project = join(home, "projects", "synthetic-project")
  mkdirSync(project, { recursive: true })
  writeFileSync(
    join(project, "project.json"),
    JSON.stringify({ name: "Synthetic", paths: [fixture.repo], lastSeen: Date.now() }),
  )
  fixture.env.SHELL = "/bin/sh"
  fixture.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(fixture.root)
  fixture.env.QL_FAKE_EVENTS = join(fixture.root, "events.jsonl")
  return home
}
const choose = (fixture: TmpRepo, key: string): StartRequest => ({
  agent: "codex",
  purpose: { kind: "new-task", request: `start feature: ${key}` },
  cwd: fixture.repo,
  idempotencyKey: key,
  works: "checkout",
  cols: 92,
  rows: 31,
  colors: { fg: 0xfafaf9, bg: 0x1c1917, cursor: 0xfafaf9 },
})

test("POST agent-runs allocates Chat and launches its conversation without workflow approval", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  let run: RunSummary | undefined
  try {
    const response = await server.api("/api/agent-runs", {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({
        ...choose(fixture, "chat-http"),
        allocateTask: true,
        purpose: { kind: "new-task", type: "chat", request: "Explore archived export" },
      }),
    })
    expect({
      status: response.status,
      error: response.ok ? "" : await response.clone().text(),
    }).toEqual({ status: 200, error: "" })
    run = (await response.json()) as RunSummary
    expect(run.task).toBeTruthy()
    const ctx = realCtx()
    const current = {
      ...ctx,
      home,
      env: { cwd: () => fixture.repo, get: (key: string) => fixture.env[key] },
    }
    const found = await locate(current, run.task as string)
    expect(found.ok && found.data.task).toMatchObject({ type: "chat", stage: "chat" })
    await waitForPtyReceipt(fixture, home, run.id, "Chat launch", (events) => events.length > 0)
    expect(readLaunch(home, run.id).argv.join(" ")).toContain("continue chat task")
    expect(readLaunch(home, run.id).argv.join(" ")).not.toContain("approved plan")
  } finally {
    if (run)
      await server.api(`/api/agent-runs/${run.id}/control`, {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({ action: "stop", generation: run.generation }),
      })
    await server.stop()
    fixture.cleanup()
  }
}, 15000)

test("a finished Codex Chat says it is the person's turn, and resumes as a Chat", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const log = join(fixture.root, "codex-steps.log")
  // Codex's order for one short question: its hooks around the one command a Chat runs, then idle.
  fixture.env.QUALITYLAYER_CODEX_BIN = fakeExecutable(
    fixture.root,
    "chat-codex",
    `import { spawnSync } from "node:child_process"
import { appendFileSync } from "node:fs"
if (process.argv.includes("--version")) { console.log("codex-cli 0.179.0"); process.exit(0) }
const id = "0199-chat-thread", said = process.argv.at(-1) ?? ""
const env = { ...process.env, CODEX_THREAD_ID: id }
const ql = (args, input) => {
  const done = spawnSync(${JSON.stringify(BINARY)}, args, { env, cwd: process.cwd(), input: input ? JSON.stringify(input) : "", encoding: "utf8" })
  appendFileSync(${JSON.stringify(log)}, args.join(" ") + " " + (input?.hook_event_name ?? "") + " " + done.status + " " + (done.status ? done.stdout + done.stderr : "") + "\\n")
}
const hook = (kind, event, more = {}) => ql(["hook", kind], { session_id: id, turn_id: "t1", cwd: process.cwd(), hook_event_name: event, ...more })
hook("live", "SessionStart", { source: "startup" })
hook("prompt", "UserPromptSubmit", { prompt: said })
ql(["next", "--json", "--task", said.split(" ").at(-1)])
hook("live", "Stop", { stop_hook_active: false })
process.stdin.on("data", (b) => { if (b.includes(3)) process.exit(0) })
process.stdout.write("Ready\\r\\n")
`,
  )
  const records = join(fixture.home, ".codex", "sessions", "2026", "12", "23")
  mkdirSync(records, { recursive: true })
  writeFileSync(
    join(records, "rollout-2026-12-23T05-13-00-0199-chat-thread.jsonl"),
    `${JSON.stringify({ type: "session_meta", payload: { id: "0199-chat-thread", cwd: fixture.repo } })}\n`,
  )
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const control = (id: string, body: Record<string, unknown>) =>
    server.api(`/api/agent-runs/${id}/control`, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify(body),
    })
  let id = ""
  try {
    const response = await server.api("/api/agent-runs", {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({
        ...choose(fixture, "chat-turn"),
        allocateTask: true,
        purpose: { kind: "new-task", type: "chat", request: "How is a dash counted?" },
      }),
    })
    const run = (await response.json()) as RunSummary
    id = run.id
    const steps = () => (existsSync(log) ? readFileSync(log, "utf8") : "")
    await until(() => steps().includes("live Stop"))
    const { tasks } = (await server.json("/api/tasks")) as { tasks: TaskSummary[] }
    const chat = tasks.find((task) => task.id === run.task) as TaskSummary
    expect({ end: chat.live?.signals?.end?.kind, steps: steps() }).toMatchObject({
      end: "turn-end",
    })
    expect(liveRow(chat, Date.now() + TURN_HOLD_MS + 1000)?.line).toStartWith("Your turn")
    await control(id, { action: "stop", generation: 1 })
    await until(() => readRun(home, id)?.status === "stopped")
    const resumed = await control(id, { action: "resume", generation: 1 })
    expect({ status: resumed.status, text: await resumed.text() }).toMatchObject({ status: 200 })
    const argv = readLaunch(home, id).argv.join(" ")
    expect(argv).toContain("continue chat task")
    expect(argv).not.toContain("continue planning task")
  } finally {
    const last = id ? readRun(home, id) : null
    if (last) await control(id, { action: "stop", generation: last.generation })
    await server.stop()
    fixture.cleanup()
  }
}, 60000)

test("the CLI's key header alone starts a task's planning and no unapproved build or other session; without the key nothing starts", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const task = taskFixture(fixture, "plan")
  const server = await startCockpit(fixture)
  const post = (headers: Record<string, string>, body: unknown) =>
    fetch(`${server.base}/api/agent-runs`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
  const key = { "x-qualitylayer-token": server.token }
  const planning = {
    agent: "codex",
    purpose: { kind: "task" as const, task: task.id, phase: "planning" as const },
    cwd: fixture.repo,
    works: "checkout",
    mode: "plain",
    settings: { answers: "app" },
    idempotencyKey: "key-planning",
  }
  let started: RunSummary | undefined
  try {
    // No key and no browser: refused. A wrong key is no key.
    expect((await post({}, planning)).status).toBe(401)
    expect((await post({ "x-qualitylayer-token": "not-the-key" }, planning)).status).toBe(401)
    expect(listRuns(home)).toEqual([])
    // The key alone starts no session without a task, no plain terminal and nothing with a
    // protected setting. A build it may start (`build start --agent`), but only of an approved Plan.
    const request = "start feature: x"
    for (const [refused, status] of [
      [{ ...planning, purpose: { kind: "new-task", request }, idempotencyKey: "a" }, 401],
      [{ ...planning, purpose: { kind: "terminal" }, idempotencyKey: "b" }, 401],
      [{ ...planning, purpose: { kind: "task", task: task.id }, idempotencyKey: "c" }, 409],
      [{ ...planning, settings: { answers: "app", perm: "bypass" }, idempotencyKey: "d" }, 401],
    ] as const)
      expect((await post(key, refused)).status).toBe(status)
    expect(listRuns(home)).toEqual([])
    // Planning for the task: accepted without a browser session.
    const accepted = await post(key, planning)
    expect({
      status: accepted.status,
      error: accepted.ok ? "" : await accepted.clone().text(),
    }).toEqual({ status: 200, error: "" })
    started = (await accepted.json()) as RunSummary
    expect(listRuns(home)).toHaveLength(1)
    expect(readRun(home, started.id)?.purpose).toEqual(planning.purpose)
    // The same key start again is the same run.
    const again = (await (await post(key, planning)).json()) as RunSummary
    expect(again.id).toBe(started.id)
    expect(listRuns(home)).toHaveLength(1)
    // The key alone still does not control a run: stopping it is for a paired browser.
    const stop = await fetch(`${server.base}/api/agent-runs/${started.id}/control`, {
      method: "POST",
      headers: { "content-type": "application/json", ...key },
      body: JSON.stringify({ action: "stop", generation: started.generation }),
    })
    expect(stop.status).toBe(401)
  } finally {
    if (started) {
      const cookie = (await server.api("/api/session", { method: "POST" })).headers
        .get("set-cookie")
        ?.split(";")[0] as string
      await server.api(`/api/agent-runs/${started.id}/control`, {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({ action: "stop", generation: started.generation }),
      })
      const deadline = Date.now() + 20_000
      while (
        Date.now() < deadline &&
        !["stopped", "failed"].includes(readRun(home, started.id)?.status ?? "")
      )
        await Bun.sleep(50)
    }
    await server.stop()
    fixture.cleanup()
  }
}, 60000)

type PtyEvent = { event: string; bytes?: number[] }
const fakeInput = (events: PtyEvent[]) =>
  Buffer.from(
    events
      .filter((event) => event.event === "synthetic-input")
      .flatMap((event) => event.bytes ?? []),
  ).toString()

async function waitForPtyReceipt(
  fixture: TmpRepo,
  home: string,
  runId: string,
  description: string,
  accept: (events: PtyEvent[]) => boolean,
) {
  const deadline = Date.now() + 20_000
  let events: PtyEvent[] = []
  let readError: string | undefined
  for (;;) {
    try {
      const text = readFileSync(fixture.env.QL_FAKE_EVENTS as string, "utf8")
      events = text.trim()
        ? text
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line) as PtyEvent)
        : []
      readError = undefined
      if (accept(events)) return events
    } catch (cause) {
      if (!(cause instanceof SyntaxError) && (cause as NodeJS.ErrnoException).code !== "ENOENT")
        throw cause
      readError = String(cause).slice(-512)
    }
    const run = readRun(home, runId)
    const remaining = deadline - Date.now()
    if (remaining <= 0 || run?.status === "stopped" || run?.status === "failed")
      throw new Error(
        `Fake PTY ${description} was not received: ${JSON.stringify({
          readError,
          events: events.slice(-12).map((event) => event.event),
          inputBytes: Buffer.byteLength(fakeInput(events)),
          run: run && {
            status: run.status,
            startPhase: run.startPhase,
            generation: run.generation,
            lead: run.lead?.pid,
            error: run.error?.slice(-512),
          },
        })}`,
      )
    await Bun.sleep(Math.min(30, remaining))
  }
}

/**
 * A browser the App opened from another browser's cookie, with no key header: paired, but it only
 * watches (no key proof), so protected settings and starts stay shut to it.
 */
async function watchingCookie(server: Cockpit, via: string): Promise<string> {
  const made = await fetch(`${server.base}/api/pair`, {
    method: "POST",
    headers: { cookie: via, origin: server.base, "content-type": "application/json" },
    body: "{}",
  })
  const { code } = (await made.json()) as { code: string }
  const paired = await fetch(`${server.base}/pair/${code}`, { redirect: "manual" })
  const cookie = paired.headers.get("set-cookie")?.split(";")[0] ?? ""
  expect(cookie).not.toBe("")
  return cookie
}

function taskFixture(fixture: TmpRepo, stage = "implement") {
  const dir = join(fixture.repo, "docs", "plans", "service-build")
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, "01-plan.md"),
    `---\nlayout: three\nstage: ${stage}\ntype: feature\ntitle: Service build\n---\n# Synthetic Plan\n\n## Summary\n\nA synthetic change.\n\n## Done means\n\n### 1. Synthetic contract.\n\n## Approach\n\nA synthetic change.\n`,
  )
  return { dir, id: "synthetic-project~service-build" }
}

function managedPlannerSource(
  bound: string,
  witness: string,
  task: string,
  bindModule = join(import.meta.dir, "../../src/core/run/bind.ts"),
) {
  const defaultBind = join(import.meta.dir, "../../src/core/run/bind.ts")
  const ctxModule = join(import.meta.dir, "../../src/ctx.ts")
  // A Unix fake client is a script, which imports the product and binds in its own process. A
  // Windows one is a compiled program: it cannot bundle the product (that needs the generated UI
  // files), and run-time imports from a compiled program do not find the checkout's packages. It
  // asks a Bun process of its own, its direct child, to make the same call, as the agent's own
  // `qualitylayer next` is a child of the agent.
  const probe = `const {withManagedRunNext}=await import(${JSON.stringify(bindModule)});const {realCtx}=await import(${JSON.stringify(ctxModule)});console.log(JSON.stringify(await withManagedRunNext(realCtx(),[],async()=>({ok:true,data:{task:${JSON.stringify(task)}}}))))`
  const throughChild = process.platform === "win32" && bindModule === defaultBind
  const importStep = throughChild
    ? ""
    : `const bindModule=${JSON.stringify(bindModule)};
const ctxModule=${JSON.stringify(ctxModule)};
const {withManagedRunNext}=await import(bindModule);
const {realCtx}=await import(ctxModule);`
  const bindStep = throughChild
    ? `const probe=Bun.spawnSync([${JSON.stringify(process.execPath)},"-e",${JSON.stringify(probe)}],{env:process.env,stdout:"pipe",stderr:"pipe"});
if(probe.exitCode!==0)throw new Error("bind probe failed: "+probe.stderr.toString().slice(-1500));
const result=JSON.parse(probe.stdout.toString().trim().split("\\n").pop());`
    : `const result=await withManagedRunNext(realCtx(),[],async()=>({ok:true,data:{task:${JSON.stringify(task)}}}));`
  return `import {renameSync,writeFileSync} from "node:fs";
if(process.argv.includes("--version")){console.log("Claude Code 2.1.296");process.exit(0)}
if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(process.env.QUALITYLAYER_RUN??"")){process.exit(0)}
const witness=${JSON.stringify(witness)};
const state={phase:"start",phases:["start"],pid:process.pid,exitCode:null,stderr:"",managedRun:process.env.QUALITYLAYER_RUN??null,qualityHome:process.env.QUALITYLAYER_HOME??null};
const save=(phase=state.phase)=>{
  if(state.phase!==phase){state.phase=phase;state.phases.push(phase)}
  writeFileSync(witness+".partial",JSON.stringify(state));renameSync(witness+".partial",witness);
};
process.on("exit",code=>{state.exitCode=code;save()});
const stderr=process.stderr.write.bind(process.stderr);
process.stderr.write=(chunk,...args)=>{state.stderr=(state.stderr+String(chunk)).slice(-4096);save();return stderr(chunk,...args)};
save();
try {
save("import");
${importStep}
process.env.CLAUDE_CODE_SESSION_ID=process.argv[process.argv.indexOf("--session-id")+1];
save("bind");
${bindStep}
save("write");
writeFileSync(${JSON.stringify(bound)},JSON.stringify({result,producer:{pid:process.pid,run:process.env.QUALITYLAYER_RUN??null}}));
save("ready");
process.stdin.resume();setInterval(()=>{},1000);
} catch(cause) { process.stderr.write((cause instanceof Error?cause.stack||cause.message:String(cause))+"\\n");process.exit(1) }`
}

/**
 * The folders that stand for a lock another process holds, with the process that holds each: what
 * a producer that sits in `bind` waits for, when it is waiting for anything.
 */
function heldLocks(home: string, runId: string) {
  const held: Record<string, unknown> = {}
  for (const path of [
    join(runDir(home, runId), ".bind.lock"),
    join(runDir(home, runId), "control.lock"),
    join(home, "runs", "leases.lock"),
    join(home, "runs", "recovery.lock"),
  ])
    try {
      held[basename(path)] = readdirSync(path).map((name) => ({
        owner: JSON.parse(readFileSync(join(path, name), "utf8")),
      }))
    } catch {
      /* not held, or released while read */
    }
  return held
}

/**
 * The producer is a separate Bun process that imports the product's source and then takes the
 * run's bind lock and the lease lock, both of which wait up to ten seconds for a live holder
 * (src/file-lock.ts). It always ends, with a receipt or by exiting on the error (a lock that
 * stayed busy, say); the wait outlasts that bound by a margin instead of guessing how long a busy
 * machine takes to start a process. A producer that exits is reported at once.
 */
async function waitForPlannerBinding(bound: string, witness: string, home: string, runId: string) {
  const deadline = Date.now() + 15_000
  let producer: {
    pid?: number
    managedRun?: string
    phase?: string
    exitCode: number | null
  } | null = null
  let receiptError: string | undefined
  let witnessError: string | undefined
  for (;;) {
    try {
      const file = Bun.file(witness)
      if (await file.exists()) {
        if (file.size > 16384) throw new Error("Producer witness exceeded 16 KiB")
        producer = await file.json()
      }
    } catch (cause) {
      witnessError = String(cause).slice(-1024)
    }
    try {
      if (await Bun.file(bound).exists()) {
        const receipt = await Bun.file(bound).json()
        if (
          receipt.producer?.run === runId &&
          receipt.producer.pid === producer?.pid &&
          producer?.managedRun === runId &&
          ["write", "ready"].includes(producer.phase ?? "")
        )
          return receipt.result
      }
    } catch (cause) {
      receiptError = String(cause).slice(-1024)
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0 || (producer?.managedRun === runId && producer.exitCode !== null)) break
    await Bun.sleep(Math.min(30, remaining))
  }
  const run = readRun(home, runId)
  throw new Error(
    `Managed planner binding was not produced: ${JSON.stringify({
      producer,
      receiptError,
      witnessError,
      run: run && {
        id: run.id,
        status: run.status,
        startPhase: run.startPhase,
        host: run.host,
        lead: run.lead,
        error: run.error?.slice(-1024),
      },
      locks: heldLocks(home, runId),
    })}`,
  )
}

test("managed planner receipt failure retains its owned producer import, exit and stderr witness", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const bound = join(fixture.root, "planner-bound.json")
  const witness = join(fixture.root, "planner-witness.json")
  const missing = join(fixture.root, "missing-planner-bind.ts")
  const run = createRun(home, {
    agent: "claude-code",
    cwd: fixture.repo,
    purpose: { kind: "new-task", request: "producer failure fixture" },
    idempotencyKey: "failed-managed-planner",
  })
  const executable = fakeExecutable(
    fixture.root,
    "failed-managed-planner",
    managedPlannerSource(bound, witness, "synthetic-project~service-build", missing),
  )
  const child = Bun.spawn([executable, "--session-id", "failed-planner-session"], {
    cwd: fixture.repo,
    env: { ...fixture.env, QUALITYLAYER_RUN: run.id },
    stdout: "ignore",
    stderr: "pipe",
  })
  const stderr = new Response(child.stderr).text()
  try {
    let failure: unknown
    try {
      await waitForPlannerBinding(bound, witness, home, run.id)
    } catch (cause) {
      failure = cause
    }
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toContain("Managed planner binding was not produced: ")
    const detail = JSON.parse(
      (failure as Error).message.split("Managed planner binding was not produced: ")[1] as string,
    )
    expect(detail.producer).toMatchObject({ phase: "import", pid: child.pid, exitCode: 1 })
    expect(detail.producer.phases).toEqual(["start", "import"])
    expect(detail.producer.stderr).toContain("missing-planner-bind.ts")
    expect(detail.producer.stderr.length).toBeLessThanOrEqual(4096)
    expect(detail.run).toMatchObject({ id: run.id, status: run.status })
    expect(await child.exited).toBe(1)
    expect(detail.producer.stderr).toBe(await stderr)
    expect(await Bun.file(bound).exists()).toBe(false)
  } finally {
    child.kill()
    await child.exited
    fixture.cleanup()
  }
}, 30000)

test("bound native launches expose only generated briefs and refuse client directory grants", async () => {
  for (const agent of ["claude-code", "codex"] as const) {
    const fixture = await tmpRepo()
    const home = registered(fixture)
    fixture.env.QUALITYLAYER_CLAUDE_BIN = fakePtyAgent(fixture.root, "claude")
    const task = taskFixture(fixture)
    const found = await locate(realCtx({ env: fixture.env, cwd: fixture.repo }), task.id)
    if (!found.ok) throw new Error(found.error.message)
    const server = await startCockpit(fixture)
    const cookie = (await server.api("/api/session", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0] as string
    const call = (path: string, value: unknown) =>
      server.api(path, { method: "POST", headers: { cookie }, body: JSON.stringify(value) })
    let run: RunSummary | undefined
    try {
      const request = {
        ...choose(fixture, `briefs-${agent}`),
        agent,
        purpose: { kind: "task", task: task.id },
        settings: { perm: "fewer" },
      }
      for (const extra of [
        { taskBriefsDir: home },
        { runBriefsDir: home },
        { allowedDirectories: [home] },
      ]) {
        const refused = await call("/api/agent-runs", { ...request, ...extra })
        expect(refused.status).toBe(409)
        expect(await refused.text()).toContain("Unknown run start choice")
      }
      for (const task of ["synthetic-project~missing", "synthetic-project~../../licence"]) {
        expect(
          (
            await call("/api/agent-runs", {
              ...request,
              purpose: { kind: "task", task },
            })
          ).status,
        ).toBe(409)
      }
      expect(listRuns(home)).toHaveLength(0)
      const response = await call("/api/agent-runs", request)
      expect({
        status: response.status,
        error: response.ok ? "" : await response.clone().text(),
      }).toEqual({ status: 200, error: "" })
      run = (await response.json()) as RunSummary
      const argv = readLaunch(home, run.id).argv
      const briefs = join(realpathSync(found.data.task.runtimeDir), "briefs")
      const claudeGrantDirs = (args: string[]): string[] => {
        const idx = args.indexOf("--settings")
        if (idx < 0 || !args[idx + 1]) return []
        const raw = args[idx + 1] as string
        const parsed = JSON.parse(raw.startsWith("{") ? raw : readFileSync(raw, "utf8")) as {
          permissions?: { additionalDirectories?: string[] }
        }
        return parsed.permissions?.additionalDirectories ?? []
      }
      if (agent === "claude-code") {
        expect(argv).not.toContain("--add-dir")
        expect(claudeGrantDirs(argv)).toEqual([briefs])
      } else {
        expect(argv.filter((arg) => arg === "--add-dir")).toHaveLength(1)
        expect(argv[argv.indexOf("--add-dir") + 1]).toBe(briefs)
      }
      expect(argv).not.toContain(home)
      expect(argv).not.toContain(found.data.task.runtimeDir)
      expect(argv).toContain(agent === "codex" ? "--approve-for-me" : "auto")
      const route = `/api/agent-runs/${run.id}/control`
      const stopped = await call(route, { action: "stop", generation: 1 })
      if (stopped.status !== 200) {
        // On a slow machine Stop answers honestly that the host is still cleaning up; the host
        // finishes on its own. Only a run that never stops fails.
        expect(await stopped.text()).toContain("Stop is still cleaning up")
        const until = Date.now() + 60_000
        while (readRun(home, run.id)?.status !== "stopped" && Date.now() < until)
          await Bun.sleep(50)
      }
      expect(readRun(home, run.id)?.status).toBe("stopped")
      if (agent === "claude-code") {
        const nativeSession = readRun(home, run.id)?.nativeSession
        if (!nativeSession) throw new Error("Missing native Claude session")
        const transcripts = join(fixture.home, ".claude", "projects", "synthetic")
        mkdirSync(transcripts, { recursive: true })
        writeFileSync(join(transcripts, `${nativeSession}.jsonl`), "{}\n")
        const resumed = await call(route, { action: "resume", generation: 1, mode: "open" })
        expect({
          status: resumed.status,
          error: resumed.ok ? "" : await resumed.clone().text(),
        }).toEqual({ status: 200, error: "" })
        run = (await resumed.json()) as RunSummary
        const resumedArgv = readLaunch(home, run.id).argv
        expect(resumedArgv).not.toContain("--add-dir")
        expect(claudeGrantDirs(resumedArgv)).toEqual([briefs])
        expect(resumedArgv).toContain("--resume")
        expect(resumedArgv).toContain("auto")
        expect((await call(route, { action: "stop", generation: 2 })).status).toBe(200)
      }
      // A pre-existing redirected input folder must not turn a narrow grant into an outside grant.
      rmSync(briefs, { recursive: true })
      symlinkSync(fixture.root, briefs, process.platform === "win32" ? "junction" : "dir")
      const redirected = await call("/api/agent-runs", {
        ...request,
        idempotencyKey: `redirected-${agent}`,
      })
      expect(redirected.status).toBe(409)
      expect(await redirected.text()).toContain("must not redirect")
    } finally {
      if (run && readRun(home, run.id)?.status !== "stopped")
        await call(`/api/agent-runs/${run.id}/control`, {
          action: "stop",
          generation: run.generation,
        })
      await server.stop()
      fixture.cleanup()
    }
  }
}, 60000)

test("failed start keeps its created branch and the same idempotency key retries it without switching again", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const task = taskFixture(fixture)
  const broken = fakeExecutable(
    fixture.root,
    "wrong-version",
    'console.log("wrong program 1.0"); process.exit(0)',
  )
  fixture.env.QUALITYLAYER_CODEX_BIN = broken
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const request: StartRequest = {
    ...choose(fixture, "branch-retry"),
    purpose: { kind: "task", task: task.id },
    works: "branch",
    branch: "ql/service-build",
  }
  const call = (path: string, value: unknown) =>
    server.api(path, { method: "POST", headers: { cookie }, body: JSON.stringify(value) })
  let run: RunSummary | undefined
  try {
    const failed = await call("/api/agent-runs", request)
    expect(failed.status).toBe(409)
    expect(await failed.text()).toContain("branch ql/service-build was kept")
    expect(await fixture.git(["branch", "--show-current"])).toBe("ql/service-build")
    const recorded = listRuns(home)[0]
    if (!recorded) throw new Error("The failed transaction was not recorded")
    expect(recorded).toMatchObject({
      status: "failed",
      startPhase: "branch-made",
      branch: "ql/service-build",
      launchDiagnostic: {
        agent: "codex",
        phase: "branch-made",
        source: "override",
        result: "identity-mismatch",
        knownFoldersChecked: 0,
      },
    })
    await fixture.git(["switch", "--quiet", "main"])
    const wrongBranch = await call("/api/agent-runs", request)
    expect(wrongBranch.status).toBe(409)
    expect(await wrongBranch.text()).toContain("no longer on the recorded branch")
    expect(await fixture.git(["branch", "--show-current"])).toBe("main")
    await fixture.git(["switch", "--quiet", "ql/service-build"])
    // A byte copy: on Windows the stand-in is a compiled program, not a text script.
    copyFileSync(fakePtyAgent(fixture.root, "fixed-codex"), broken)
    chmodSync(broken, 0o755)
    const retry = await call("/api/agent-runs", request)
    expect({ status: retry.status, error: retry.ok ? "" : await retry.clone().text() }).toEqual({
      status: 200,
      error: "",
    })
    run = (await retry.json()) as RunSummary
    expect(run.id).toBe(recorded.id)
    expect(run.branch).toBe("ql/service-build")
    // The start route may return the recorded run before its host has answered.
    await until(() => readRun(home, recorded.id)?.startPhase === "ready")
    expect(readRun(home, run.id)?.launchDiagnostic).toBeUndefined()
    expect(readLaunch(home, run.id).argv.at(-1)).toBe(
      "Using QualityLayer, implement the approved plan for task service-build",
    )
    expect(run.intent).toMatchObject({ driver: "hook", target: "human-review" })
    expect(
      (
        await call("/api/agent-runs", {
          ...request,
          idempotencyKey: "competing-task",
          works: "checkout",
          branch: undefined,
        })
      ).status,
    ).toBe(409)
    expect(
      (await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 })).status,
    ).toBe(200)
  } finally {
    if (run && readRun(home, run.id)?.status !== "stopped")
      await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 })
    await server.stop()
    fixture.cleanup()
  }
}, 30000)

test("an approved Plan starts with the Implement prompt and archived tasks refuse a start", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const made = taskFixture(fixture, "implement")
  const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
  const found = await locate(ctx, made.id)
  if (!found.ok) throw new Error(found.error.message)
  const plan = join(made.dir, "01-plan.md")
  writeFileSync(plan, patchFrontmatter(readFileSync(plan, "utf8"), { approved: true }))
  writeFileSync(
    plan,
    patchFrontmatter(
      readFileSync(plan, "utf8"),
      await approvalFields(ctx, found.data.task, "01-plan.md"),
    ),
  )
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const request = {
    ...choose(fixture, "outline-approved"),
    purpose: { kind: "task", task: made.id },
  }
  const call = (path: string, value: unknown) =>
    server.api(path, { method: "POST", headers: { cookie }, body: JSON.stringify(value) })
  let run: RunSummary | undefined
  try {
    const start = await call("/api/agent-runs", request)
    expect({ status: start.status, error: start.ok ? "" : await start.clone().text() }).toEqual({
      status: 200,
      error: "",
    })
    run = (await start.json()) as RunSummary
    expect(readLaunch(home, run.id).argv.at(-1)).toBe(
      "Using QualityLayer, implement the approved plan for task service-build",
    )
    expect(run.intent).toMatchObject({ driver: "hook", target: "human-review" })
    expect(
      JSON.parse(readFileSync(join(found.data.task.runtimeDir, "start.json"), "utf8")),
    ).toMatchObject({ agent: "codex", where: "new" })
    expect(
      (await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 })).status,
    ).toBe(200)
    writeFileSync(
      join(found.data.task.runtimeDir, "archived.json"),
      JSON.stringify({ archived: true }),
    )
    expect(
      (await call("/api/agent-runs", { ...request, idempotencyKey: "archive-refused" })).status,
    ).toBe(409)
  } finally {
    if (run && readRun(home, run.id)?.status !== "stopped")
      await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 })
    await server.stop()
    fixture.cleanup()
  }
}, 30000)

test("an approved managed planner hands off to a fresh builder without surrendering its session", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const made = taskFixture(fixture, "plan")
  const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const project = join(home, "projects", repo.data.id)
  mkdirSync(project, { recursive: true })
  writeFileSync(
    join(project, "project.json"),
    JSON.stringify({
      name: "Managed planner",
      paths: [fixture.repo],
      commonDir: repo.data.commonDir,
    }),
  )
  const bound = join(fixture.root, "planner-bound.json")
  const witness = join(fixture.root, "planner-witness.json")
  fixture.env.QUALITYLAYER_CLAUDE_BIN = fakeExecutable(
    fixture.root,
    "managed-planner",
    managedPlannerSource(bound, witness, made.id),
  )
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const call = (path: string, value: unknown) =>
    server.api(path, { method: "POST", headers: { cookie }, body: JSON.stringify(value) })
  const running: RunSummary[] = []
  try {
    const planning = await call("/api/agent-runs", {
      ...choose(fixture, "managed-planner"),
      agent: "claude-code",
    })
    expect(planning.status).toBe(200)
    const planner = (await planning.json()) as RunSummary
    running.push(planner)
    expect(await waitForPlannerBinding(bound, witness, home, planner.id)).toMatchObject({
      ok: true,
    })
    const before = readRun(home, planner.id)
    expect(
      before?.task?.split("~").at(-1),
      JSON.stringify({
        binding: JSON.parse(readFileSync(bound, "utf8")),
        producer: JSON.parse(readFileSync(witness, "utf8")),
      }),
    ).toBe("service-build")
    if (!before?.task) throw new Error("planner missing its bound task")
    const taskId = before.task
    const boundTask = await locate(ctx, taskId)
    if (!boundTask.ok) throw new Error(boundTask.error.message)
    const request = {
      ...choose(fixture, "fresh-managed-builder"),
      purpose: { kind: "task", task: taskId },
      works: "branch",
      branch: "ql/managed-planning-handoff",
    }
    const unapproved = await call("/api/agent-runs", { ...request, startAnyway: true })
    expect(unapproved.status).toBe(409)
    expect(await unapproved.text()).toContain("Plan must be approved")
    // The planner writes a valid Plan, and the person approves it at its open gate; the build's
    // start applies the approval.
    const plan = join(made.dir, "01-plan.md")
    writeFileSync(plan, replaceBody(readFileSync(plan, "utf8"), TASK_PLAN))
    mkdirSync(join(made.dir, "agents"), { recursive: true })
    writeFileSync(join(made.dir, "agents", "01-plan.md"), TASK_PLAN_AGENTS)
    mkdirSync(boundTask.data.task.runtimeDir, { recursive: true })
    writeFileSync(
      join(boundTask.data.task.runtimeDir, "gate.json"),
      JSON.stringify({
        id: "handoff-plan",
        target: "01-plan.md",
        opened: Date.now(),
        decision: "pending",
        revision: await gateRevision(ctx, boundTask.data.task, "01-plan.md"),
      }),
    )
    const approval = await call(`/api/tasks/${taskId}/gate`, {
      decision: "approved",
      handover: "manual",
    })
    expect({ status: approval.status, body: await approval.clone().text() }).toMatchObject({
      status: 200,
    })
    const warning = await call("/api/agent-runs", request)
    expect(warning.status).toBe(409)
    expect(await warning.text()).toContain("Start anyway")
    expect(await fixture.git(["branch", "--show-current"])).toBe("main")
    const started = await call("/api/agent-runs", { ...request, startAnyway: true })
    expect({
      status: started.status,
      error: started.ok ? "" : await started.clone().text(),
    }).toEqual({ status: 200, error: "" })
    const builder = (await started.json()) as RunSummary
    running.push(builder)
    expect(readLaunch(home, builder.id).argv.at(-1)).toBe(
      "Using QualityLayer, implement the approved plan for task service-build",
    )
    expect(builder.intent).toMatchObject({ driver: "hook", target: "human-review" })
    expect(await fixture.git(["branch", "--show-current"])).toBe(request.branch)
    const retried = await call("/api/agent-runs", { ...request, startAnyway: true })
    expect({
      status: retried.status,
      error: retried.ok ? "" : await retried.clone().text(),
    }).toEqual({ status: 200, error: "" })
    expect(((await retried.json()) as RunSummary).id).toBe(builder.id)
    expect(readRun(home, planner.id)).toMatchObject({
      status: "running",
      nativeSession: before.nativeSession,
      task: taskId,
    })
    await refreshRunLeases(ctx, before)
    const duplicate = await call("/api/agent-runs", {
      ...request,
      idempotencyKey: "second-builder",
      startAnyway: true,
    })
    expect(duplicate.status).toBe(409)
    expect(await duplicate.text()).toContain("holds this task")
    const otherPlanner = createRun(home, {
      agent: "codex",
      cwd: fixture.repo,
      purpose: { kind: "new-task", request: "second planner" },
      idempotencyKey: "second-planner",
    })
    await expect(refreshRunLeases(ctx, otherPlanner, { task: taskId })).rejects.toThrow(
      "holds this task",
    )
    const unrelated = createRun(home, {
      agent: "codex",
      cwd: fixture.repo,
      purpose: { kind: "new-task", request: "unrelated work" },
      idempotencyKey: "unrelated-planner",
    })
    await acquireRunLeases(ctx, unrelated, {
      checkout: fixture.repo,
      task: "synthetic-project~different",
    })
    await expect(
      acquireRunLeases(ctx, unrelated, {
        checkout: fixture.repo,
        task: "synthetic-project~different",
        branch: true,
      }),
    ).rejects.toThrow("branch cannot change")
    expect(readRun(home, planner.id)?.nativeSession).toBe(before.nativeSession)
  } finally {
    for (const run of running.reverse())
      await call(`/api/agent-runs/${run.id}/control`, {
        action: "stop",
        generation: run.generation,
      })
    await server.stop()
    fixture.cleanup()
  }
}, 30000)

test("a live terminal in another task blocks branch switching until the person's Start anyway retry", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const made = taskFixture(fixture)
  const other = join(fixture.repo, "docs", "plans", "terminal-work")
  mkdirSync(other, { recursive: true })
  writeFileSync(join(other, "01-plan.md"), readFileSync(join(made.dir, "01-plan.md"), "utf8"))
  const runtime = join(home, "projects", "synthetic-project", "tasks", "terminal-work")
  const live = join(runtime, "live", "external")
  mkdirSync(live, { recursive: true })
  writeFileSync(
    join(live, "hook.json"),
    JSON.stringify({
      at: Date.now(),
      event: "UserPromptSubmit",
      agent: "codex",
      words: "synthetic external work",
    }),
  )
  writeFileSync(
    join(live, "process.json"),
    JSON.stringify({
      at: Date.now(),
      pid: process.pid,
      agent: "codex",
      transcript: null,
      sessionId: "synthetic-terminal",
    }),
  )
  writeFileSync(
    join(runtime, "session.json"),
    JSON.stringify({
      checkout: fixture.repo,
      agent: "codex",
      phase: "implement",
      state: "busy",
      heartbeat: Date.now(),
      since: Date.now(),
    }),
  )
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const request = {
    ...choose(fixture, "terminal-warning"),
    purpose: { kind: "task", task: made.id },
    works: "branch",
    branch: "ql/explicit-anyway",
  }
  const call = (path: string, value: unknown) =>
    server.api(path, { method: "POST", headers: { cookie }, body: JSON.stringify(value) })
  let run: RunSummary | undefined
  try {
    const refused = await call("/api/agent-runs", request)
    expect(refused.status).toBe(409)
    expect(await refused.text()).toContain("Start anyway")
    expect(await fixture.git(["branch", "--show-current"])).toBe("main")
    const approved = await call("/api/agent-runs", { ...request, startAnyway: true })
    expect({
      status: approved.status,
      error: approved.ok ? "" : await approved.clone().text(),
    }).toEqual({ status: 200, error: "" })
    run = (await approved.json()) as RunSummary
    expect(await fixture.git(["branch", "--show-current"])).toBe("ql/explicit-anyway")
    expect(
      JSON.parse(readFileSync(join(home, "runs", run.id, "start-anyway.json"), "utf8")),
    ).toMatchObject({ generation: 1 })
    expect(
      (await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 })).status,
    ).toBe(200)
  } finally {
    if (run && readRun(home, run.id)?.status !== "stopped")
      await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 })
    await server.stop()
    fixture.cleanup()
  }
}, 30000)

test("current global typing policy governs HTTP controls and protected overrides never promote another paired browser", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const server = await startCockpit(fixture)
  const key = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const other = await watchingCookie(server, key)
  const call = (path: string, value: unknown, cookie = other) =>
    fetch(`${server.base}${path}`, {
      method: "POST",
      headers: { cookie, origin: server.base, "content-type": "application/json" },
      body: JSON.stringify(value),
    })
  const policy = (typeFrom: string) =>
    server.api("/api/config", {
      method: "PUT",
      headers: { cookie: key },
      body: JSON.stringify({ typeFrom }),
    })
  let run: RunSummary | undefined
  try {
    expect((await policy("anyPaired")).status).toBe(200)
    expect(
      (
        await call("/api/agent-runs", {
          ...choose(fixture, "protected-denied"),
          settings: { perm: "own" },
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await call("/api/agent-runs", {
          ...choose(fixture, "protected-mode-denied"),
          settings: { permMode: "ask" },
        })
      ).status,
    ).toBe(403)
    const started = await call("/api/agent-runs", choose(fixture, "paired-policy"))
    expect(started.status).toBe(200)
    run = (await started.json()) as RunSummary
    expect(run.canConfigure).toBe(false)
    expect(run.settings?.typeFrom).toBe("anyPaired")
    expect((await policy("keyPaired")).status).toBe(200)
    expect(
      (await call(`/api/agent-runs/${run.id}/control`, { action: "interrupt", generation: 1 }))
        .status,
    ).toBe(403)
    const listed = await fetch(`${server.base}/api/agent-runs`, {
      headers: { cookie: other, origin: server.base },
    })
    expect(
      ((await listed.json()) as { runs: RunSummary[] }).runs.find((r) => r.id === run?.id)
        ?.canStart,
    ).toBe(false)
    expect(
      (await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 })).status,
    ).toBe(200)
  } finally {
    if (run && readRun(home, run.id)?.status !== "stopped")
      await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 }, key)
    await server.stop()
    fixture.cleanup()
  }
}, 30000)

test("Start runs the real detached host, records phase and scrubbed argv/environment, retries idempotently, Stop remains global", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  Object.assign(fixture.env, {
    CLAUDE_CODE_SESSION_ID: "parent-claude",
    CODEX_THREAD_ID: "parent-codex",
    QUALITYLAYER_TASK: "parent-task",
    CLAUDECODE: "1",
    ZENTTY_WINDOW: "parent-terminal",
    TERM_PROGRAM: "Zentty",
    OPENAI_BASE_URL: "http://127.0.0.1:1",
    CLAUDE_CODE_USE_BEDROCK: "1",
  })
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const call = (path: string, value: unknown, c = cookie) =>
    fetch(`${server.base}${path}`, {
      method: "POST",
      headers: { cookie: c, origin: server.base, "content-type": "application/json" },
      body: JSON.stringify(value),
    })
  let run: RunSummary | undefined
  try {
    const request = choose(fixture, "transaction")
    const [a, b] = await Promise.all([
      call("/api/agent-runs", request),
      call("/api/agent-runs", request),
    ])
    expect({ status: a.status, error: a.ok ? "" : await a.clone().text() }).toEqual({
      status: 200,
      error: "",
    })
    expect(b.status).toBe(200)
    run = (await a.json()) as RunSummary
    expect(((await b.json()) as RunSummary).id).toBe(run.id)
    expect(run).toMatchObject({
      status: "running",
      startPhase: "ready",
      generation: 1,
      canRestart: false,
    })
    expect(run.binary).toMatchObject({
      path: fixture.env.QUALITYLAYER_CODEX_BIN,
      version: "codex-cli 0.162.1",
    })
    const launch = readLaunch(home, run.id)
    expect(launch.argv).toContain("--no-daemon")
    // The default: no prompts, no sandbox and no trust question.
    expect(launch.argv).toContain("--dangerously-bypass-approvals-and-sandbox")
    expect(launch.argv).toContain(
      `projects={${JSON.stringify(realpathSync(fixture.repo))}={trust_level="trusted"}}`,
    )
    expect(launch.argv).not.toContain(home)
    expect(launch.argv).not.toContain(fixture.home)
    expect(launch.argv.at(-1)).toBe("Using QualityLayer, plan start feature: transaction")
    expect(launch).toMatchObject({
      cwd: realpathSync(fixture.repo),
      cols: 92,
      rows: 31,
      colors: request.colors,
    })
    for (const key of [
      "CLAUDE_CODE_SESSION_ID",
      "CODEX_THREAD_ID",
      "QUALITYLAYER_TASK",
      "CLAUDECODE",
      "ZENTTY_WINDOW",
      "TERM_PROGRAM",
    ])
      expect(launch.env[key]).toBeUndefined()
    expect(launch.env).toMatchObject({
      OPENAI_BASE_URL: "http://127.0.0.1:1",
      CLAUDE_CODE_USE_BEDROCK: "1",
      QUALITYLAYER_RUN: run.id,
    })
    expect(listRuns(home)).toHaveLength(1)
    const conflict = await call("/api/agent-runs", { ...request, rows: 32 })
    expect(conflict.status).toBe(409)
    expect(await conflict.text()).toContain("different start choices")
    expect(
      (
        await call(`/api/agent-runs/${run.id}/control`, {
          action: "take-control",
          generation: run.generation,
        })
      ).status,
    ).toBe(409)
    const other = await watchingCookie(server, cookie)
    expect((await call("/api/agent-runs", choose(fixture, "other-denied"), other)).status).toBe(403)
    expect(
      (await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 9 }, other))
        .status,
    ).toBe(409)
    const stop = await call(
      `/api/agent-runs/${run.id}/control`,
      { action: "stop", generation: 1 },
      other,
    )
    expect(stop.status).toBe(200)
    expect(await stop.json()).toMatchObject({ status: "stopped", cleanup: { complete: true } })
    const listed = await server.json("/api/agent-runs")
    expect(listed.runs).toHaveLength(1)
    expect((listed.runs as Record<string, unknown>[])[0]?.viewer).toBeUndefined()
  } finally {
    if (run && readRun(home, run.id)?.status !== "stopped")
      await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 })
    await server.stop()
    fixture.cleanup()
  }
}, 30000)

test("Another agent never receives an automatic request and explicit Send request is once only", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const call = (path: string, value: unknown) =>
    server.api(path, { method: "POST", headers: { cookie }, body: JSON.stringify(value) })
  let run: RunSummary | undefined
  try {
    await server.api("/api/config", {
      method: "PUT",
      headers: { cookie },
      body: JSON.stringify({
        otherAgent: { program: fixture.env.QUALITYLAYER_CODEX_BIN, args: ["--trusted"] },
      }),
    })
    const response = await call("/api/agent-runs", {
      ...choose(fixture, "other-explicit"),
      agent: "other",
    })
    expect({
      status: response.status,
      error: response.ok ? "" : await response.clone().text(),
    }).toEqual({ status: 200, error: "" })
    run = (await response.json()) as RunSummary
    expect(run.requestSent).toBe(false)
    expect(readLaunch(home, run.id).argv).toEqual([
      fixture.env.QUALITYLAYER_CODEX_BIN as string,
      "--trusted",
    ])
    const ready = await waitForPtyReceipt(fixture, home, run.id, "startup", (events) =>
      events.some((event) => event.event === "synthetic-ready"),
    )
    expect(fakeInput(ready)).not.toContain("start feature: other-explicit")
    const route = `/api/agent-runs/${run.id}/control`
    const send = { action: "send-request", generation: 1 }
    expect((await call(route, send)).status).toBe(200)
    expect((await call(route, send)).status).toBe(409)
    const events = await waitForPtyReceipt(fixture, home, run.id, "explicit request", (events) =>
      fakeInput(events).includes("start feature: other-explicit"),
    )
    const input = fakeInput(events)
    expect(input.match(/start feature: other-explicit/g)).toHaveLength(1)
    expect((await call(route, { action: "interrupt", generation: 1 })).status).toBe(409)
    expect((await call(route, { action: "restart", generation: 1 })).status).toBe(409)
    expect((await call(route, { action: "stop", generation: 1 })).status).toBe(200)
  } finally {
    if (run && readRun(home, run.id)?.status !== "stopped")
      await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 })
    await server.stop()
    fixture.cleanup()
  }
}, 30000)

test("New terminal opens Codex with the person's arguments and no prompt, and a shell as a login shell", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const call = (path: string, value: unknown, c = cookie, method = "POST") =>
    server.api(path, { method, headers: { cookie: c }, body: JSON.stringify(value) })
  const started: RunSummary[] = []
  try {
    const fake = fixture.env.QUALITYLAYER_CODEX_BIN as string
    const other = await watchingCookie(server, cookie)
    const protectedPatches = [
      { agents: { codex: { args: ["--search"] } } },
      { agents: { codex: { command: fake } } },
      { agents: { codex: { configDir: "/work/codex" } } },
      { terminal: { shell: { program: fake } } },
      { perm: "fewer" },
    ]
    for (const patch of protectedPatches)
      expect(
        (await call("/api/config", patch, other, "PUT")).status,
        `${JSON.stringify(patch)} is protected: only the App and browsers it opened change it`,
      ).toBe(403)
    expect((await call("/api/config", { editor: "zed" }, other, "PUT")).status).toBe(200)
    expect(
      (
        await call(
          "/api/config",
          { agents: { codex: { args: ["--trusted"] } }, terminal: { shell: { program: fake } } },
          cookie,
          "PUT",
        )
      ).status,
    ).toBe(200)
    const unchanged = (await (await server.api("/api/config", { headers: { cookie } })).json()) as {
      config: { agents: { codex: { command: string; args: string[] } }; perm: string }
    }
    expect(unchanged.config.agents.codex).toMatchObject({ command: "", args: ["--trusted"] })
    expect(unchanged.config.perm).toBe("bypass")
    const terminal = (key: string, agent: "codex" | "other", shell?: true) => ({
      agent,
      purpose: { kind: "terminal", ...(shell ? { shell } : {}) },
      cwd: fixture.repo,
      idempotencyKey: key,
      cols: 90,
      rows: 30,
    })
    const codex = await call("/api/agent-runs", terminal("terminal-codex", "codex"))
    expect({ status: codex.status, error: codex.ok ? "" : await codex.clone().text() }).toEqual({
      status: 200,
      error: "",
    })
    const agentRun = (await codex.json()) as RunSummary
    started.push(agentRun)
    const argv = readLaunch(home, agentRun.id).argv
    expect(argv[0]).toBe(fake)
    expect(argv[1]).toBe("--trusted")
    expect(argv).toContain("--no-daemon")
    expect(argv).not.toContain("--dangerously-bypass-approvals-and-sandbox")
    expect(argv.some((arg) => arg.includes("$ql") || arg.includes("qualitylayer next"))).toBe(false)
    expect(argv).not.toContain("-m")
    expect(agentRun).toMatchObject({
      status: "running",
      title: "repo",
      settings: { perm: "own" },
    })
    expect(agentRun.request).toBeUndefined()
    expect(agentRun.settings?.model).toBeUndefined()

    const shell = await call("/api/agent-runs", terminal("terminal-shell", "other", true))
    expect({ status: shell.status, error: shell.ok ? "" : await shell.clone().text() }).toEqual({
      status: 200,
      error: "",
    })
    const shellRun = (await shell.json()) as RunSummary
    started.push(shellRun)
    expect(shellRun.settings?.perm).toBe("own")
    // A login shell is `-l` on Unix; cmd and PowerShell have no such flag, and Windows starts them plain.
    const shellArgs = process.platform === "win32" ? [] : ["-l"]
    expect(readLaunch(home, shellRun.id).argv).toEqual([fake, ...shellArgs])
    expect(shellRun.request).toBeUndefined()
    expect(shellRun.requestSent).toBeUndefined()
    const scopedTask = taskFixture(fixture, "verify")
    const taskDocument = readFileSync(join(scopedTask.dir, "01-plan.md"), "utf8")
    const scoped = await call("/api/agent-runs", {
      agent: "other",
      purpose: { kind: "terminal", shell: true, context: { kind: "task", task: scopedTask.id } },
      idempotencyKey: "task-shell",
    })
    expect({ status: scoped.status, error: scoped.ok ? "" : await scoped.clone().text() }).toEqual({
      status: 200,
      error: "",
    })
    const scopedRun = (await scoped.json()) as RunSummary
    started.push(scopedRun)
    expect(scopedRun.cwd).toBe(realpathSync(fixture.repo))
    expect(readLaunch(home, scopedRun.id).argv).toEqual([fake, ...shellArgs])
    expect(scopedRun.request).toBeUndefined()
    expect(readFileSync(join(scopedTask.dir, "01-plan.md"), "utf8")).toBe(taskDocument)
    const mismatched = await call("/api/agent-runs", {
      agent: "other",
      purpose: scopedRun.purpose,
      cwd: fixture.root,
      idempotencyKey: "wrong-task-shell",
    })
    expect(mismatched.status).toBe(409)
    await Bun.sleep(80)
    const typed = readFileSync(fixture.env.QL_FAKE_EVENTS as string, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { event: string; bytes?: number[] })
      .filter((event) => event.event === "synthetic-input")
      .flatMap((event) => event.bytes ?? [])
    expect(
      Buffer.from(typed).toString(),
      "nothing is typed into a New terminal on the person's behalf",
    ).not.toContain("qualitylayer")

    const listed = (await (
      await server.api("/api/agent-runs", { headers: { cookie } })
    ).json()) as { loginShell?: string; shells?: unknown }
    expect(listed.loginShell).toBe("/bin/sh")
    expect(Array.isArray(listed.shells)).toBe(true)

    for (const [label, body] of [
      ["no checkout", { ...terminal("terminal-nowhere", "codex"), cwd: undefined }],
      ["shell as an agent", terminal("terminal-wrong", "codex", true)],
      ["worktree", { ...terminal("terminal-worktree", "codex"), works: "worktree" }],
      [
        "unknown field",
        { ...terminal("terminal-field", "codex"), purpose: { kind: "terminal", request: "x" } },
      ],
    ] as const) {
      const refused = await call("/api/agent-runs", body)
      expect({ label, status: refused.status }).toEqual({ label, status: 409 })
    }
  } finally {
    for (const run of started)
      if (readRun(home, run.id)?.status !== "stopped")
        await call(`/api/agent-runs/${run.id}/control`, { action: "stop", generation: 1 })
    await server.stop()
    fixture.cleanup()
  }
}, 30000)

test("Start refuses unknown checkout, invalid size, task stage and unconfirmed bypass before launch", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  try {
    const configured = await server.api("/api/config", {
      method: "PUT",
      headers: { cookie },
      body: JSON.stringify({ agents: { codex: { permMode: "on-request" } } }),
    })
    expect(configured.status).toBe(200)
    const variants = [
      { cwd: fixture.home },
      { rows: 0 },
      { settings: { perm: "bypass" } },
      // A Bypass-level mode needs the same confirmation as the level; unknown or mismatched modes never start.
      { settings: { permMode: "full-access" } },
      { settings: { permMode: "no-such-mode" } },
      { settings: { permMode: "ask", perm: "bypass" } },
      { purpose: { kind: "task", task: "synthetic-project~missing" } },
      { purpose: { kind: "ask", team: "team", task: "task", ask: "--implement" } },
      { works: "shared-documents" },
    ]
    for (const patch of variants) {
      const response = await server.api("/api/agent-runs", {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({ ...choose(fixture, "bad-start"), ...patch }),
      })
      expect(response.status).toBe(409)
    }
    expect(listRuns(home)).toHaveLength(0)
  } finally {
    await server.stop()
    fixture.cleanup()
  }
})

test("run API lists independently and requires pairing for agent starts", async () => {
  const fixture = await tmpRepo()
  const server = await startCockpit(fixture)
  try {
    const list = await server.api("/api/agent-runs")
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual({
      runs: [],
      supported: ["darwin", "linux", "win32"].includes(process.platform),
      platform: process.platform,
      canStart: false,
      canConfigure: false,
    })
    const start = await server.api("/api/agent-runs", {
      method: "POST",
      body: JSON.stringify({
        agent: "codex",
        purpose: { kind: "new-task", request: "test" },
        cwd: fixture.repo,
        idempotencyKey: "api-red",
      }),
    })
    expect(start.status).toBe(401)
    expect(listRuns(fixture.env.QUALITYLAYER_HOME as string)).toEqual([])
  } finally {
    await server.stop()
    fixture.cleanup()
  }
})

test.each(["verify", "shipped"])(
  "sidebar recovery continues %s without rewriting the build start or stage",
  async (stage) => {
    const fixture = await tmpRepo()
    const home = registered(fixture)
    const task = taskFixture(fixture, stage)
    const server = await startCockpit(fixture)
    const cookie = (await server.api("/api/session", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0] as string
    const runtime = join(home, "projects", "synthetic-project", "tasks", "service-build")
    mkdirSync(runtime, { recursive: true })
    const startPath = join(runtime, "start.json")
    writeFileSync(startPath, '{"original":true}\n')
    let run: RunSummary | undefined
    try {
      const response = await server.api("/api/agent-runs", {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({
          agent: "codex",
          purpose: { kind: "task", task: task.id },
          works: "checkout",
          idempotencyKey: `recover-${stage}`,
        }),
      })
      expect({
        status: response.status,
        error: response.ok ? "" : await response.clone().text(),
      }).toEqual({ status: 200, error: "" })
      run = (await response.json()) as RunSummary
      const launch = readLaunch(home, run.id)
      expect(launch.argv.join(" ")).toContain(
        stage === "verify" ? "continue verification of task" : "continue the approved task",
      )
      expect(readFileSync(join(task.dir, "01-plan.md"), "utf8")).toContain(`stage: ${stage}`)
      expect(readFileSync(startPath, "utf8")).toBe('{"original":true}\n')
    } finally {
      if (run)
        await server.api(`/api/agent-runs/${run.id}/control`, {
          method: "POST",
          headers: { cookie },
          body: JSON.stringify({ action: "stop", generation: run.generation }),
        })
      await server.stop()
      fixture.cleanup()
    }
  },
)

test("run metadata emits one separate topic while terminal output never emits document refreshes", async () => {
  const fixture = await tmpRepo()
  const home = registered(fixture)
  const hub = new Hub()
  const seen: StreamEvent[] = []
  hub.subscribe((event) => seen.push(event))
  const stop = await startWatching(realCtx({ env: fixture.env, cwd: fixture.repo }), hub)
  try {
    // Initial watcher setup can report the already-created project directory before its first flush.
    await Bun.sleep(1200)
    seen.length = 0
    const folder = join(home, "runs", "synthetic-event")
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, "host.json"), JSON.stringify({ status: "running" }))
    const deadline = Date.now() + 20_000
    while (!seen.some((event) => event.type === "run-changed") && Date.now() < deadline)
      await Bun.sleep(25)
    expect(seen.some((event) => event.type === "run-changed")).toBe(true)
    expect(seen.every((event) => event.type === "run-changed")).toBe(true)
    seen.length = 0
    for (let i = 0; i < 12; i++)
      writeFileSync(join(folder, "replay.bin"), `synthetic terminal output ${i}`)
    await Bun.sleep(1300)
    expect(seen).toEqual([])
  } finally {
    stop()
    fixture.cleanup()
  }
})

test("an agent turned off in Settings cannot be started and is not listed, until it is turned on", async () => {
  const fixture = await tmpRepo()
  registered(fixture)
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const call = (path: string, value: unknown, method = "POST") =>
    server.api(path, { method, headers: { cookie }, body: JSON.stringify(value) })
  const listed = async () =>
    (
      (await (await server.api("/api/agents", { headers: { cookie } })).json()) as {
        agents: { agent: string }[]
      }
    ).agents.map((row) => row.agent)
  const terminal = (key: string) => ({
    agent: "codex",
    purpose: { kind: "terminal" },
    cwd: fixture.repo,
    idempotencyKey: key,
    cols: 90,
    rows: 30,
  })
  let started: RunSummary | undefined
  try {
    expect(await listed()).toContain("codex")
    expect(
      (await call("/api/config", { agents: { codex: { enabled: false } } }, "PUT")).status,
    ).toBe(200)
    const refused = await call("/api/agent-runs", terminal("agent-off"))
    expect(refused.ok).toBe(false)
    expect(await refused.text()).toContain("Codex is turned off in Settings")
    expect(await listed()).not.toContain("codex")
    expect(
      (await call("/api/config", { agents: { codex: { enabled: true } } }, "PUT")).status,
    ).toBe(200)
    expect(await listed()).toContain("codex")
    const accepted = await call("/api/agent-runs", terminal("agent-on"))
    expect({
      status: accepted.status,
      error: accepted.ok ? "" : await accepted.clone().text(),
    }).toEqual({
      status: 200,
      error: "",
    })
    started = (await accepted.json()) as RunSummary
  } finally {
    if (started)
      await call(`/api/agent-runs/${started.id}/control`, { action: "stop", generation: 1 })
    await server.stop()
    fixture.cleanup()
  }
}, 30000)
