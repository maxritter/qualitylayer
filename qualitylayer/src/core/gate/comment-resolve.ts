import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import {
  agentActionable,
  PERSON_NOTE_EXPLANATION,
  personNote,
  readTeamComments,
  updateTeamThread,
} from "../team/comments.ts"
import { type Comment, isArtifactDoc, readComments, writeComments } from "./comment-types.ts"

export const isOpenDelivered = (c: Comment): boolean =>
  agentActionable(c, "resolve") &&
  c.delivered === true &&
  c.answer === undefined &&
  c.resolved === undefined

type LocalResolveInput = {
  ids: string[]
  all: boolean
  trimmedAnswer: string
  changed: boolean
  at: number
}

function keepsLocalComment(c: Comment, hit: boolean, answer: string) {
  const alreadyAnswered = (isArtifactDoc(c.doc) || c.round !== undefined) && c.answer !== undefined
  const reviewNeedsAnswer = c.artifactReview === true && answer === ""
  return !hit || alreadyAnswered || reviewNeedsAnswer
}

function applyLocalResolution(
  current: Comment[],
  input: LocalResolveInput,
): { resolved: string[]; next: Comment[] } {
  const { ids, all, trimmedAnswer, changed, at } = input
  const resolved: string[] = []
  const next: Comment[] = []
  for (const c of current) {
    const hit = agentActionable(c, "resolve") && (all ? isOpenDelivered(c) : ids.includes(c.id))
    if (keepsLocalComment(c, hit, trimmedAnswer)) {
      next.push(c)
      continue
    }
    resolved.push(c.id)
    if (trimmedAnswer !== "") {
      next.push({
        ...c,
        delivered: true,
        answer: trimmedAnswer,
        answered: at,
        ...(changed ? { changed: true as const } : {}),
      })
    } else if (c.originQuestion || c.round) {
      next.push({ ...c, delivered: true, resolved: at })
    }
  }
  return { resolved, next }
}

type TeamResolveInput = {
  team: Awaited<ReturnType<typeof readTeamComments>>
  ids: string[]
  all: boolean
  answer?: string
}

async function resolveTeamThreads(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  input: TeamResolveInput,
): Promise<string[]> {
  const { team, ids, all, answer } = input
  const resolved: string[] = []
  for (const c of team.filter((entry) => agentActionable(entry, "resolve"))) {
    if (c.resolved !== undefined && ids.includes(c.id)) {
      resolved.push(c.id)
      continue
    }
    if (c.resolved !== undefined || !(all ? c.taken !== undefined : ids.includes(c.id))) continue
    await updateTeamThread(ctx, task, c.id, { text: answer, via: "agent", resolve: true })
    resolved.push(c.id)
  }
  return resolved
}

/**
 * Remove handled comments; `all` clears every delivered one. With an `answer`, a comment stays
 * with it (on a build item, an item's answer, a note), so the App can show what the session did
 * about it. `changed` marks that the agent changed the document for these comments.
 */
export async function resolveComments(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  ids: string[],
  answer?: string,
  changed = false,
): Promise<{ resolved: string[]; unknown: string[]; remaining: number }> {
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const all = ids.includes("all")
    const team = await readTeamComments(ctx, task)
    const blocked = [...current, ...team].some(
      (c) => ids.includes(c.id) && (c.for === "person" || personNote(c) !== null),
    )
    if (blocked) throw new Error(PERSON_NOTE_EXPLANATION)
    const trimmedAnswer = answer?.trim() ?? ""
    const local = applyLocalResolution(current, {
      ids,
      all,
      trimmedAnswer,
      changed,
      at: ctx.clock.now(),
    })
    await writeComments(ctx, task, local.next)
    const teamResolved = await resolveTeamThreads(ctx, task, { team, ids, all, answer })
    const resolved = [...local.resolved, ...teamResolved]
    const remainingTeam = (await readTeamComments(ctx, task)).filter(
      (c) => agentActionable(c, "resolve") && c.taken !== undefined && c.resolved === undefined,
    ).length
    return {
      resolved,
      unknown: all ? [] : ids.filter((id) => !resolved.includes(id)),
      remaining: local.next.filter(isOpenDelivered).length + remainingTeam,
    }
  })
}
