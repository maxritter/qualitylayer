import type { Database } from "bun:sqlite"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { openStateDb } from "../agents/codex-state.ts"
import { opencodeDatabase } from "../agents/storage.ts"
import { homeVariable } from "../platform.ts"
import type { Json } from "./background-records.ts"

/** Opens a database read-only, including WAL; absent files have no open work. */
function openReadOnly(path: string): Database | null {
  if (!existsSync(path)) return null
  const db = openStateDb(path)
  db.exec("PRAGMA busy_timeout = 100")
  return db
}

/** config.toml's sqlite_home overrides CODEX_SQLITE_HOME, then CODEX_HOME. */
function codexSqliteHome(ctx: Ctx): string | null {
  const home = homeVariable(ctx.env)
  if (!home) return null
  const base = ctx.env.get("CODEX_HOME") || join(home, ".codex")
  let dir = ctx.env.get("CODEX_SQLITE_HOME") || base
  try {
    const config = join(base, "config.toml")
    if (existsSync(config) && statSync(config).size <= 256 * 1024) {
      const value = (Bun.TOML.parse(readFileSync(config, "utf8")) as Json).sqlite_home
      if (typeof value === "string" && value !== "")
        dir = value.startsWith("~/") ? join(home, value.slice(2)) : value
    }
  } catch {
    // The environment's or the default folder stands.
  }
  return dir
}

function newestGoals(ctx: Ctx): string | undefined {
  const dir = codexSqliteHome(ctx)
  if (dir === null) return undefined
  try {
    const names = readdirSync(dir).filter((name) => /^goals_\d+\.sqlite$/.test(name))
    names.sort((a, b) => Number(b.match(/\d+/)?.[0]) - Number(a.match(/\d+/)?.[0]))
    const name = names[0]
    return name === undefined ? undefined : join(dir, name)
  } catch {
    return undefined
  }
}

/** An active goal wakes Codex itself; unreadable or unidentified threads cannot say otherwise. */
export function codexGoalActive(ctx: Ctx, thread: string | null): boolean {
  const path = newestGoals(ctx)
  if (path === undefined) return false
  if (thread === null) return true
  try {
    const db = openReadOnly(path)
    if (db === null) return false
    try {
      const row = db.query("SELECT status FROM thread_goals WHERE thread_id = ?").get(thread) as {
        status?: unknown
      } | null
      return row?.status === "active"
    } finally {
      db.close()
    }
  } catch {
    return true
  }
}

const JOB_DONE = new Set([
  "completed",
  "complete",
  "succeeded",
  "success",
  "done",
  "finished",
  "failed",
  "failure",
  "error",
  "errored",
  "cancelled",
  "canceled",
  "aborted",
  "interrupted",
  "killed",
  "stopped",
  "expired",
  "timeout",
  "timed_out",
])

/** OpenCode 1 lacks these tables; other read errors leave its work unknown. */
function sessionRows(db: Database, sql: string, session: string): unknown[] {
  try {
    return db.query(sql).all(session)
  } catch (cause) {
    if (/no such table/i.test(String((cause as Error)?.message ?? cause))) return []
    throw cause
  }
}

function databaseOpenWork(db: Database, session: string): boolean {
  const jobs = sessionRows(db, "SELECT status FROM job WHERE session_id = ?", session) as {
    status?: unknown
  }[]
  return (
    jobs.some((job) => !JOB_DONE.has(String(job.status).toLowerCase())) ||
    sessionRows(
      db,
      "SELECT 1 FROM schedule WHERE session_id = ? AND status = 'active' LIMIT 1",
      session,
    ).length > 0 ||
    sessionRows(db, "SELECT 1 FROM session_inbox WHERE session_id = ? LIMIT 1", session).length > 0
  )
}

/** A job, active schedule or queued delivery can start OpenCode's next turn. */
export function opencodeOpenWork(ctx: Ctx, session: string): boolean {
  const path = opencodeDatabase(ctx)
  if (path === null) return false
  try {
    const db = openReadOnly(path)
    if (db === null) return false
    try {
      return databaseOpenWork(db, session)
    } finally {
      db.close()
    }
  } catch {
    return true
  }
}
