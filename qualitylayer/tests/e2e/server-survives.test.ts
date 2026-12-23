// The built server outlives bad input: a task document with broken front matter, a task folder it
// cannot read, a git that dies mid-read, a route that throws, a stray rejection and an uncaught
// exception. Each one fails its own request (or ends the process cleanly, for the exception);
// the list and another task's detail keep answering, and the pid never changes.

import { afterEach, describe, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import { pidAlive } from "../../src/core/self.ts"
import { type Cockpit, readLockFile, startCockpit, testPort } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

type Listed = { id: string; slug: string }

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const action of cleanups.splice(0).reverse()) await action()
})

/** Make a folder unreadable until the test ends: `chmod 000`, or an ACL deny on Windows. */
function denyReading(folder: string): void {
  if (process.platform === "win32") {
    const user = process.env.USERNAME ?? ""
    Bun.spawnSync(["icacls", folder, "/deny", `${user}:(OI)(CI)F`])
    cleanups.push(() => void Bun.spawnSync(["icacls", folder, "/remove:d", user]))
    return
  }
  chmodSync(folder, 0o000)
  cleanups.push(() => chmodSync(folder, 0o755))
}

/** A project with two tasks (`healthy` and `broken`) and a git on PATH that dies on demand. */
async function project() {
  await ensureBuilt()
  const repo = await tmpRepo()
  const killGit = join(repo.root, "kill-git")
  const marker = join(repo.root, "git-dies")
  const hits = join(repo.root, "git-died")
  mkdirSync(killGit)
  const realGit = Bun.which("git")
  if (realGit === null) throw new Error("git is not on PATH")
  fakeExecutable(
    killGit,
    "git",
    `import { appendFileSync, existsSync } from "node:fs"
if (existsSync(${JSON.stringify(marker)})) {
  appendFileSync(${JSON.stringify(hits)}, "x")
  process.stdout.write("partial output")
  process.kill(process.pid, "SIGKILL")
}
const done = Bun.spawnSync([${JSON.stringify(realGit)}, ...process.argv.slice(2)], {
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
})
process.exit(done.exitCode)
`,
  )
  cleanups.push(() => {
    repo.cleanup()
  })
  await repo.run(["task", "start", "healthy task"], { env: { CODEX_THREAD_ID: "healthy" } })
  await repo.run(["task", "start", "broken task"], {
    env: { CODEX_THREAD_ID: "", CLAUDE_CODE_SESSION_ID: "broken" },
  })
  repo.env.PATH = `${killGit}${delimiter}${repo.env.PATH}`
  const plans = join(repo.repo, "docs", "plans")
  const slugs = readdirSync(plans)
  const slugOf = (word: string) => {
    const found = slugs.find((slug) => slug.includes(word))
    if (found === undefined) throw new Error(`no ${word} task among ${slugs.join(", ")}`)
    return found
  }
  return {
    repo,
    healthy: slugOf("healthy"),
    broken: slugOf("broken"),
    plans,
    gitDies: () => writeFileSync(marker, "x"),
    /** A commit made past the wrapper: HEAD moves, so what the server cached of git is stale. */
    commit: () =>
      Bun.spawnSync(
        [realGit, "commit", "--quiet", "--allow-empty", "-m", "moved under the server"],
        { cwd: repo.repo, env: repo.env },
      ),
    /** How many times the wrapper has killed itself. */
    gitDeaths: () => (existsSync(hits) ? readFileSync(hits, "utf8").length : 0),
  }
}

type Project = Awaited<ReturnType<typeof project>>

const crashLines = (repo: TmpRepo) => {
  const path = join(repo.home, ".qualitylayer", "crash.log")
  return existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => line !== "")
    : []
}

async function listed(server: Cockpit): Promise<Listed[]> {
  const response = await server.api("/api/tasks")
  expect(response.status).toBe(200)
  return ((await response.json()) as { tasks: Listed[] }).tasks
}

/** The task ids as the App knows them, from a server that is stopped again before the fault starts. */
async function idsOf(world: Project): Promise<{ healthy: string; broken: string }> {
  const server = await startCockpit(world.repo)
  const tasks = await listed(server)
  await server.stop()
  const find = (slug: string) => {
    const task = tasks.find((candidate) => candidate.slug === slug)
    if (task === undefined) throw new Error(`${slug} is not listed`)
    return task.id
  }
  return { healthy: find(world.healthy), broken: find(world.broken) }
}

/** A server with an open event stream, started with the test-only fault `fault` when given. */
async function serverWith(world: Project, fault?: string) {
  if (fault !== undefined) world.repo.env.QUALITYLAYER_TEST_THROW = fault
  const server = await startCockpit(world.repo)
  cleanups.push(() => server.kill())
  const stream = await server.api("/stream")
  const reader = stream.body?.getReader()
  const state = { ended: false }
  void (async () => {
    try {
      while (reader !== undefined && !(await reader.read()).done);
    } catch {
      // a closed connection ends the loop
    }
    state.ended = true
  })()
  cleanups.push(() => void reader?.cancel().catch(() => {}))
  return { server, stream: state }
}

/** After trouble: the list and the healthy task answer, the pid is the same, the stream is open. */
async function stillServing(
  world: Project,
  running: { server: Cockpit; stream: { ended: boolean } },
  ids: { healthy: string },
) {
  expect((await listed(running.server)).map((task) => task.slug)).toContain(world.healthy)
  expect((await running.server.api(`/api/tasks/${ids.healthy}`)).status).toBe(200)
  expect((await readLockFile(world.repo))?.pid).toBe(running.server.pid)
  expect(pidAlive(running.server.pid)).toBe(true)
  expect(running.stream.ended).toBe(false)
}

describe("a broken task", () => {
  test("with broken front matter or an unreadable folder drops out of the list, each fault once in crash.log", async () => {
    const world = await project()
    const ids = await idsOf(world)
    const running = await serverWith(world)
    // The Discuss document carries the task's front matter: the one a task is read from.
    const doc = join(world.plans, world.broken, "01-plan.md")

    // Still marked as a task of the three steps (`layout: three`), but its stage cannot be used: a
    // folder without that marker is an earlier task, opened as plain files; only this one is broken.
    writeFileSync(doc, '---\nlayout: three\nstage: [unclosed\ntitle: "never closed\n---\nbody\n')
    await stillServing(world, running, ids)
    // Its page answers the unreadable-task code, and the folder is named once however often it is asked.
    for (let i = 0; i < 3; i++) {
      const detail = await running.server.api(`/api/tasks/${ids.broken}`)
      expect(detail.headers.get("content-type")).toContain("application/json")
      expect(((await detail.json()) as { error: { code: string } }).error.code).toBe(
        "task_unreadable",
      )
    }
    const named = crashLines(world.repo).filter((line) => line.includes(world.broken))
    expect(named).toHaveLength(1)
    expect(named[0]).toContain(" task v")

    // A superuser reads any folder, so there is nothing to refuse it.
    if (process.getuid?.() !== 0) {
      denyReading(join(world.plans, world.broken))
      for (let i = 0; i < 3; i++) await stillServing(world, running, ids)
      const detail = await running.server.api(`/api/tasks/${ids.broken}`)
      expect(detail.headers.get("content-type")).toContain("application/json")
      expect(((await detail.json()) as { error: { code: string } }).error.code).toBe(
        "task_unreadable",
      )
      const lines = crashLines(world.repo).filter((line) => line.includes(world.broken))
      // A new fault of the same folder, so one more line, however often it is asked.
      expect(lines).toHaveLength(2)
      expect(lines[1]).toMatch(/EACCES|EPERM/)
    }
  }, 60_000)
})

describe("a stray rejection", () => {
  test("is logged and the server keeps answering with the same pid", async () => {
    const world = await project()
    const ids = await idsOf(world)
    const running = await serverWith(world, "rejection")
    await stillServing(world, running, ids)
    for (let i = 0; i < 100 && crashLines(world.repo).length === 0; i++) await Bun.sleep(50)
    const lines = crashLines(world.repo)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(" rejection v")
    expect(lines[0]).toContain("Error: test rejection …")
    expect(lines[0]).not.toContain("abc123")
    await stillServing(world, running, ids)
  }, 60_000)
})

describe("a route that throws", () => {
  test("answers a short JSON error for that request only", async () => {
    const world = await project()
    const ids = await idsOf(world)
    const running = await serverWith(world, `route:/api/tasks/${ids.broken}`)
    const failed = await running.server.api(`/api/tasks/${ids.broken}`)
    const text = await failed.text()
    expect(failed.status).toBe(500)
    expect(failed.headers.get("content-type")).toContain("application/json")
    expect(text).not.toContain("<html")
    expect(JSON.parse(text)).toEqual({
      ok: false,
      error: { code: "internal", message: "The server could not answer this request." },
    })
    await stillServing(world, running, ids)
    const lines = crashLines(world.repo)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(" request v")
  }, 60_000)
})

describe("a git that dies mid-read", () => {
  test("costs the answers git would have given, never the server", async () => {
    const world = await project()
    const ids = await idsOf(world)
    const running = await serverWith(world)
    await stillServing(world, running, ids)
    world.gitDies()
    // Git's answers are cached on what moves them: a commit makes the next read ask git again.
    world.commit()
    for (let i = 0; i < 40 && world.gitDeaths() === 0; i++) {
      for (const route of ["", "/branch", "/changes"])
        await running.server.api(`/api/tasks/${ids.healthy}${route}`)
      await Bun.sleep(50)
    }
    expect(world.gitDeaths()).toBeGreaterThan(0)
    await stillServing(world, running, ids)
    expect((await running.server.api(`/api/tasks/${ids.broken}`)).status).toBeLessThan(500)
  }, 60_000)
})

describe("an uncaught exception", () => {
  test("ends the process with code 1 and frees the lock", async () => {
    const world = await project()
    world.repo.env.QUALITYLAYER_TEST_THROW = "exception"
    const proc = Bun.spawn([BINARY, "serve", "--port", String(testPort())], {
      cwd: world.repo.repo,
      env: world.repo.env,
      stdout: "ignore",
      stderr: "ignore",
    })
    cleanups.push(() => void proc.kill("SIGKILL"))
    let lock = await readLockFile(world.repo)
    for (let i = 0; i < 100 && lock?.pid !== proc.pid; i++) {
      await Bun.sleep(50)
      lock = await readLockFile(world.repo)
    }
    if (lock === null) throw new Error("the server wrote no lock")
    await fetch(`http://127.0.0.1:${lock.port}/api/tasks`, {
      headers: {
        "x-qualitylayer-token": lock.token,
        origin: `http://127.0.0.1:${lock.port}`,
      },
    }).catch(() => {})
    expect(await proc.exited).toBe(1)
    const left = await readLockFile(world.repo)
    expect(left === null || !pidAlive(left.pid)).toBe(true)
    const lines = crashLines(world.repo)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(" exception v")
  }, 60_000)
})
