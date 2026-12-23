// A new App must never attach to a server of another build, and an install or an update must
// leave none of the old ones running. Two builds are told apart by `QUALITYLAYER_BUILD_ID` (the
// same binary under two identities, as the suites do), a temp HOME holds each lock.

import { beforeAll, test as bunTest, describe, expect } from "bun:test"
import { AsyncLocalStorage } from "node:async_hooks"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { executableName } from "../../src/core/platform.ts"
import { pidAlive } from "../../src/core/self.ts"
import { testPort } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { killTree } from "../helpers/processTree.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { budget } from "../helpers/windowsBudget.ts"

beforeAll(ensureBuilt)

// Every test has a repository and home of its own, so the tests share nothing and run side by
// side. `repo` is the repository of the test that is running.
const running = new AsyncLocalStorage<TmpRepo>()
const repo = new Proxy({} as TmpRepo, {
  get: (_, key) => Reflect.get(running.getStore() as TmpRepo, key),
})
// Side by side where a process starts quickly. On Windows each start of the compiled binary and each
// question put to the system about a process costs seconds, and ten tests asking at once on a four-core
// runner starve one another past their 30 s: there they follow each other.
const place = process.platform === "win32" ? bunTest : bunTest.concurrent
const test = (name: string, body: () => Promise<unknown>, timeout?: number) =>
  place(
    name,
    async () => {
      const own = await tmpRepo()
      try {
        await running.run(own, body)
      } finally {
        own.cleanup()
      }
    },
    timeout,
  )

type Lock = { pid: number; port: number; token: string; build?: string; exe?: string }

async function readLock(home = repo.home): Promise<Lock | null> {
  const file = Bun.file(join(home, ".qualitylayer", "cockpit.lock"))
  try {
    return (await file.json()) as Lock
  } catch {
    return null
  }
}

async function untilGone(pid: number, ms = budget(8000)): Promise<boolean> {
  for (let waited = 0; waited < ms && pidAlive(pid); waited += 50) await Bun.sleep(50)
  return !pidAlive(pid)
}

/** A server of the named build, started the way the App's CLI starts one. */
async function serverOf(
  program: string,
  build: string,
  home = repo.home,
  extra: Record<string, string> = {},
): Promise<Lock> {
  const env = {
    ...repo.env,
    HOME: home,
    QUALITYLAYER_HOME: join(home, ".qualitylayer"),
    QUALITYLAYER_BUILD_ID: build,
    ...extra,
  }
  const port = testPort()
  const proc = Bun.spawn([program, "serve", "--port", String(port)], {
    cwd: repo.repo,
    env,
    stdout: "ignore",
    stderr: "ignore",
  })
  repo.onCleanup(() => killTree(proc.pid))
  for (let i = 0; i < 200; i++) {
    await Bun.sleep(50)
    const lock = await readLock(home)
    if (lock !== null && lock.pid === proc.pid) return lock
  }
  throw new Error("the server wrote no lock")
}

describe("a server of another build", () => {
  test("is replaced by `app ensure` of the build asking, on its port and with its token", async () => {
    const a = await serverOf(BINARY, "build-a")
    expect(a.build).toBe("build-a")
    expect(a.exe).toBe(realpathSync(BINARY))

    const ensured = await repo.run(["app", "ensure"], {
      env: { QUALITYLAYER_BUILD_ID: "build-b" },
    })
    repo.onCleanup(() => {
      if (typeof ensured.json.pid === "number") killTree(ensured.json.pid)
    })

    expect(ensured.code).toBe(0)
    expect(ensured.json.pid).not.toBe(a.pid)
    expect(await untilGone(a.pid)).toBe(true)
    expect(ensured.json.port).toBe(a.port)
    expect(ensured.json.token).toBe(a.token)
    expect((await readLock())?.build).toBe("build-b")
    const answer = await fetch(`http://127.0.0.1:${a.port}/api/viewers`, {
      headers: { "x-qualitylayer-token": a.token },
    })
    expect(answer.status).toBe(200)
  })

  test("is kept when it is the asking build", async () => {
    const a = await serverOf(BINARY, "build-a")
    const ensured = await repo.run(["app", "ensure"], {
      env: { QUALITYLAYER_BUILD_ID: "build-a" },
    })
    expect(ensured.json.pid).toBe(a.pid)
    expect(pidAlive(a.pid)).toBe(true)
  })

  test("a server that ignores the request to stop is ended by force", async () => {
    // A server stand-in that has the command line of a server of this program (which the lock
    // records as the one it runs). On Unix it also never answers SIGTERM, so only force ends it.
    // Windows cannot ignore a stop request (it ends the process outright) nor spell a command line
    // by argv0, so there the stand-in is a program of that name, started with `serve`.
    const windows = process.platform === "win32"
    const stand = windows
      ? fakeExecutable(repo.root, "qualitylayer", "setInterval(()=>{},1000)")
      : join(repo.root, "qualitylayer")
    const stubborn = windows
      ? Bun.spawn([stand, "serve"], { stdout: "ignore", stderr: "ignore" })
      : Bun.spawn(
          [process.execPath, "-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],
          { stdout: "ignore", stderr: "ignore", argv0: `${stand} serve` },
        )
    repo.onCleanup(() => killTree(stubborn.pid))
    mkdirSync(join(repo.home, ".qualitylayer"), { recursive: true })
    const current = (await repo.run(["--version"])).stdout.trim()
    writeFileSync(
      join(repo.home, ".qualitylayer", "cockpit.lock"),
      JSON.stringify({
        pid: stubborn.pid,
        port: 43999,
        token: "t".repeat(32),
        started: 1,
        version: current,
        build: "build-a",
        exe: stand,
      }),
    )
    const ensured = await repo.run(["app", "ensure"], { env: { QUALITYLAYER_BUILD_ID: "build-b" } })
    repo.onCleanup(() => {
      if (typeof ensured.json.pid === "number") killTree(ensured.json.pid)
    })
    expect(ensured.code).toBe(0)
    expect(await untilGone(stubborn.pid, budget(2000))).toBe(true)
    // This test holds the stand-in's process handle, which keeps its program file locked until the
    // handle is closed: the fixture folder cannot be removed with the file still locked.
    await stubborn.exited
    expect(ensured.json.pid).not.toBe(stubborn.pid)
  })

  test("a lock whose pid now belongs to another program is cleared, and that program left alone", async () => {
    const innocent = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
      stdout: "ignore",
      stderr: "ignore",
    })
    repo.onCleanup(() => killTree(innocent.pid))
    mkdirSync(join(repo.home, ".qualitylayer"), { recursive: true })
    const current = (await repo.run(["--version"])).stdout.trim()
    writeFileSync(
      join(repo.home, ".qualitylayer", "cockpit.lock"),
      JSON.stringify({
        pid: innocent.pid,
        port: 43998,
        token: "t".repeat(32),
        started: 1,
        version: current,
        build: "build-a",
        exe: join(repo.root, "qualitylayer"),
      }),
    )
    const ensured = await repo.run(["app", "ensure"], { env: { QUALITYLAYER_BUILD_ID: "build-b" } })
    repo.onCleanup(() => {
      if (typeof ensured.json.pid === "number") killTree(ensured.json.pid)
    })
    expect(ensured.code).toBe(0)
    expect(ensured.json.pid).not.toBe(innocent.pid)
    expect(pidAlive(innocent.pid)).toBe(true)
  })
})

describe("a server nothing points at", () => {
  test("ends itself when its lock is removed (a deleted temp folder)", async () => {
    const a = await serverOf(BINARY, "build-a", repo.home, { QUALITYLAYER_ORPHAN_CHECK_MS: "100" })
    rmSync(join(repo.home, ".qualitylayer", "cockpit.lock"))
    expect(await untilGone(a.pid)).toBe(true)
  })

  test("ends itself when another live server took the lock over", async () => {
    const a = await serverOf(BINARY, "build-a", repo.home, { QUALITYLAYER_ORPHAN_CHECK_MS: "100" })
    const other = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
      stdout: "ignore",
      stderr: "ignore",
    })
    repo.onCleanup(() => killTree(other.pid))
    writeFileSync(
      join(repo.home, ".qualitylayer", "cockpit.lock"),
      JSON.stringify({ ...a, pid: other.pid }),
    )
    expect(await untilGone(a.pid)).toBe(true)
  })

  test("keeps serving while its lock names it", async () => {
    const a = await serverOf(BINARY, "build-a", repo.home, { QUALITYLAYER_ORPHAN_CHECK_MS: "100" })
    await Bun.sleep(1000)
    expect(pidAlive(a.pid)).toBe(true)
  })

  test("ends itself when its program is deleted", async () => {
    const folder = join(repo.root, "gone")
    mkdirSync(folder, { recursive: true })
    const program = join(folder, executableName)
    copyFileSync(BINARY, program)
    chmodSync(program, 0o755)
    // The build is the file's own (no named build), so the program is what is watched.
    const a = await serverOf(program, "", repo.home, { QUALITYLAYER_ORPHAN_CHECK_MS: "100" })
    expect(pidAlive(a.pid)).toBe(true)
    // Windows does not delete a program that runs, but moves it away: either way the path is gone,
    // which is what the server looks for (an uninstall there retires the file the same way).
    if (process.platform === "win32") renameSync(program, join(folder, "moved-away.exe"))
    else rmSync(program)
    expect(existsSync(program)).toBe(false)
    expect(await untilGone(a.pid)).toBe(true)
  })
})

describe("install --app", () => {
  /** A flat App folder: the built CLI and a launcher stand-in. */
  function appFolder(name: string): string {
    const folder = join(repo.root, name)
    mkdirSync(folder, { recursive: true })
    const cli = join(folder, `qualitylayer-cli${process.platform === "win32" ? ".exe" : ""}`)
    copyFileSync(BINARY, cli)
    chmodSync(cli, 0o755)
    fakeExecutable(folder, "qualitylayer-launcher", "process.exit(0)\n")
    return folder
  }

  test("stops the server of another build and the ones running from the replaced App", async () => {
    const folder = appFolder("App")
    const cli = join(folder, `qualitylayer-cli${process.platform === "win32" ? ".exe" : ""}`)
    // The one the lock names, of an older build; and one from the App's own program in another
    // home that holds a lock of its own (the day-old servers of the bug).
    const other = join(repo.root, "other-home")
    mkdirSync(other, { recursive: true })
    const named = await serverOf(BINARY, "build-a")
    const hidden = await serverOf(cli, "build-a", other)

    const installed = await repo.run(["install", "--app", folder], {
      env: { QUALITYLAYER_BUILD_ID: "build-b" },
    })

    expect(installed.code).toBe(0)
    expect(await untilGone(named.pid)).toBe(true)
    expect(await untilGone(hidden.pid)).toBe(true)
    // Nothing was left that needs the App's next start to clean it.
    expect(await readLock()).toBeNull()
    // Two server starts and the install itself: 16 to 24 s of a hosted Windows runner's 30.
  })

  test("leaves a server of the same build that runs from elsewhere", async () => {
    const folder = appFolder("App")
    const mine = await serverOf(BINARY, "build-b")
    const installed = await repo.run(["install", "--app", folder], {
      env: { QUALITYLAYER_BUILD_ID: "build-b" },
    })
    expect(installed.code).toBe(0)
    expect(pidAlive(mine.pid)).toBe(true)
  })
})
