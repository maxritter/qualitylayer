// Where one run's own session record lives: the agent writes it, this only finds it. Claude Code, Codex, Cursor,
// Grok, Copilot and Antigravity keep a JSONL per session, Pi one per session in a folder named for the checkout, OpenCode
// one database.

import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isRolloutOf } from "../agents/codex-rollout.ts"
import type { NativeAgent } from "../agents/ids.ts"
import {
  antigravityBrainDirectory,
  copilotSessionsDirectory,
  cursorProjectSlug,
  cursorProjectsDirectory,
  grokSessionsDirectory,
  ompSessionDirectory,
  ompSessionRoots,
  opencodeDatabase,
  piSessionDirectory,
} from "../agents/storage.ts"
import { byCode } from "../code-order.ts"
import { LIVE_DIR, ownTranscript, type ProcessRow } from "../live/record.ts"
import { homeVariable } from "../platform.ts"
import type { RunRecord } from "../run/contracts.ts"
import { keyOf } from "../task/binding.ts"

export type RecordLocation =
  | { kind: "jsonl"; path: string }
  | { kind: "sqlite"; path: string; session: string }

/** A session id as an agent writes it into a file name; anything else is never joined into a path. */
const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/

/** Days after the run started that Codex may have opened the rollout's date folder, one before for a clock edge. */
const CODEX_DAYS_BEFORE = 1
const CODEX_DAYS_AFTER = 7

function names(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** The transcript the agent's hook recorded for this session, when it is still there. */
function recorded(ctx: Ctx, run: RunRecord, session: string): string | null {
  if (!run.taskRuntimeDir) return null
  try {
    const row = JSON.parse(
      readFileSync(join(run.taskRuntimeDir, LIVE_DIR, keyOf(session), "process.json"), "utf8"),
    ) as ProcessRow
    const path = ownTranscript(ctx, row.transcript)
    if (path === null || !path.includes(session)) return null
    return existsSync(path) ? path : null
  } catch {
    return null
  }
}

/** Claude Code's folder name for a checkout: every character that is not a letter or digit becomes a dash. */
export const claudeProjectSlug = (cwd: string) => cwd.replace(/[^a-zA-Z0-9]/g, "-")

/** The checkouts a run may have worked in, as written and with links resolved: agents name folders after them. */
function checkoutFolders(run: RunRecord): string[] {
  const folders = new Set<string>()
  for (const dir of [run.cwd, run.worktreePath]) {
    if (!dir) continue
    folders.add(dir)
    try {
      folders.add(realpathSync(dir))
    } catch {
      // A folder that is gone still names its slug.
    }
  }
  return [...folders]
}

const firstExisting = (files: string[]): string | null =>
  files.find((file) => existsSync(file)) ?? null

function claudeTranscript(ctx: Ctx, run: RunRecord, session: string): string | null {
  const home = homeVariable(ctx.env)
  const base = ctx.env.get("CLAUDE_CONFIG_DIR") || (home ? join(home, ".claude") : undefined)
  if (base === undefined) return null
  const projects = join(base, "projects")
  for (const dir of checkoutFolders(run)) {
    const file = join(projects, claudeProjectSlug(dir), `${session}.jsonl`)
    if (existsSync(file)) return file
  }
  // A long path gets a shortened folder name; the session id is still unique across folders.
  for (const dir of names(projects)) {
    const file = join(projects, dir, `${session}.jsonl`)
    if (existsSync(file)) return file
  }
  return null
}

const pad = (n: number) => String(n).padStart(2, "0")

function codexTranscript(ctx: Ctx, run: RunRecord, session: string): string | null {
  const home = homeVariable(ctx.env)
  const base = ctx.env.get("CODEX_HOME") || (home ? join(home, ".codex") : undefined)
  if (base === undefined) return null
  const sessions = join(base, "sessions")
  const started = Date.parse(run.startedAt)
  if (Number.isNaN(started)) return null
  // Codex names the folders by the day it opened the rollout, in local time; UTC covers the other reading.
  const days = new Set<string>()
  for (let offset = -CODEX_DAYS_BEFORE; offset <= CODEX_DAYS_AFTER; offset++) {
    const at = new Date(started + offset * 86_400_000)
    days.add(`${at.getFullYear()}/${pad(at.getMonth() + 1)}/${pad(at.getDate())}`)
    days.add(`${at.getUTCFullYear()}/${pad(at.getUTCMonth() + 1)}/${pad(at.getUTCDate())}`)
  }
  for (const day of [...days].sort(byCode)) {
    const dir = join(sessions, ...day.split("/"))
    // The plain file sorts before its compressed one, which Codex leaves when it resumes the session.
    const found = names(dir)
      .filter((name) => isRolloutOf(name, session))
      .sort(byCode)[0]
    if (found !== undefined) return join(dir, found)
  }
  return null
}

function piStyleTranscript(
  dirOf: (ctx: Ctx, cwd: string) => string | null,
  ctx: Ctx,
  run: RunRecord,
  session: string,
): string | null {
  for (const cwd of new Set([run.cwd, run.worktreePath].filter((dir) => !!dir) as string[])) {
    const dir = dirOf(ctx, cwd)
    if (dir === null) continue
    const found = names(dir).find((name) => name.endsWith(`_${session}.jsonl`))
    if (found !== undefined) return join(dir, found)
  }
  return null
}

const piTranscript = (ctx: Ctx, run: RunRecord, session: string) =>
  piStyleTranscript(piSessionDirectory, ctx, run, session)

function ompTranscript(ctx: Ctx, run: RunRecord, session: string): string | null {
  const direct = piStyleTranscript(ompSessionDirectory, ctx, run, session)
  if (direct !== null) return direct
  const dirs = ompSessionRoots(ctx).flatMap((root) => names(root).map((name) => join(root, name)))
  const match = dirs.find((dir) => names(dir).some((name) => name.endsWith(`_${session}.jsonl`)))
  const file = match ? names(match).find((name) => name.endsWith(`_${session}.jsonl`)) : undefined
  return match && file ? join(match, file) : null
}

export { cursorProjectSlug }

function cursorTranscript(ctx: Ctx, run: RunRecord, session: string): string | null {
  const projects = cursorProjectsDirectory(ctx)
  if (projects === null) return null
  const file = (folder: string) =>
    join(projects, folder, "agent-transcripts", session, `${session}.jsonl`)
  // A long path gets a shortened folder name; the session id is still unique across folders.
  return firstExisting([
    ...checkoutFolders(run).map((dir) => file(cursorProjectSlug(dir))),
    ...names(projects).map(file),
  ])
}

function grokTranscript(ctx: Ctx, run: RunRecord, session: string): string | null {
  const sessions = grokSessionsDirectory(ctx)
  if (sessions === null) return null
  const file = (folder: string) => join(sessions, folder, session, "updates.jsonl")
  return firstExisting([
    ...checkoutFolders(run).map((dir) => file(encodeURIComponent(dir))),
    ...names(sessions).map(file),
  ])
}

/** Copilot keeps one folder per session id, whatever the checkout. */
function copilotTranscript(ctx: Ctx, _run: RunRecord, session: string): string | null {
  const sessions = copilotSessionsDirectory(ctx)
  return sessions === null ? null : firstExisting([join(sessions, session, "events.jsonl")])
}

/** Antigravity names the folder after the conversation; the full transcript is the one its hooks point at. */
function antigravityTranscript(ctx: Ctx, _run: RunRecord, session: string): string | null {
  const brain = antigravityBrainDirectory(ctx)
  if (brain === null) return null
  const logs = join(brain, session, ".system_generated", "logs")
  return firstExisting([join(logs, "transcript_full.jsonl"), join(logs, "transcript.jsonl")])
}

const FINDERS: Record<
  Exclude<NativeAgent, "opencode">,
  (ctx: Ctx, run: RunRecord, session: string) => string | null
> = {
  "claude-code": claudeTranscript,
  codex: codexTranscript,
  pi: piTranscript,
  "oh-my-pi": ompTranscript,
  cursor: cursorTranscript,
  grok: grokTranscript,
  copilot: copilotTranscript,
  antigravity: antigravityTranscript,
}

/**
 * The record of a session that a command of the agent itself names (no run involved): the agents
 * that hand their commands a session id, found in the folder of the directory they work in.
 */
export function ownRecordPath(
  ctx: Ctx,
  agent: "cursor" | "grok" | "copilot" | "antigravity",
  cwd: string,
  session: string,
): string | null {
  if (!SESSION_ID.test(session)) return null
  return FINDERS[agent](ctx, { cwd, startedAt: new Date(0).toISOString() } as RunRecord, session)
}

/**
 * The record of this run's native session, or null until the agent has one. Cheap enough to repeat, but the
 * caller keeps a hit: a Codex lookup lists up to ten day folders.
 */
export function locateRecord(ctx: Ctx, run: RunRecord): RecordLocation | null {
  const session = run.nativeSession
  if (run.agent === "other" || !session || !SESSION_ID.test(session)) return null
  if (run.agent === "opencode") {
    const path = opencodeDatabase(ctx)
    return path !== null && existsSync(path) ? { kind: "sqlite", path, session } : null
  }
  const path = recorded(ctx, run, session) ?? FINDERS[run.agent](ctx, run, session)
  return path === null ? null : { kind: "jsonl", path }
}
