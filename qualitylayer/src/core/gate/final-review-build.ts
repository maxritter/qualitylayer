// The final Review's gate as it is written: whose session it belongs to, where its approval would push,
// and which earlier ids still answer it.

import { randomUUID } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { agentSession } from "../agents/detect.ts"
import { currentBranch } from "../git/repo.ts"
import { outsideBuild, planningRun } from "../handoff/outside.ts"
import { listRuns } from "../run/registry.ts"
import { pushTarget } from "../ship/push-target.ts"
import type { Task } from "../task/store.ts"
import { headNow } from "./gate-phase.ts"
import { FINAL, type GateFile, gateKey, writeGate } from "./gate-types.ts"

async function finalBuildSession(ctx: Ctx, task: Task): Promise<string | null> {
  const current = agentSession(ctx.env)
  if (current) return current
  const outside = await outsideBuild(ctx, task)
  if (outside?.sessionId) return outside.sessionId
  const id = `${task.repoId}~${task.slug}`
  return (
    listRuns(ctx.home)
      .filter(
        (run) =>
          !planningRun(run) &&
          (run.taskRuntimeDir === task.runtimeDir ||
            run.task === id ||
            (run.purpose.kind === "task" && [task.slug, id].includes(run.purpose.task))),
      )
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]?.nativeSession ?? null
  )
}

/** Which branch an approval that opens the pull request would send now, and where. */
async function pushPlaceOf(ctx: Ctx, task: Task): Promise<NonNullable<GateFile["pushTo"]>> {
  const { id, to } = await pushTarget(ctx, task.repoRoot)
  return { id, to, branch: await currentBranch(ctx, task.repoRoot) }
}

/**
 * The approval question is about to be asked: it names where a push goes now, and stands on the commit
 * the checkout is at now. Once either moved it is another question, with an id of its own: an answer to
 * the earlier one still approves the change, and opens nothing (server/api-ship-open.ts).
 */
export async function withPushPlace(ctx: Ctx, task: Task, gate: GateFile): Promise<GateFile> {
  const pushTo = await pushPlaceOf(ctx, task)
  const head = (await headNow(ctx, task)) ?? gate.head
  const place = gate.pushTo
  const samePlace = place?.id === pushTo.id && place.branch === pushTo.branch
  if (gate.decision !== "pending" || (samePlace && head === gate.head)) return gate
  const before = gateKey(gate)
  const named: GateFile = {
    ...gate,
    id: randomUUID(),
    pushTo,
    ...(head !== undefined ? { head } : {}),
    earlier: [...new Set([...(gate.earlier ?? []), before])],
    earlierOpened: { ...gate.earlierOpened, [before]: gate.opened },
    ...(gate.head !== undefined
      ? { earlierHeads: { ...gate.earlierHeads, [before]: gate.head } }
      : {}),
    ...(place !== undefined
      ? { earlierPlaces: { ...gate.earlierPlaces, [before]: place.id } }
      : {}),
  }
  await writeGate(ctx, task, named)
  return named
}

export async function buildFinalGate(input: {
  ctx: Ctx
  task: Task
  previous: GateFile | null
  retired: GateFile | null
  revision: string
  code: string
  basis: string
  changed: boolean
}): Promise<GateFile> {
  const { ctx, task, previous, retired, revision, code, basis, changed } = input
  const before = previous ?? retired
  const id = changed ? randomUUID() : (previous?.id ?? randomUUID())
  const earlier = before
    ? [...new Set([...(before.earlier ?? []), gateKey(before)])].filter((known) => known !== id)
    : []
  const head = !changed && previous?.head !== undefined ? previous.head : await headNow(ctx, task)
  const earlierHeads = {
    ...before?.earlierHeads,
    ...(before?.head !== undefined && gateKey(before) !== id
      ? { [gateKey(before)]: before.head }
      : {}),
  }
  const earlierOpened = {
    ...before?.earlierOpened,
    ...(before !== null && gateKey(before) !== id ? { [gateKey(before)]: before.opened } : {}),
  }
  const earlierPlaces = {
    ...before?.earlierPlaces,
    ...(before?.pushTo !== undefined && gateKey(before) !== id
      ? { [gateKey(before)]: before.pushTo.id }
      : {}),
  }
  // Kept while the person has this Review: `gate open final` names a new place when it asks again.
  const pushTo = previous?.pushTo ?? (await pushPlaceOf(ctx, task))
  return {
    id,
    revision,
    finalReview: { schema: 1, code, basis },
    pushTo,
    target: FINAL,
    opened: changed ? ctx.clock.now() : (previous?.opened ?? ctx.clock.now()),
    decision: "pending",
    session: previous?.session ?? (await finalBuildSession(ctx, task)),
    ...(earlier.length > 0 ? { earlier } : {}),
    ...(head !== null ? { head } : {}),
    ...(Object.keys(earlierHeads).length > 0 ? { earlierHeads } : {}),
    ...(Object.keys(earlierOpened).length > 0 ? { earlierOpened } : {}),
    ...(Object.keys(earlierPlaces).length > 0 ? { earlierPlaces } : {}),
  }
}
