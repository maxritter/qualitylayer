// What the team and outside reviewers said about a shared task, kept beside the
// owner's own drafts, never inside them: the Cockpit replaces a document's drafts on
// every save, and a teammate's words must survive that. `comments take` hands them
// over once; they stay afterwards, taken, so their verdicts keep showing as advice.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { hasAnnotationMigration, refuseLegacyAnnotationWrite } from "../task/answer-migration.ts"
import type { Task } from "../task/store.ts"
import {
  agentActionable,
  applyThreadChange,
  isStructured,
  type TeamComment,
  type ThreadChange,
} from "./comment-rules.ts"
import { personNote } from "./thread-publication.ts"

export {
  agentActionable,
  asComment,
  type Incoming,
  isStructured,
  PERSON_NOTE_EXPLANATION,
  REVIEW_DOC,
  type TeamComment,
} from "./comment-rules.ts"
export { personNote } from "./thread-publication.ts"

type Where = Pick<Task, "runtimeDir">

const filePath = (task: Where) => join(task.runtimeDir, "team-comments.json")
const lockPath = (task: Where) => join(task.runtimeDir, "team-comments.lock")

// Until version 17: `team-comments.json`, which 15.x still read and answered.
export async function readTeamComments(ctx: Ctx, task: Where): Promise<TeamComment[]> {
  if (await hasAnnotationMigration(ctx, task)) return []
  if (!(await ctx.fs.exists(filePath(task)))) return []
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(filePath(task))) as unknown
    return Array.isArray(parsed) ? (parsed as TeamComment[]) : []
  } catch {
    return []
  }
}

async function write(ctx: Ctx, task: Where, comments: TeamComment[]): Promise<void> {
  await refuseLegacyAnnotationWrite(ctx, task)
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(filePath(task), `${JSON.stringify(comments, null, 2)}\n`)
}

/** Hand over the comments not yet taken (of these documents, when named) and mark them taken. */
export async function takeTeam(ctx: Ctx, task: Where, docs?: string[]): Promise<TeamComment[]> {
  return ctx.fs.withLock(lockPath(task), async () => {
    const current = await readTeamComments(ctx, task)
    const now = ctx.clock.now()
    const wanted = (c: TeamComment) =>
      agentActionable(c) && (docs === undefined || docs.includes(c.doc))
    const fresh = current.filter(wanted)
    if (fresh.length === 0) return []
    await write(
      ctx,
      task,
      current.map((c) => (wanted(c) ? { ...c, taken: now } : c)),
    )
    return fresh.map((c) => ({ ...c, taken: now }))
  })
}

/** Comments handed to the agent since `since`, of these documents: what a `changes` decision carries. */
export async function takenSince(
  ctx: Ctx,
  task: Where,
  docs: string[],
  since: number,
): Promise<TeamComment[]> {
  return (await readTeamComments(ctx, task)).filter(
    (c) =>
      agentActionable(c, "resolve") &&
      c.taken !== undefined &&
      c.taken >= since &&
      docs.includes(c.doc),
  )
}

/** Reply and resolution share one durable, locked record with the incoming comment. */
export async function updateTeamThread(
  ctx: Ctx,
  task: Where,
  id: string,
  change: ThreadChange,
): Promise<TeamComment | null> {
  return ctx.fs.withLock(lockPath(task), async () => {
    const rows = await readTeamComments(ctx, task)
    const root = rows.find((c) => c.id === id && (!isStructured(c) || personNote(c) !== null))
    if (!root) return null
    const next = applyThreadChange(root, change, ctx.clock.now())
    await write(
      ctx,
      task,
      rows.map((c) => (c.id === id ? next : c)),
    )
    return next
  })
}
