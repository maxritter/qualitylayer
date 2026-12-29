import { Database } from "bun:sqlite"
import { isAbsolute, relative, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { opencodeDatabase } from "../agents/storage.ts"
import { canonicalPath } from "../platform.ts"
import { readTranscriptText } from "./session-proof-files.ts"
import { chatRows } from "./session-proof-headless.ts"
import { MAX_SESSION_RECORD_BYTES as MAX_BYTES } from "./session-proof-record.ts"
import { asObject, type Row, type SessionRequest, safeSessionId } from "./session-proof-types.ts"

async function sameCheckout(ctx: Ctx, recorded: unknown, requested: string): Promise<boolean> {
  if (typeof recorded !== "string" || !isAbsolute(recorded) || !isAbsolute(requested)) return false
  const own = canonicalPath(recorded, true)
  const current = canonicalPath(requested, true)
  if (own === current) return true
  const [ownRoot, currentRoot] = await Promise.all([
    ctx.git.topLevel(own),
    ctx.git.topLevel(current),
  ])
  if (!ownRoot || !currentRoot) return false
  const root = canonicalPath(ownRoot, true)
  const inside = (path: string) => {
    const part = relative(root, path)
    return !isAbsolute(part) && part !== ".." && !part.startsWith(`..${sep}`)
  }
  return root === canonicalPath(currentRoot, true) && inside(own) && inside(current)
}

function nativeRowsMatch(request: SessionRequest, rows: Row[]): boolean | null {
  if (request.agent === "copilot")
    return rows.some(
      (row) => row.type === "session.start" && asObject(row.data)?.sessionId === request.session,
    )
  if (request.agent === "grok")
    return (
      rows.length > 0 &&
      rows.every((row) => {
        const id = asObject(row.params)?.sessionId
        return id === undefined || id === request.session
      })
    )
  return request.agent === "antigravity" || request.agent === "cursor" ? rows.length > 0 : null
}

async function headRowsMatch(ctx: Ctx, request: SessionRequest, rows: Row[]): Promise<boolean> {
  if (request.agent === "claude-code")
    return (
      rows.length > 0 &&
      rows.every((row) => row.sessionId === undefined || row.sessionId === request.session) &&
      rows.some((row) => row.sessionId === request.session)
    )
  const first = rows[0]
  const meta =
    request.agent === "pi" && first?.type === "session"
      ? first
      : first?.type === "session_meta"
        ? asObject(first.payload)
        : null
  return (
    meta?.id === request.session &&
    (await sameCheckout(ctx, meta.cwd, request.cwd ?? ctx.env.cwd()))
  )
}

async function readOpencodeRecords(ctx: Ctx, request: SessionRequest): Promise<Row[] | null> {
  const file = opencodeDatabase(ctx)
  if (!file || !(await ctx.fs.exists(file))) return null
  let db: Database | undefined
  try {
    db = new Database(file, { readonly: true })
    db.exec("BEGIN")
    const session = db
      .query("SELECT directory FROM session_v2 WHERE id = ? LIMIT 1")
      .get(request.session) as { directory: unknown } | null
    if (!session || !(await sameCheckout(ctx, session.directory, request.cwd ?? ctx.env.cwd())))
      return null
    const budget = db
      .query(
        "SELECT SUM(bytes) AS bytes FROM (SELECT length(CAST(data AS BLOB)) AS bytes FROM session_message WHERE session_id = ? ORDER BY seq DESC LIMIT 512)",
      )
      .get(request.session) as { bytes: number | null } | null
    if (budget?.bytes === null || budget?.bytes === undefined || budget.bytes > MAX_BYTES)
      return null
    const rows = db
      .query(
        "SELECT type, time_created, data, length(CAST(data AS BLOB)) AS bytes FROM session_message WHERE session_id = ? ORDER BY seq DESC LIMIT 512",
      )
      .all(request.session) as Row[]
    return rows.reverse().map((row) => ({ ...row, payload: JSON.parse(row.data as string) }))
  } finally {
    db?.close()
  }
}

/** `since`: the person's own rows are read back to then, however much the agent recorded after them. */
export async function readSessionRecords(
  ctx: Ctx,
  request: SessionRequest,
  since?: number,
): Promise<Row[] | null> {
  if (!safeSessionId(request.session)) return null
  if (request.agent === "opencode") return readOpencodeRecords(ctx, request)
  const text = await readTranscriptText(ctx, request, since)
  if (!text) return null
  const rows: Row[] = []
  for (const line of text.split("\n")) {
    if (!line.trim()) continue
    const row = asObject(JSON.parse(line))
    if (!row) return null
    rows.push(row)
  }
  const own = nativeRowsMatch(request, rows) ?? (await headRowsMatch(ctx, request, rows))
  return own ? chatRows(request.agent, rows) : null
}
