// The work budget of the App server. On 2026-10-09 an installed server started dozens of git
// processes a second. This test starts the built server on a temp repository and a temp HOME with
// an open event stream, lets it sit idle, then writes files in a burst while a stand-in page reads
// again on each event as the real page does. Idle, over 60 s: no child process of any kind (read
// from the server's own spawn log), no event. After the burst: a bounded number of events and git
// processes, and no growth of files in the QualityLayer home. It asserts counts, not CPU or
// memory. A change to the server, a poll, a watcher, a hook or a background command keeps this
// test green (AGENTS.md).

import { expect, test } from "bun:test"
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import {
  hasEnabledInboundAutomations,
  startInboundFactoryScheduler,
} from "../../src/core/factory-runtime/inbound-scheduler.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { nativeProcess } from "../../src/core/run/processes.ts"
import { windowsProcessBirth } from "../../src/core/run/windows.ts"
import { writePullRequestRecord } from "../../src/core/ship/pr-record.ts"
import type { WakeDeps } from "../../src/core/ship/pr-wake.ts"
import { createTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { cachingGit } from "../../src/server/git-cache.ts"
import {
  pollPullRequests,
  pullRequestInterval,
  resetPullRequestSchedule,
} from "../../src/server/pull-request-poll.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { FAKE_PULL_URL, installFakeGh } from "../helpers/fakeGh.ts"
import { fakeClock } from "../helpers/memCtx.ts"
import { killTreeAndWait, stopWindowsTree } from "../helpers/processTree.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import {
  BINARY,
  ensureBuilt,
  removeOwnedFixtureDirectory,
  tmpRepo,
  windowsFixtureEnvironment,
} from "../helpers/tmpRepo.ts"
import { windowsMemoryAclDiagnostic } from "../helpers/windowsMemoryAcl.ts"

const IDLE_MS = 60_000
const WARM_MS = 3_000
const BURST_FILES = 60

test("the pull request poll starts a bounded number of gh processes: quiet pull requests are read less often, and a gh that fails is backed off", async () => {
  const repo = await tmpRepo()
  const gh = installFakeGh(repo.root)
  repo.env.PATH = `${gh.bin}${delimiter}${repo.env.PATH}`
  const clock = fakeClock(Date.now())
  const real = realCtx({ env: repo.env, cwd: repo.repo })
  // The server's git, as `serve` gives it to the poll: its questions are answered from what stands.
  const ctx = { ...real, clock, git: cachingGit(real) }
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const TASKS = 3
  for (let n = 0; n < TASKS; n++) {
    const task = await createTask(ctx, ref.data, `Budget task ${n}`)
    await patchReadme(ctx, task, { stage: "shipped" })
    await writePullRequestRecord(ctx, task, {
      url: FAKE_PULL_URL,
      number: 412,
      state: "open",
      head: "h0",
      base: "main",
      branch: "feature/x",
      checks: [],
      threads: [],
      changesRequested: false,
      reviewers: [],
      stats: null,
      readAt: 0,
    })
  }
  const nobody: WakeDeps = {
    place: async () => ({ say: "wait" }),
    planLeft: async () => null,
    resume: async () => {
      throw new Error("not resumed")
    },
    send: async () => {},
    stop: async () => "stopped",
  }
  const views = () => gh.calls().filter((call) => call[0] === "pr" && call[1] === "view").length
  const interval = pullRequestInterval(ctx)
  /** Rounds at every interval for `hours`; the gh processes started in all, and the most in one round. */
  const run = async (hours: number) => {
    gh.clear()
    let most = 0
    for (let at = 0; at < (hours * 3_600_000) / interval; at++) {
      const before = gh.calls().length
      await pollPullRequests(ctx, nobody)
      most = Math.max(most, gh.calls().length - before)
      clock.set(clock.now() + interval)
    }
    return { views: views(), most }
  }
  // The rounds run on the fake clock, and the gh answers come from this process: what is counted is
  // each call the poll makes, not what a process costs the system to start (a few hundred of them
  // took the Windows runner past its limit).
  const restoreSpawn = gh.inProcess()
  try {
    resetPullRequestSchedule()
    gh.pull({})
    // Nothing changes for four hours: the first hour is read every round, then every third round.
    const quiet = await run(4)
    const perTask = quiet.views / TASKS
    expect(perTask).toBeGreaterThan(30)
    expect(perTask).toBeLessThan(75)
    // One read is a few processes (the pull request, its threads), never a burst.
    expect(quiet.most).toBeLessThanOrEqual(TASKS * 3)

    // A failing check the agent could not be told about yet (its session is busy) is read every round
    // for as long as it waits: four hours of it is a read per round, still never a burst.
    resetPullRequestSchedule()
    gh.pull({ checks: [{ name: "CI", conclusion: "FAILURE" }] })
    const waiting = await run(4)
    const rounds = (4 * 3_600_000) / interval
    expect(waiting.views / TASKS).toBeGreaterThanOrEqual(rounds - 1)
    expect(waiting.most).toBeLessThanOrEqual(TASKS * 3)
    gh.pull({})

    // GitHub cannot be reached: every read fails, and the whole poll waits longer after each round.
    resetPullRequestSchedule()
    rmSync(join(gh.state, "pr.json"))
    const down = await run(2)
    expect(down.views).toBeLessThan(TASKS * 10)
    expect(down.most).toBeLessThanOrEqual(TASKS * 3)

    // And it is read normally again once it answers (the wait is over after half an hour at most).
    gh.pull({})
    clock.set(clock.now() + 31 * 60_000)
    const before = views()
    await pollPullRequests(ctx, nobody)
    expect(views() - before).toBe(TASKS)
  } finally {
    restoreSpawn()
    repo.cleanup()
  }
})

/** Every file under a folder with its size: what the home holds. */
function inventory(dir: string): { files: number; bytes: number } {
  let files = 0
  let bytes = 0
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) {
        files++
        bytes += statSync(path).size
      }
    }
  }
  walk(dir)
  return { files, bytes }
}

const lines = (path: string): string[] => {
  try {
    return readFileSync(path, "utf8").split("\n").filter(Boolean)
  } catch {
    return []
  }
}

test.concurrent("an idle App server starts no process and sends no event, and a burst of file writes stays bounded", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  try {
    await repo.run(["task", "start", "Resource budget"])
    const task = readdirSync(join(repo.repo, "docs", "plans")).find((name) => !name.startsWith("."))
    if (task === undefined) throw new Error("the task has no folder")
    const taskDir = join(repo.repo, "docs", "plans", task)
    // The body is the fixture's; the frontmatter (the task's identity) stays as the CLI wrote it.
    writeFileSync(
      join(taskDir, "01-plan.md"),
      replaceBody(
        readFileSync(join(taskDir, "01-plan.md"), "utf8"),
        "## Engineering decisions\n\nUse existing navigation.\n",
      ),
    )

    // Every child process the server starts, of any kind, is written to this log by the server.
    const spawnLog = join(repo.root, "spawns.log")
    repo.env.QUALITYLAYER_SPAWN_LOG = spawnLog
    const gitSpawns = () => lines(spawnLog).filter((line) => /^\d+ git(\.exe)?$/i.test(line)).length

    const server = await startCockpit(repo)
    repo.onCleanup(() => {
      void server.kill()
    })

    // The page: one open event stream, and on each event the reads the page makes again.
    let events = 0
    let hellos = 0
    let lastEventAt = Date.now()
    /** What each event said, so an idle one names its kind and path. */
    const seen: string[] = []
    const reads = { count: 0 }
    let taskId = ""
    const readAgain = async () => {
      if (taskId === "") return
      const id = encodeURIComponent(taskId)
      for (const path of ["/api/tasks", `/api/tasks/${id}`, `/api/tasks/${id}/walkthrough`]) {
        reads.count++
        await (await server.api(path)).text()
      }
    }
    const abort = new AbortController()
    const stream = await server.api("/stream", { signal: abort.signal })
    const pump = (async () => {
      const reader = (stream.body as ReadableStream<Uint8Array>).getReader()
      const decoder = new TextDecoder()
      try {
        for (;;) {
          const chunk = await reader.read()
          if (chunk.done) return
          for (const message of decoder.decode(chunk.value).split("\n\n")) {
            if (!message.startsWith("data:")) continue
            if (message.includes('"hello"')) hellos++
            else {
              events++
              lastEventAt = Date.now()
              seen.push(message.slice(5).trim())
              void readAgain().catch(() => {})
            }
          }
        }
      } catch {
        // closed with the test
      }
    })()
    const listed = (await server.json("/api/tasks")).tasks as { id: string }[]
    taskId = listed[0]?.id ?? ""
    expect(taskId).not.toBe("")

    // Startup work (the first reads, the version checks, a first poll's write) is not idle: let
    // it end, and then wait for a quiet moment. Anything that recurs still falls in the idle window.
    await readAgain()
    await Bun.sleep(WARM_MS)
    for (
      const until = Date.now() + 10_000;
      Date.now() - lastEventAt < 2_000 && Date.now() < until;
    )
      await Bun.sleep(100)

    // Viewing is a real POST, but it changes no task page and feeds no watched root.
    const taskBeforeViewing = inventory(taskDir)
    const eventsBeforeViewing = events
    for (let n = 0; n < 20; n++) {
      const response = await server.api(`/api/tasks/${encodeURIComponent(taskId)}/viewing`, {
        method: "POST",
        body: JSON.stringify({ doc: "01-plan.md", section: "engineering-decisions" }),
      })
      expect(response.status).toBe(200)
    }
    expect(inventory(taskDir)).toEqual(taskBeforeViewing)
    expect(events).toBe(eventsBeforeViewing)

    // Idle.
    const homeBefore = inventory(join(repo.home, ".qualitylayer"))
    const spawnsBefore = lines(spawnLog).length
    const eventsBefore = events
    const seenBefore = seen.length
    await Bun.sleep(IDLE_MS)
    const idleSpawned = lines(spawnLog).slice(spawnsBefore)
    const idleSpawns = idleSpawned.length
    const idleEvents = events - eventsBefore

    // A burst: an agent writing document and note files for a few seconds.
    const gitAtBurst = gitSpawns()
    const eventsAtBurst = events
    const burstStart = Date.now()
    for (let i = 0; i < BURST_FILES; i++) {
      writeFileSync(join(taskDir, `note-${i % 6}.md`), `burst ${i}\n`.repeat(20))
      await Bun.sleep(50)
    }
    await Bun.sleep(2_500)
    const burstMs = Date.now() - burstStart
    const burstGit = gitSpawns() - gitAtBurst
    const burstEvents = events - eventsAtBurst
    const homeAfter = inventory(join(repo.home, ".qualitylayer"))

    abort.abort()
    await pump
    const report = {
      idleSpawns,
      ...(idleSpawns > 0 ? { idleSpawned } : {}),
      idleEvents,
      burstSeconds: Number((burstMs / 1000).toFixed(1)),
      burstEvents,
      burstPageReads: reads.count,
      burstGitSpawns: burstGit,
      homeFilesBefore: homeBefore.files,
      homeFilesAfter: homeAfter.files,
      homeBytesGrowth: homeAfter.bytes - homeBefore.bytes,
    }
    console.log(`resource budget: ${JSON.stringify(report)}`)

    expect(hellos).toBe(1)
    expect(
      idleEvents,
      `idle events: ${seen.slice(seenBefore, seenBefore + idleEvents).join(" | ")}`,
    ).toBe(0)
    expect(idleSpawns, `idle spawns: ${lines(spawnLog).slice(spawnsBefore).join(" | ")}`).toBe(0)
    // About one event a second at most, however fast the files change.
    expect(burstEvents).toBeGreaterThan(0)
    expect(burstEvents).toBeLessThanOrEqual(Math.ceil(burstMs / 1000) + 2)
    // The page's reads of the task share git's answers: a few processes a second, not hundreds.
    expect(burstGit).toBeLessThan(Math.ceil(burstMs / 1000) * 10)
    expect(homeAfter.files - homeBefore.files).toBeLessThanOrEqual(5)
    expect(homeAfter.bytes - homeBefore.bytes).toBeLessThan(256 * 1024)
  } finally {
    repo.cleanup()
  }
}, 240_000)

// The memory model (MiniLM on WebAssembly) is loaded by a search. One search process answers and
// exits; an MCP server answers a search and exits when its input closes.

async function memoryStage<T>(
  stage: string,
  work: () => Promise<T>,
  timeoutMs = 30_000,
): Promise<T> {
  console.log(`memory stage: ${stage}:start`)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Memory resource stage timed out: ${stage}`)),
          timeoutMs,
        )
      }),
    ])
    console.log(`memory stage: ${stage}:done`)
    return result
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function ownMemoryChild(child: Bun.Subprocess) {
  const identity = process.platform === "win32" ? null : nativeProcess(child.pid)
  const birth = process.platform === "win32" ? windowsProcessBirth(child.pid) : null
  return async () => {
    if (child.exitCode === null) {
      if (process.platform === "win32") {
        const expected = birth === null ? null : { pid: child.pid, nativeStart: birth }
        for (const wait of stopWindowsTree(child.pid, expected)) await Bun.sleep(wait)
      } else await killTreeAndWait(child.pid, identity)
    }
    await memoryStage("owned-child-exit", () => child.exited, 5_000)
  }
}

/** One run of `command` to its end; null on Windows, where this search has not run. */
async function runOnce(
  command: string[],
  cwd: string,
  env: Record<string, string>,
  own: (child: Bun.Subprocess) => void,
) {
  if (process.platform === "win32") return null
  const proc = Bun.spawn(command, { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  own(proc)
  const [stdout, , code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { code, stdout }
}

test.concurrent("a memory search answers, and the memory mcp server answers a search and exits when its input closes", async () => {
  await ensureBuilt()
  const repo = await tmpRepo()
  const owned: (() => Promise<void>)[] = []
  let bodyFailure: unknown
  try {
    const store = Bun.spawn(
      [
        BINARY,
        "memory",
        "store",
        "--title",
        "Cache schema keys",
        "--content",
        "Include a schema revision in parser cache keys.",
        "--kind",
        "pattern",
        "--json",
      ],
      { cwd: repo.repo, env: repo.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    )
    owned.push(ownMemoryChild(store))
    const stored = await memoryStage("store", async () => {
      const [stdout, stderr, code] = await Promise.all([
        new Response(store.stdout).text(),
        new Response(store.stderr).text(),
        store.exited,
      ])
      let json: Record<string, unknown> = {}
      try {
        json = JSON.parse(stdout)
      } catch {
        /* The existing error diagnostic retains non-JSON output. */
      }
      return { code, stdout, stderr, json }
    })
    const error = stored.json.error as { code?: unknown; message?: unknown } | undefined
    const aclDiagnostic = await windowsMemoryAclDiagnostic({
      platform: process.platform,
      exit: stored.code,
      errorMessage: error?.message,
      fixtureRoot: repo.root,
      stateHome: repo.env.QUALITYLAYER_HOME as string,
    }).catch(() => ({ outcome: "unavailable", reason: "diagnostic-failed" }))
    const failure =
      stored.code === 0
        ? undefined
        : JSON.stringify({
            command: "memory store",
            exit: stored.code,
            errorCode: typeof error?.code === "string" ? error.code.slice(0, 128) : undefined,
            errorMessage:
              typeof error?.message === "string" ? error.message.slice(0, 1024) : undefined,
            stdoutBytes: Buffer.byteLength(stored.stdout),
            stderrBytes: Buffer.byteLength(stored.stderr),
            stdoutTail: stored.stdout.slice(-2048),
            stderrTail: stored.stderr.slice(-2048),
            aclDiagnostic,
          })
    expect(stored.code, failure).toBe(0)

    const search = await memoryStage("peak-search", () =>
      runOnce(
        [BINARY, "memory", "search", "parser caching", "--json"],
        repo.repo,
        repo.env,
        (child) => owned.push(ownMemoryChild(child)),
      ),
    )
    if (search) {
      expect(search.code).toBe(0)
      expect(JSON.parse(search.stdout).semantic).toBe("full")
    }

    const server = Bun.spawn([BINARY, "memory", "mcp"], {
      cwd: repo.repo,
      env: repo.env,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "ignore",
    })
    owned.push(ownMemoryChild(server))
    const reader = (server.stdout as ReadableStream<Uint8Array>).getReader()
    const decoder = new TextDecoder()
    let buffered = ""
    const call = async (id: number, method: string, params: object) =>
      memoryStage(`rpc-${method}`, async () => {
        server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
        await server.stdin.flush()
        for (;;) {
          const end = buffered.indexOf("\n")
          if (end !== -1) {
            const line = buffered.slice(0, end)
            buffered = buffered.slice(end + 1)
            return JSON.parse(line) as {
              result?: { content?: { text: string }[]; isError?: boolean }
            }
          }
          const chunk = await reader.read()
          if (chunk.done) throw new Error("the memory server closed its output")
          buffered += decoder.decode(chunk.value)
        }
      })
    try {
      await call(1, "initialize", {})
      const answered = await call(2, "tools/call", {
        name: "memory_search",
        arguments: { query: "parser caching" },
      })
      expect(answered.result?.isError).toBeUndefined()
      expect(JSON.parse(answered.result?.content?.[0]?.text ?? "{}").lessons).toHaveLength(1)
    } finally {
      server.stdin.end()
      try {
        await memoryStage("reader-cancel", () => reader.cancel(), 5_000)
      } finally {
        reader.releaseLock()
      }
    }
    // Closing the input is the only way the server ends.
    const exited = await Promise.race([
      server.exited,
      Bun.sleep(5_000).then(() => "still running" as const),
    ])
    if (exited === "still running") server.kill()
    expect(exited).toBe(0)
  } catch (cause) {
    bodyFailure = cause
  } finally {
    const cleanup = await Promise.allSettled(owned.reverse().map((stop) => stop()))
    const failures = cleanup.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    )
    if (failures.length) {
      bodyFailure = new AggregateError(
        bodyFailure === undefined ? failures : [bodyFailure, ...failures],
        "Owned memory fixture cleanup failed",
      )
    } else {
      try {
        repo.cleanup()
      } catch (cause) {
        bodyFailure = bodyFailure === undefined ? cause : new AggregateError([bodyFailure, cause])
      }
    }
  }
  if (bodyFailure !== undefined) throw bodyFailure
})

test("a timed-out memory RPC still reaps its owned process before fixture deletion", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-memory-timeout-"))
  const child = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
    cwd: root,
    env: {
      HOME: root,
      QUALITYLAYER_HOME: join(root, ".qualitylayer"),
      ...(process.platform === "win32" ? windowsFixtureEnvironment(root, root) : {}),
    },
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  })
  const stop = ownMemoryChild(child)
  try {
    await expect(
      memoryStage("fixture-rpc", () => new Promise<never>(() => {}), 10),
    ).rejects.toThrow("Memory resource stage timed out: fixture-rpc")
  } finally {
    await stop()
    removeOwnedFixtureDirectory(root)
  }
  expect(await child.exited).toBeNumber()
  expect(
    process.platform === "win32" ? windowsProcessBirth(child.pid) : nativeProcess(child.pid),
  ).toBeNull()
})

test("the inbound factory scheduler performs zero active ticks or child spawns when no automation is locally enabled", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-inbound-budget-"))
  try {
    const ctx = realCtx({
      cwd: root,
      env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer"), PATH: process.env.PATH },
    })
    expect(await hasEnabledInboundAutomations(ctx)).toBe(false)
    let activeTicks = 0
    const stop = startInboundFactoryScheduler(ctx, {
      intervalMs: 15_000,
      onActiveTick: async () => {
        activeTicks++
      },
    })
    try {
      await Bun.sleep(50)
      expect(activeTicks).toBe(0)
    } finally {
      stop()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
