// In-memory Ctx for core tests: a Map-backed fs, a fake clock whose sleep()
// advances time and fires scheduled actions, and a stubbed git. No core test
// touches the real filesystem, clock or HOME.

import { dirname, join, normalize, sep } from "node:path"
import type { Clock, Ctx, Env, Fs, Git, GitResult } from "../../src/ctx.ts"
import { underItsAgent } from "./processesAbove.ts"
import { fixtureRecordIO } from "./record-io.ts"

export type FakeClock = Clock & {
  /** Schedule an action to run when the fake time reaches `at`. */
  at(atMs: number, action: () => void | Promise<void>): void
  set(nowMs: number): void
}

export function fakeClock(start = 1_758_000_000_000): FakeClock {
  let now = start
  const scheduled: { at: number; action: () => void | Promise<void> }[] = []
  const fire = async (until: number) => {
    scheduled.sort((a, b) => a.at - b.at)
    while (scheduled.length > 0 && (scheduled[0]?.at ?? Infinity) <= until) {
      const next = scheduled.shift()
      if (next === undefined) break
      now = Math.max(now, next.at)
      await next.action()
    }
    now = Math.max(now, until)
  }
  return {
    now: () => now,
    sleep: async (ms) => {
      await fire(now + ms)
    },
    at: (atMs, action) => {
      scheduled.push({ at: atMs, action })
    },
    set: (nowMs) => {
      now = nowMs
    },
  }
}

export type MemFs = Fs & {
  files: Map<string, string>
  dirs: Set<string>
  /** When each file last changed: set on every write, or by touch. */
  mtimes: Map<string, number>
}

/** The machine these contexts stand for has an ID, as a Linux computer does; `files` does not list it. */
const MACHINE_ID = new Map([["/etc/machine-id", "0123456789abcdef0123456789abcdef\n"]])

export function memFs(): MemFs {
  const files = new Map<string, string>()
  const mtimes = new Map<string, number>()
  const locks = new Map<string, Promise<void>>()
  const dirs = new Set<string>(["/"])
  const norm = (path: string) => normalize(path)
  // The real lock is a folder at the path it is given: writing a file onto a locked path fails there.
  const refuseLocked = (path: string) => {
    if (locks.has(norm(path))) throw new Error(`EISDIR: a lock folder stands at ${path}`)
  }
  const ensureParents = (path: string) => {
    let dir = norm(path)
    while (dir !== "/" && dir !== ".") {
      dirs.add(dir)
      const parent = dirname(dir)
      // Windows roots use a backslash or drive prefix and are their own parent.
      if (parent === dir) break
      dir = parent
    }
  }
  const fs: MemFs = {
    files,
    dirs,
    mtimes,
    atomicWrite: async (path, content) => {
      refuseLocked(path)
      ensureParents(dirname(norm(path)))
      files.set(norm(path), content)
      mtimes.set(norm(path), Date.now())
    },
    // Same-process queue: nothing waits on a live holder, so the wait options go unused.
    withLock: async <T>(path: string, action: () => Promise<T>, _options?: unknown): Promise<T> => {
      const key = norm(path)
      const before = locks.get(key) ?? Promise.resolve()
      let release = () => {}
      const pending = new Promise<void>((resolve) => {
        release = resolve
      })
      locks.set(key, pending)
      await before
      try {
        return await action()
      } finally {
        release()
        if (locks.get(key) === pending) locks.delete(key)
      }
    },
    readFile: async (path) => {
      const content = files.get(norm(path)) ?? MACHINE_ID.get(path)
      if (content === undefined) throw new Error(`ENOENT: ${path}`)
      return content
    },
    readRegularFile: async (path, maxBytes) => {
      const content = files.get(norm(path))
      if (content === undefined) throw new Error(`ENOENT: ${path}`)
      const bytes = Buffer.from(content)
      if (bytes.length > maxBytes) throw new Error("Oversized regular file")
      return bytes
    },
    writeFile: async (path, content, options) => {
      if (options?.exclusive && files.has(norm(path))) throw new Error(`EEXIST: ${path}`)
      refuseLocked(path)
      ensureParents(dirname(norm(path)))
      files.set(norm(path), content)
      mtimes.set(norm(path), Date.now())
    },
    append: async (path, content) => {
      ensureParents(dirname(norm(path)))
      files.set(norm(path), (files.get(norm(path)) ?? "") + content)
      mtimes.set(norm(path), Date.now())
    },
    stat: async (path) => {
      const content = files.get(norm(path))
      if (content === undefined) return null
      return { mtimeMs: mtimes.get(norm(path)) ?? 0, size: Buffer.byteLength(content, "utf8") }
    },
    lstat: async (path) =>
      files.has(norm(path))
        ? { kind: "file", mode: 0o644 }
        : dirs.has(norm(path))
          ? { kind: "directory", mode: 0o755 }
          : null,
    touch: async (path, atMs) => {
      if (!files.has(norm(path))) throw new Error(`ENOENT: ${path}`)
      mtimes.set(norm(path), atMs)
    },
    mkdir: async (path) => {
      ensureParents(norm(path))
    },
    exists: async (path) => {
      const p = norm(path)
      return files.has(p) || dirs.has(p) || MACHINE_ID.has(path)
    },
    remove: async (path) => {
      const p = norm(path)
      for (const key of [...files.keys()]) {
        if (key === p || key.startsWith(`${p}${sep}`)) files.delete(key)
      }
      for (const dir of [...dirs]) {
        if (dir === p || dir.startsWith(`${p}${sep}`)) dirs.delete(dir)
      }
    },
    readdir: async (path) => {
      const p = norm(path)
      if (!dirs.has(p)) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" })
      const children = new Set<string>()
      const prefix = p.endsWith(sep) ? p : `${p}${sep}`
      for (const key of [...files.keys(), ...dirs]) {
        if (key !== p && key.startsWith(prefix)) {
          const rest = key.slice(prefix.length)
          const first = rest.split(sep)[0]
          if (first !== undefined && first !== "") children.add(first)
        }
      }
      return [...children].sort()
    },
    entries: async (path) =>
      (await fs.readdir(path)).map((name) => ({
        name,
        kind: dirs.has(norm(join(path, name))) ? "directory" : "file",
      })),
  }
  fs.forPublication = () => fs
  return fs
}

export type MemCtxOptions = {
  repoRoot?: string
  commonDir?: string
  cwd?: string
  env?: Record<string, string>
  clockStart?: number
  /** Stubbed git: return a result for the given args, or undefined for a silent success. */
  gitRun?: (args: string[]) => GitResult | undefined
  /** Controlled current runtime, mutable by a runtime-change regression. */
  bunVersion?: () => string | null
  /** The fake network. Without it any request throws, as in a core suite it should. */
  http?: (url: string, init?: RequestInit) => Promise<Response> | Response
}

export type MemCtx = {
  ctx: Ctx
  gitCalls: string[][]
  fs: MemFs
  clock: FakeClock
  repoRoot: string
  commonDir: string
}

export function memCtx(options: MemCtxOptions = {}): MemCtx {
  const repoRoot = options.repoRoot ?? "/repo"
  const commonDir = options.commonDir ?? `${repoRoot}/.git`
  const cwd = options.cwd ?? repoRoot
  const fs = memFs()
  const clock = fakeClock(options.clockStart)
  fs.dirs.add(normalize(repoRoot))
  const gitCalls: string[][] = []
  const envMap: Record<string, string> = {
    // Searches for an agent's command look under no system folder of the machine running the test, and
    // ask no login shell of it.
    QUALITYLAYER_SYSTEM_ROOT: "/nonexistent",
    SHELL: "/usr/bin/false",
    ...(options.env ?? {}),
  }
  const git: Git = {
    run: async (_cwd, asked) => {
      // A working-tree diff is asked of git as `diff-index` (core/git/changes.ts, worktreeDiff),
      // which writes what `git diff` writes: a test's stub answers it as the `diff` it stands for.
      // (`diff-index --cached` is another question, of the index alone, and stays as asked.)
      const args =
        asked[0] === "diff-index" && !asked.includes("--cached")
          ? [
              "diff",
              ...asked
                .slice(1)
                .filter((arg) => !["-M", "--no-renames", "-p", "--textconv"].includes(arg)),
            ]
          : asked
      gitCalls.push(args)
      const supplied = options.gitRun?.(args)
      if (supplied !== undefined) return supplied
      if (
        args[0] === "rev-list" &&
        args.includes("--first-parent") &&
        args.includes("--max-count=1")
      ) {
        const end = args.indexOf("--")
        const ref = args
          .slice(1, end === -1 ? undefined : end)
          .filter((arg) => !arg.startsWith("-"))
          .at(-1)
        return { code: 0, stdout: `${ref ?? "HEAD"}\n`, stderr: "" }
      }
      return { code: 0, stdout: "", stderr: "" }
    },
    commonDir: async () => commonDir,
    topLevel: async () => repoRoot,
  }
  const env: Env = {
    get: (name) => envMap[name],
    cwd: () => cwd,
  }
  const ctx: Ctx = {
    fs,
    git,
    clock,
    http: {
      fetch: async (url, init) => {
        if (options.http === undefined) throw new Error("no network in core tests")
        return options.http(url, init)
      },
    },
    env,
    runtime: { bunVersion: async () => (options.bunVersion ? options.bunVersion() : Bun.version) },
    // Not under /home: macOS mounts /home through autofs, where a real realpath costs ~10 ms.
    home: "/fake-home/test/.qualitylayer",
  }
  fs.recordIO = fixtureRecordIO(ctx, fs)
  return { ctx: underItsAgent(ctx), fs, clock, repoRoot, commonDir, gitCalls }
}
