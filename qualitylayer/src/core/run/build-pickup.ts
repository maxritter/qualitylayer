// A build whose approval sent it to another session, picked up outside the App. From that session's
// first look on it is the build's, before its first edit or `task takeover` records it as the lead.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { sessionIdentity } from "../agents/detect.ts"
import { buildStarted } from "../done/build.ts"
import { readGate } from "../gate/gate.ts"
import { bindSession, boundSlug, keyOf } from "../task/binding.ts"
import { heldIn, turnWords } from "../task/prompt-words.ts"
import { latestUserMessage } from "../task/session-proof.ts"
import { type Task, touchSession } from "../task/store.ts"
import { managed } from "./bind.ts"
import { matchesPlanningRun } from "./bind-next.ts"

/** The session the person asked to build, and the approval it builds on. */
type Pickup = { session: string; opened: number }

const pickupPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "build-pickup.json")

/** When the Plan's approval was opened, while nobody builds it yet; null at any other time. */
async function unbuiltApproval(ctx: Ctx, task: Task, session: string): Promise<number | null> {
  if (task.stage !== "implement" || managed(ctx) !== null) return null
  const gate = await readGate(ctx, task)
  if (gate?.decision !== "approved" || !gate.session || gate.session === session) return null
  return (await buildStarted(ctx, task)) ? null : gate.opened
}

/** Whether the person asked this session, outside the App, to build the approved Plan nobody builds yet. */
export async function picksUpBuild(ctx: Ctx, task: Task, session: string): Promise<boolean> {
  const opened = await unbuiltApproval(ctx, task, session)
  if (opened === null) return false
  try {
    const pickup = JSON.parse(await ctx.fs.readFile(pickupPath(task))) as Partial<Pickup>
    return pickup.session === keyOf(session) && pickup.opened === opened
  } catch {
    return false
  }
}

/** The person's own words, typed or pasted as the App's build prompt, ask to build this task. */
const asksToBuild = (prompt: string, slug: string): boolean =>
  ["go", "work"].includes(turnWords(prompt)) &&
  (heldIn(prompt, "implement") || heldIn(prompt, "build")) &&
  heldIn(prompt, slug)

/**
 * `next` reads only, for whoever looks. The session the person asked to build this task joins it with
 * that first look, so its hooks know the task; any other session stays its own. So does the session the
 * App started for a Chat: a Chat has no step that joins it later, and its finished turns would go unseen.
 */
export async function joinAskedBuild(ctx: Ctx, task: Task): Promise<void> {
  const own = sessionIdentity(ctx.env)
  if (own === null) return
  const key = keyOf(own.id)
  const bound = boundSlug(ctx, task.repoId, key)
  if (bound !== null && bound !== task.slug) return
  if (task.type === "chat" && matchesPlanningRun(ctx, managed(ctx), task)) {
    await touchSession(ctx, task, own.agent)
    return
  }
  const opened = await unbuiltApproval(ctx, task, own.id)
  if (opened === null) return
  const said = await latestUserMessage(ctx, {
    agent: own.agent,
    session: own.id,
    cwd: ctx.env.cwd(),
  })
  if (said === null || !asksToBuild(said.prompt, task.slug)) return
  await bindSession(ctx, task)
  const pickup: Pickup = { session: key, opened }
  await ctx.fs.atomicWrite(pickupPath(task), `${JSON.stringify(pickup)}\n`)
}
