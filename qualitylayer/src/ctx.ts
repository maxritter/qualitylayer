// The seam every layer builds on: core functions receive their world through
// a Ctx, and every outcome is data (Result<T>). Nothing under core/ touches
// process, the network or the real clock directly.

import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import type { ParentProcess } from "./core/agents/detect-process.ts"
import type { Admission, LicenceReason } from "./core/licensing-client/contract.ts"
import type { Env } from "./core/platform/environment.ts"
import { homeVariable } from "./core/platform.ts"
import type { RecordOwner } from "./core/records/contract.ts"
import type { FoundKey, ShareReason } from "./core/share/types.ts"
import { createRealFs } from "./ctx-real-fs.ts"
import { createRealGit, createRealRuntime } from "./ctx-real-git.ts"
import { createMakekitFinder } from "./ctx-real-makekit.ts"
import type { LockOptions } from "./file-lock.ts"
import type { FileIdentity } from "./regular-file.ts"

export type RecordIO = {
  /** Read-only source validation and runtime presence; standalone artifact owners only. */
  inspect?(): Promise<"present" | "missing">
  /** Captured through the same held native owner; fixtures supply synthetic identities only. */
  snapshot?(
    file: string,
    maxBytes: number,
  ): Promise<{ bytes: Uint8Array; identity: string; version: string } | null>
  validate(): Promise<void>
  read(file: string, maxBytes: number): Promise<Uint8Array>
  write(file: string, bytes: Uint8Array, replace: boolean): Promise<void>
  lock<T>(name: string, action: () => Promise<T>): Promise<T>
}
export type RecordIOPort = {
  readonly home: string
  owner(owner: RecordOwner): Promise<RecordIO>
  project(projectId: string): Promise<Uint8Array>
}

export type Fs = {
  /** Trusted context binding; a request or environment flag cannot select a record implementation. */
  recordIO?: RecordIOPort
  /** Read-only ownership/permission/ACL and symlink checks of every existing directory ancestor. */
  assertSafeDirectory?(path: string): Promise<void>
  readFile(path: string): Promise<string>
  /** UTF-8 transcript bytes starting at an already indexed offset. */
  readRange?(path: string, offset: number, length?: number): Promise<string>
  /** A byte range of a file, undecoded: offsets stay exact where a torn character would shift a text read. */
  readByteRange?(path: string, offset: number, length: number): Promise<Buffer>
  /** Raw bytes, for evidence images; optional so test file systems can leave it out. */
  readBytes?(path: string): Promise<Uint8Array>
  /** Bounded nonblocking read of one regular file, refusing a linked final component. */
  readRegularFile?(path: string, maxBytes: number, expected?: FileIdentity): Promise<Uint8Array>
  writeFile(
    path: string,
    content: string,
    options?: { mode?: number; exclusive?: boolean },
  ): Promise<void>
  atomicWrite(
    path: string,
    content: string,
    options?: { mode?: number; followSymlink?: boolean },
  ): Promise<void>
  withLock<T>(path: string, action: () => Promise<T>, options?: LockOptions): Promise<T>
  append(path: string, content: string): Promise<void>
  mkdir(path: string, options?: { mode?: number }): Promise<void>
  /** A filesystem view that refuses symlinks in task publication inputs. */
  forPublication?(anchor: string, folder: string): Fs
  exists(path: string): Promise<boolean>
  readdir(path: string): Promise<string[]>
  /** Entry types without following links, for readers that need files rather than folders. */
  entries(path: string): Promise<{ name: string; kind: "file" | "directory" | "other" }[]>
  /** Remove a file or a folder with everything in it; missing paths are fine. */
  remove(path: string): Promise<void>
  /** When a file last changed and how big it is; null when it is missing. Optional, like readBytes. */
  stat?(path: string): Promise<{ mtimeMs: number; size: number; mode?: number } | null>
  /** The entry itself, without following a link; null only when the path is missing. */
  lstat?(
    path: string,
  ): Promise<{ kind: "file" | "directory" | "symlink" | "other"; mode: number } | null>
  /** Literal link text, without resolving it. */
  readlink?(path: string): Promise<string>
  /** Set a file's change time, as `touch` does: an artifact shown again counts as updated. */
  touch?(path: string, atMs: number): Promise<void>
}

export type GitResult = { code: number; stdout: string; stderr: string }

export type GitOptions = { childRepository?: true; fresh?: true } & (
  | { maxOutputBytes?: number; onStdout?: never; timeoutMs?: never }
  /** Stream decoded text to the caller. The returned stdout is empty, with no cache entry. */
  | { onStdout: (text: string) => void; maxOutputBytes?: never; timeoutMs?: never }
  /** A read the caller can do without: past this time git is stopped and the code is 124. */
  | { timeoutMs: number; maxOutputBytes?: never; onStdout?: never }
)

export type Git = {
  /** Run git in a checkout; never throws, the exit code is data. */
  run(cwd: string, args: string[], options?: GitOptions): Promise<GitResult>
  /** Absolute path of the repository's common git dir, or null outside a repository. */
  commonDir(cwd: string): Promise<string | null>
  /** Absolute path of the working tree's top level, or null outside a repository. */
  topLevel(cwd: string): Promise<string | null>
}

export type Clock = {
  now(): number
  sleep(ms: number): Promise<void>
}

export type Http = {
  fetch(url: string, init?: RequestInit): Promise<Response>
}

export type { Env } from "./core/platform/environment.ts"

export type Ctx = {
  fs: Fs
  git: Git
  clock: Clock
  http: Http
  /** Find the installed MakeKit app without opening it or reading project data. */
  makekitApp?: () => Promise<string | null>
  env: Env
  /** Current executable runtime, resolved in the same checkout and environment as checks. */
  runtime?: {
    bunVersion(cwd: string): Promise<string | null>
    codexHooks?(codexHome: string, cwd: string): Promise<unknown>
  }
  /** The task explicitly named in this CLI invocation's argv, before global flags are consumed. */
  invocationTask?: string
  /** The named task is only asked about, answered or waited on: the session is not bound to it. */
  visitsTask?: boolean
  /** Set by the validated managed-run wrapper; selecting its task alone does not imply a build. */
  managedRunPurpose?: "new-task" | "task" | "terminal"
  /** Server-recorded task role, projected only after managed native identity validation. */
  managedRunPhase?: "planning"
  /** Explicit build entry for the validated native session's already bound task, for this call only. */
  managedBuildEntry?: boolean
  /** Generated inputs for this run, set only after its native lead and session are validated. */
  managedBriefsDir?: string
  /**
   * The server's kept answer to "may work run here?". Without it the licence part is asked
   * (licensing-client/admission.ts); nothing reads a missing answer as a yes.
   */
  admission?: Admission
  /** The processes above this command, nearest first. Only a test sets it; else the system is asked. */
  processesAbove?: () => readonly ParentProcess[] | null
  /** Resolved ~/.qualitylayer root. */
  home: string
}

export type ValidationError = {
  line: number
  rule: string
  message: string
  fix_hint: string
  severity: "error" | "warning"
}

/** Allocation failures can surface at the Git boundary, in a judge, or at command dispatch. */
export function memoryFailure(cause: unknown): HarnessError | null {
  const message = cause instanceof Error ? cause.message : String(cause)
  if (
    !(cause instanceof Error && "code" in cause && cause.code === "ENOMEM") &&
    !/^(?:(?:fatal|error|rangeerror): )?(?:out of memory|cannot allocate memory|ENOMEM)\b/i.test(
      message.trim(),
    )
  )
    return null
  return {
    code: "out_of_memory",
    message:
      "QualityLayer ran out of memory. Free memory and retry the same command in this checkout. Keep the recorded review base.",
  }
}

export type HarnessError =
  | { code: "out_of_memory"; message: string }
  | { code: "illegal_transition"; message: string; from: string; event: string }
  | { code: "state_mismatch"; message: string; stored: string; found: string; fix: string }
  | { code: "validation_failed"; message: string; errors: ValidationError[] }
  | {
      code: "licence_required"
      message: string
      url: string
      reason?: LicenceReason
      /** With `updates_ended`: when they ended (epoch ms), and the newest version still covered. */
      until?: number
      coveredVersion?: string
    }
  /** The licence check itself failed on this machine (a file it cannot read): the message says how to mend it. */
  | { code: "licence_unchecked"; message: string }
  | { code: "workflow_unavailable"; message: string }
  | { code: "no_task"; message: string }
  /** The project has no Product workspace: normal for most projects. */
  | { code: "no_product"; message: string }
  | { code: "task_unreadable"; message: string }
  /** The task was made before the two-file layout: it opens read-only and cannot advance. */
  | { code: "earlier_layout"; message: string }
  | { code: "not_a_repo"; message: string }
  | { code: "wrong_checkout"; message: string }
  /** Git gave no answer in time: nothing is known about the folder or its task. */
  | { code: "git_silent"; message: string }
  | { code: "no_gate"; message: string }
  /** A resource another party already holds. */
  | { code: "held"; message: string }
  /** Another session holds the machine for heavy work (`qualitylayer heavy`); `check all` does not start. */
  | { code: "machine_held"; message: string }
  | { code: "review_pending"; message: string }
  | { code: "bad_args"; message: string }
  /** A shared page could not be made, read or opened; `reason` is for the form that asked. */
  | {
      code: "share_refused"
      reason: ShareReason
      message: string
      retryAfter?: number
      found?: FoundKey[]
      confirm?: string
    }
  | { code: "commit_rejected"; message: string }
  | { code: "batch_step_closed" | "batch_too_large" | "batch_count"; message: string }
  | { code: "open_failed"; message: string }
  | { code: "rate_limited"; message: string }
  | { code: "not_owner"; message: string }
  | { code: "group_required"; message: string }
  | { code: "groups_changed"; message: string }
  /** A member turned email on while the team's email is off. */
  | { code: "team_email_off"; message: string }
  | { code: "not_implemented"; message: string }

export type Result<T> =
  | { ok: true; data: T; terminalText?: string }
  | { ok: false; error: HarnessError }

export function ok<T>(data: T): Result<T> {
  return { ok: true, data }
}

export function err(error: HarnessError): Result<never> {
  return { ok: false, error }
}

/**
 * The variables that point git at one repository, index or work tree (a hook's or a script's routing).
 * User config, credentials and the editor stay; only these decide which repository git touches.
 */
export const REPOSITORY_GIT_ENV = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_PREFIX",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_SHALLOW_FILE",
  "GIT_GRAFT_FILE",
  "GIT_INTERNAL_SUPER_PREFIX",
] as const

/**
 * Drop the repository routing a process was started with (in place). The local server serves every
 * project and starts their agents: started from a git hook or a script that set GIT_DIR, it would
 * otherwise read and write that one repository for all of them. Returns the names it removed.
 */
export function withoutRepositoryGit(env: NodeJS.ProcessEnv): string[] {
  const removed = REPOSITORY_GIT_ENV.filter((key) => env[key] !== undefined)
  for (const key of removed) delete env[key]
  return removed
}

export type RealCtxOptions = { env?: Record<string, string | undefined>; cwd?: string }

export function realCtx(options: RealCtxOptions = {}): Ctx {
  for (const key of Reflect.ownKeys(options))
    if (key !== "env" && key !== "cwd")
      throw new TypeError(
        `Unsupported realCtx option: ${String(key)}. Use env.QUALITYLAYER_HOME to select the state home.`,
      )
  const vars = options.env ?? process.env
  const env: Env = {
    get: (name) => vars[name],
    cwd: () => options.cwd ?? process.cwd(),
  }
  // QUALITYLAYER_HOME moves all runtime state (tasks, licence, config,
  // the Cockpit lock) elsewhere, e.g. for a release-gate run next to a real agent. Written with `..` or
  // a trailing slash it still names one folder: every path below is compared with this one.
  const override = env.get("QUALITYLAYER_HOME")
  const userHome = homeVariable(env) ?? homedir()
  const home =
    override !== undefined && isAbsolute(override)
      ? resolve(override)
      : join(userHome, ".qualitylayer")
  const ctx: Ctx = {
    fs: createRealFs(home),
    makekitApp: createMakekitFinder(userHome),
    runtime: createRealRuntime(vars, () => ctx),
    git: createRealGit(vars, options.env !== undefined),
    clock: {
      now: () => Date.now(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    },
    http: {
      fetch: (url, init) => fetch(url, init),
    },
    env,
    home,
  }
  return ctx
}
