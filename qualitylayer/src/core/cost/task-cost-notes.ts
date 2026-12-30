import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { sessionIdentity } from "../agents/detect.ts"
import { isNativeAgent, type NativeAgent } from "../agents/ids.ts"
import {
  COST_SESSION_LINES_KEPT,
  COST_SESSIONS_KEPT,
  capFolder,
  newestLines,
} from "../home-caps.ts"
import { projectRuntimeDir } from "../paths.ts"
import { keyOf } from "../task/binding.ts"
import { readBindingJson, workflowBindingOf, workflowBindingPath } from "../task/binding-index.ts"
import type { Task } from "../task/store.ts"
import { rememberTask } from "./ledger.ts"
import { startedFor } from "./session-start.ts"
import type { Call } from "./transcripts.ts"

export type SessionNote = { agent: NativeAgent; id: string; at: number; source?: "workflow" }
export type CostTask = Pick<Task, "runtimeDir" | "repoId" | "slug">

/** From `at` on, the session worked on this task (until its next switch). */
export type Switch = { repoId: string; slug: string; at: number }

export const SESSIONS_FILE = "cost-sessions.json"

export async function listDir(ctx: Ctx, dir: string): Promise<string[]> {
  try {
    return await ctx.fs.readdir(dir)
  } catch {
    return []
  }
}

/** The raw session id of the agent running this command, if it names one. */
function rawSession(ctx: Ctx): SessionNote | null {
  const native = sessionIdentity(ctx.env)
  return native ? { ...native, at: ctx.clock.now() } : null
}

export async function readNotes(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<SessionNote[]> {
  const path = join(task.runtimeDir, SESSIONS_FILE)
  if (!(await ctx.fs.exists(path))) return []
  try {
    const raw = JSON.parse(await ctx.fs.readFile(path)) as unknown
    return Array.isArray(raw)
      ? raw.filter(
          (n): n is SessionNote =>
            typeof n === "object" &&
            n !== null &&
            isNativeAgent(n.agent) &&
            typeof n.id === "string",
        )
      : []
  } catch {
    return []
  }
}

/** An incidental legacy note does not establish authority over another checkout. */
export async function claimedSession(
  ctx: Ctx,
  note: SessionNote,
  task: CostTask,
): Promise<boolean> {
  if (note.source === "workflow") return true
  if (!task.repoId) return false
  const binding = workflowBindingOf(
    await readBindingJson(ctx, workflowBindingPath(ctx, task, keyOf(note.id))),
  )
  return binding?.slug === task.slug
}

const timelinePath = (ctx: Ctx, note: Pick<SessionNote, "agent" | "id">) =>
  join(ctx.home, "cost-sessions", `${note.agent}-${keyOf(note.id)}.ndjson`)

async function readTimeline(ctx: Ctx, note: Pick<SessionNote, "agent" | "id">): Promise<Switch[]> {
  const path = timelinePath(ctx, note)
  if (!(await ctx.fs.exists(path))) return []
  const out: Switch[] = []
  for (const line of (await ctx.fs.readFile(path)).split("\n")) {
    try {
      const s = JSON.parse(line) as Partial<Switch>
      if (typeof s.repoId === "string" && typeof s.slug === "string" && typeof s.at === "number")
        out.push({ repoId: s.repoId, slug: s.slug, at: s.at })
    } catch {
      // a torn line
    }
  }
  return out
}

async function noteSwitch(ctx: Ctx, note: SessionNote, task: CostTask): Promise<void> {
  if (!task.repoId || !task.slug) return
  const timeline = await readTimeline(ctx, note)
  const last = timeline.at(-1)
  if (last?.repoId === task.repoId && last.slug === task.slug) return
  const began = startedFor(ctx, note, task)
  // A session the App started for this task belongs to it from its first request, not its first command.
  const at = began !== null && (last === undefined || last.at < began) ? began : note.at
  const folder = join(ctx.home, "cost-sessions")
  await ctx.fs.mkdir(folder)
  const path = timelinePath(ctx, note)
  await ctx.fs.append(path, `${JSON.stringify({ repoId: task.repoId, slug: task.slug, at })}\n`)
  // The folder grows by a file per agent session for as long as the machine lives: a session keeps
  // its newest switches, and the folder its newest sessions (a dropped timeline is rebuilt on read).
  if (timeline.length >= COST_SESSION_LINES_KEPT)
    await ctx.fs.atomicWrite(
      path,
      newestLines(await ctx.fs.readFile(path), COST_SESSION_LINES_KEPT),
    )
  await capFolder(ctx, folder, COST_SESSIONS_KEPT, (name) => name.endsWith(".ndjson"))
}

/**
 * Note the calling session as one of this task's (once per session), and when it moves on to this
 * task from another, the moment it did: one session may work on several tasks in turn.
 */
export async function noteCostSession(ctx: Ctx, task: CostTask): Promise<void> {
  const note = rawSession(ctx)
  if (note === null) return
  await rememberTask(ctx, task)
  await noteSwitch(ctx, note, task)
  const notes = await readNotes(ctx, task)
  if (notes.some((n) => n.agent === note.agent && n.id === note.id)) return
  const recorded = (await claimedSession(ctx, note, task))
    ? { ...note, source: "workflow" as const }
    : note
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.writeFile(
    join(task.runtimeDir, SESSIONS_FILE),
    `${JSON.stringify([...notes, recorded], null, 2)}\n`,
  )
}

/**
 * When a session worked on which task. A session noted before switches were kept has none: its
 * timeline is rebuilt from the moment each of the repository's tasks first noted it.
 */
export async function timelineOf(ctx: Ctx, note: SessionNote, task: CostTask): Promise<Switch[]> {
  const kept = await readTimeline(ctx, note)
  if (kept.length > 0) return kept
  if (!task.repoId) return []
  const tasks = join(projectRuntimeDir(ctx, task.repoId), "tasks")
  const rebuilt: Switch[] = []
  for (const slug of await listDir(ctx, tasks)) {
    const own = (await readNotes(ctx, { runtimeDir: join(tasks, slug) })).find(
      (n) => n.agent === note.agent && n.id === note.id,
    )
    if (own !== undefined && typeof own.at === "number")
      rebuilt.push({ repoId: task.repoId, slug, at: own.at })
  }
  return rebuilt.sort((a, b) => a.at - b.at)
}

/**
 * Whether a moment of the session belongs to this task: the task it last switched to by then.
 * A proven claim excludes earlier history; unproven legacy imports keep their existing window.
 */
export function ownedBy(
  timeline: Switch[],
  task: CostTask,
  claimed: boolean,
): (at: number | null) => boolean {
  if (timeline.length === 0) return () => true
  const mine = (s: Switch | undefined) => s?.repoId === task.repoId && s?.slug === task.slug
  return (at) => {
    if (at === null) return mine(timeline.at(-1))
    if (claimed && at < (timeline[0]?.at ?? -Infinity)) return false
    let owner = timeline[0]
    for (const s of timeline) {
      if (s.at > at) break
      owner = s
    }
    return mine(owner)
  }
}

/** The earliest dated call, or null when none is dated. */
export function firstAt(calls: Call[]): number | null {
  let first: number | null = null
  for (const c of calls) if (c.at !== null && (first === null || c.at < first)) first = c.at
  return first
}
