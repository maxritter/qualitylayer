// A real temp git repository plus a temp HOME for tests that spawn the built
// binary. The child environment is built from scratch (only PATH and TMPDIR
// pass through), which strips inherited GIT_* and agent session-id variables
// (the v11 conftest.py pattern) and guarantees no test reads the real HOME.

import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { appendFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { fileBuildId } from "../../src/core/build-id.ts"
import { machineIdentity } from "../../src/core/licensing-client/identity.ts"
import { entitle } from "./entitled.ts"
import { AGENT_STUBS, fakeExecutable, OFFLINE_GH } from "./fakeExecutable.ts"

// A direct `bun test` builds its own copy in dist/e2e/, never dist/qualitylayer: that one may be
// running a release gate or another session's checks while this file runs.
const suppliedBinary = process.env.QUALITYLAYER_TEST_BINARY
if (suppliedBinary !== undefined && suppliedBinary.trim() === "")
  throw new Error("QUALITYLAYER_TEST_BINARY is empty; unset it or provide a private binary path")
export const BINARY =
  suppliedBinary ??
  join(
    import.meta.dir,
    "..",
    "..",
    "dist",
    "e2e",
    process.platform === "win32" ? "qualitylayer.exe" : "qualitylayer",
  )

let built = false

/** The binary is stale when it is missing or any source file is newer than it. */
async function isStale(): Promise<boolean> {
  const binary = Bun.file(BINARY)
  if (!(await binary.exists())) return true
  const builtAt = binary.lastModified
  const src = join(import.meta.dir, "..", "..", "src")
  for await (const file of new Bun.Glob("**/*").scan({ cwd: src, onlyFiles: true })) {
    if (Bun.file(join(src, file)).lastModified > builtAt) return true
  }
  return false
}

/** Build the binary once per test run when it is missing or stale-free runs are fine. */
export async function ensureBuilt(): Promise<void> {
  if (built) return
  // A coordinator supplies a leased snapshot. Other slices may edit source after it was built;
  // rebuilding here would silently change the program under test and steal the build lease.
  if (process.env.QUALITYLAYER_TEST_BINARY) {
    if (!(await Bun.file(BINARY).exists()))
      throw new Error(
        `QUALITYLAYER_TEST_BINARY does not exist: ${BINARY}; build the supplied snapshot first`,
      )
    built = true
    return
  }
  if (await isStale()) {
    // Built aside and renamed into place, so a second direct run never starts a half-written binary.
    // On Windows a compiled program takes `.exe` when its name lacks it, so the name ends with it.
    const partial = BINARY.endsWith(".exe")
      ? `${BINARY.slice(0, -4)}.${process.pid}.partial.exe`
      : `${BINARY}.${process.pid}.partial`
    const proc = Bun.spawn(["bun", "run", "build", "--out", partial], {
      cwd: join(import.meta.dir, "..", ".."),
      stdout: "inherit",
      stderr: "inherit",
    })
    if ((await proc.exited) !== 0) throw new Error("bun run build failed")
    renameSync(partial, BINARY)
  }
  built = true
}

export type RunResult = {
  code: number
  stdout: string
  stderr: string
  json: Record<string, unknown>
}

export type TmpRepo = {
  root: string
  repo: string
  home: string
  env: Record<string, string>
  /** `env` adds to the child's environment (an agent's session id); `input` is its stdin (a hook's JSON). */
  run(
    args: string[],
    options?: { cwd?: string; env?: Record<string, string>; input?: string },
  ): Promise<RunResult>
  git(args: string[], cwd?: string): Promise<string>
  /**
   * A bare repository in the fixture's folder as `origin`, with the current branch pushed to it: a
   * push that never leaves the machine. Returns its path.
   */
  withRemote(): Promise<string>
  /** Something to stop before the folders go, such as a Cockpit a test started. */
  onCleanup(action: () => void): void
  cleanup(): void
}

const SLOW_CALL_MS = 3000

async function exec(
  cmd: string[],
  cwd: string,
  env: Record<string, string>,
  input?: string,
): Promise<RunResult> {
  const started = performance.now()
  const proc = Bun.spawn(cmd, {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
    ...(input !== undefined ? { stdin: new Blob([input]) } : {}),
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  // A test that ran out of time says nothing about where the time went: a CLI call that took
  // seconds says so in the run's output (the Windows runners are where this happens).
  const took = performance.now() - started
  if (took > SLOW_CALL_MS)
    console.error(
      `slow call: ${Math.round(took)} ms for ${cmd
        .slice(1, 4)
        .map((part) => part.slice(0, 40))
        .join(" ")} (exit ${code})`,
    )
  let json: Record<string, unknown> = {}
  try {
    json = JSON.parse(stdout) as Record<string, unknown>
  } catch {
    // non-JSON output stays in stdout
  }
  return { code, stdout, stderr, json }
}

export type TmpRepoOptions = {
  /** `none` is a machine without a licence; by default its home is entitled by a test trial. */
  licence?: "none"
  /** Drive another binary than the development build, e.g. a release build. */
  binary?: string
  /** Start as a clone of this repository (a bare one, say) instead of a fresh one. */
  cloneOf?: string
}

export function windowsFixtureEnvironment(
  home: string,
  root: string,
  parent: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const value = (key: string) =>
    Object.entries(parent).find(([name]) => name.toUpperCase() === key)?.[1]
  const programData = value("PROGRAMDATA")
  if (!programData) throw new Error("Windows fixtures require the machine ProgramData variable")
  return {
    USERPROFILE: home,
    TEMP: root,
    TMP: root,
    ProgramData: programData,
    SystemRoot: value("SYSTEMROOT") ?? "C:\\Windows",
    WINDIR: value("WINDIR") ?? "C:\\Windows",
    PATHEXT: value("PATHEXT") ?? ".COM;.EXE;.BAT;.CMD",
    ComSpec: value("COMSPEC") ?? "C:\\Windows\\System32\\cmd.exe",
  }
}

/**
 * Remove only a fixture's recorded root, allowing Windows handles time to close. On every system a
 * program the fixture has just told to stop may still write into the root while it is removed (a
 * host saving its last record): the removal then leaves part of it (a Linux runner kept `home` and
 * what came after it), so a root that is still there is removed again until it is gone.
 */
export function removeOwnedFixtureDirectory(root: string, windows = process.platform === "win32") {
  const deadline = Date.now() + 5000
  const pause = new Int32Array(new SharedArrayBuffer(4))
  for (;;) {
    let refused: unknown
    try {
      rmSync(root, { recursive: true, force: true })
      if (!existsSync(root)) return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? ""
      if (code !== "ENOTEMPTY" && (!windows || !["EBUSY", "EPERM"].includes(code))) throw error
      refused = error
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      if (refused) throw refused
      throw new Error(`The fixture root ${root} is written to while it is removed`)
    }
    Atomics.wait(pause, 0, 0, Math.min(50, remaining))
  }
}

// `git init`, the config, three files, `git add` and `git commit` leave the same folder every time,
// and the three git processes cost 40 to 100 ms of a repository that most tests build many times.
// The first fresh repository of a process records the folder (a few dozen small files); later ones
// get the files written back in a few ms, as a copy of that repository would be. A recording older
// than MAX_AGE_MS is made again, so the first commit's date stays close to the repository's own.
// A repository made another way (a clone) and Windows, where git objects are read-only files, still
// run git.
type SnapshotEntry = { path: string; mode: number; data: Buffer | null }
let snapshot: { at: number; entries: SnapshotEntry[] } | undefined
const MAX_AGE_MS = 15_000

/** The files and folders under `repo`, parents first; undefined when something else is there. */
function readSnapshot(repo: string): SnapshotEntry[] | undefined {
  const entries: SnapshotEntry[] = []
  const walk = (folder: string): boolean => {
    for (const name of readdirSync(join(repo, folder)).sort()) {
      const path = join(folder, name)
      const stat = lstatSync(join(repo, path))
      if (stat.isDirectory()) {
        entries.push({ path, mode: stat.mode & 0o777, data: null })
        if (!walk(path)) return false
      } else if (stat.isFile()) {
        entries.push({ path, mode: stat.mode & 0o777, data: readFileSync(join(repo, path)) })
      } else return false
    }
    return true
  }
  return walk("") ? entries : undefined
}

function writeSnapshot(repo: string, entries: SnapshotEntry[]): void {
  for (const { path, mode, data } of entries) {
    if (data === null) mkdirSync(join(repo, path), { mode })
    else writeFileSync(join(repo, path), data, { mode })
  }
}

/**
 * The build identity a server works out for itself by hashing every byte of its program (about
 * 130 ms of its ~180 ms start). A binary does not change while tests use it, so the first process
 * to need the answer hashes it. Only the test runner's own binary keeps a cache on disk. A binary
 * supplied through the environment may belong to a signed bundle. Each repository passes the
 * fingerprint through `QUALITYLAYER_BUILD_ID`, which only builds that allow overrides read.
 * If the binary cannot be hashed, it works out its own identity when it starts.
 */
const buildIds = new Map<string, Promise<string | undefined>>()
function buildIdOf(binary: string): Promise<string | undefined> {
  let found = buildIds.get(binary)
  if (found === undefined) {
    found = (async () => {
      try {
        if (suppliedBinary !== undefined) return await fileBuildId(binary)
        const stat = statSync(binary)
        const key = `${stat.size}:${stat.mtimeMs}`
        const kept = `${binary}.build-id`
        try {
          const [at, id] = readFileSync(kept, "utf8").trim().split(" ")
          if (at === key && /^[0-9a-f]{16}$/.test(id ?? "")) return id
        } catch {
          // Not kept yet: hash it.
        }
        const id = await fileBuildId(binary)
        try {
          writeFileSync(`${kept}.${process.pid}`, `${key} ${id}\n`)
          renameSync(`${kept}.${process.pid}`, kept)
        } catch {
          // A folder that cannot be written to: the next process hashes again.
        }
        return id
      } catch {
        return undefined
      }
    })()
    buildIds.set(binary, found)
  }
  return found
}

export async function tmpRepo(options: TmpRepoOptions = {}): Promise<TmpRepo> {
  const began = performance.now()
  // The canonical path (macOS's /var is /private/var): a repository's id is a hash of the path git
  // gives, so a test that reads the task from source and one that asks the built App agree on it.
  // `.native` also gives a Windows short name its long form (`RUNNER~1` is `runneradmin`), which is
  // how the CLI and git spell every path under it.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "qualitylayer-test-")))
  // The next test run removes the folder once this process is gone (scripts/test-lifecycle.ts).
  writeFileSync(join(root, "owner.pid"), `${process.pid}\n`)
  const repo = join(root, "repo")
  const home = join(root, "home")
  await mkdir(repo, { recursive: true })
  await mkdir(home, { recursive: true })

  // A Claude Code too old for the mod, ahead of whatever this machine has: an install places the
  // mod only where a test puts a newer `claude` before it on PATH.
  const stubs = join(root, "stubs")
  await mkdir(stubs, { recursive: true })
  for (const [name, source] of AGENT_STUBS) fakeExecutable(stubs, name, source)
  // Keep the offline gh fallback apart from agent stubs: suites retain the agents while
  // supplying their own PATH to model gh being absent or a scripted gh being installed.
  const offline = join(root, "offline")
  await mkdir(offline, { recursive: true })
  fakeExecutable(offline, "gh", OFFLINE_GH)
  const stubbed = performance.now() - began

  // Deliberately minimal: no GIT_*, no CLAUDE_CODE_SESSION_ID, no CODEX_THREAD_ID,
  // and HOME points at the temp dir, never the real one.
  const env: Record<string, string> = {
    PATH: `${stubs}${delimiter}${offline}${delimiter}${process.env.PATH ?? "/usr/bin:/bin"}`,
    HOME: home,
    QUALITYLAYER_HOME: join(home, ".qualitylayer"),
    TMPDIR: root,
    ...(process.platform === "win32" ? windowsFixtureEnvironment(home, root) : {}),
    // A computer with a screen, on Linux too: without one, a new task asks in the terminal only.
    DISPLAY: ":0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    // A gate must never leave a detached Cockpit behind a test; the Cockpit suites start one explicitly.
    QUALITYLAYER_NO_COCKPIT: "1",
    // Nor may a test open a browser or show a desktop notification on the developer's machine.
    QUALITYLAYER_NO_BROWSER: "1",
    // A test run started from inside an agent session must never start that session's real agent
    // for a review: the stand-ins on PATH are the only agents a test knows.
    QUALITYLAYER_SESSION_BINARY: "off",
    // Polar, the licence service, the releases and the tool downloads are a closed local port: no test
    // reaches the network.
    POLAR_API_BASE: "http://127.0.0.1:9",
    QUALITYLAYER_API_BASE: "http://127.0.0.1:9",
    QUALITYLAYER_RELEASE_BASE: "http://127.0.0.1:9",
    QUALITYLAYER_RELEASE_API: "http://127.0.0.1:9",
    QUALITYLAYER_QLTY_RELEASE_BASE: "http://127.0.0.1:9",
    QUALITYLAYER_SCANNER_RELEASE_BASE: "http://127.0.0.1:9",
  }
  // The program under test is the one `BINARY` names; another binary works out its own identity.
  if (options.binary === undefined) {
    await ensureBuilt()
    const build = await buildIdOf(BINARY)
    if (build !== undefined) env.QUALITYLAYER_BUILD_ID = build
  }
  if (options.licence !== "none") entitle(home)
  // The licence fingerprint's macOS id, asked of `ioreg` once per test process instead of on every
  // call (15 ms each); only the builds that take overrides read it, and the value is the machine's own.
  if (process.platform === "darwin") {
    const uuid = await machineIdentity.macHardwareUuid()
    if (uuid !== null) env.QUALITYLAYER_HARDWARE_UUID = uuid
  }

  const git = async (args: string[], cwd: string = repo) => {
    const result = await exec(["git", ...args], cwd, env)
    if (result.code !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`)
    }
    return result.stdout.trim()
  }

  const recorded =
    options.cloneOf === undefined && snapshot !== undefined && Date.now() - snapshot.at < MAX_AGE_MS
      ? snapshot
      : undefined
  if (recorded !== undefined) {
    writeSnapshot(repo, recorded.entries)
  } else {
    if (options.cloneOf !== undefined) {
      await git(["clone", "--quiet", options.cloneOf, repo], root)
    } else {
      await git(["init", "--quiet", "--initial-branch=main"])
    }
    // Fixture objects must not be repacked by a detached writer during rapid commits or cleanup.
    await appendFile(
      join(repo, ".git", "config"),
      "\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n[user]\n\temail = test@example.invalid\n\tname = QualityLayer Test\n",
    )
    if (options.cloneOf === undefined) {
      await Bun.write(join(repo, "README.md"), "# fixture repository\n")
      // The files the fixture Plans cite; references-resolve checks they exist.
      await Bun.write(join(repo, "src", "main.ts"), "console.log(process.argv[2])\n")
      await Bun.write(join(repo, "scripts", "build.ts"), "// bun build --compile src/main.ts\n")
      await git(["add", "README.md", "src", "scripts"])
      await git(["commit", "--quiet", "-m", "init"])
      if (process.platform !== "win32") {
        const entries = readSnapshot(repo)
        if (entries !== undefined) snapshot = { at: Date.now(), entries }
      }
    }
  }

  const prepared = performance.now() - began
  if (prepared > SLOW_CALL_MS)
    console.error(
      `slow fixture: ${Math.round(prepared)} ms to prepare a repository (the agent stand-ins were ready after ${Math.round(stubbed)} ms)`,
    )
  const cleanups: (() => void)[] = []
  return {
    root,
    repo,
    home,
    env,
    run: (args, runOptions) =>
      exec(
        [options.binary ?? BINARY, "--json", ...args],
        runOptions?.cwd ?? repo,
        { ...env, ...runOptions?.env },
        runOptions?.input,
      ),
    git,
    withRemote: async () => {
      const bare = join(root, "remote.git")
      await git(["init", "--quiet", "--bare", "--initial-branch=main", bare], root)
      await git(["remote", "add", "origin", bare])
      await git(["push", "--quiet", "origin", "HEAD"])
      return bare
    },
    onCleanup: (action) => {
      cleanups.push(action)
    },
    cleanup: () => {
      for (const action of cleanups.splice(0)) action()
      removeOwnedFixtureDirectory(root)
    },
  }
}
