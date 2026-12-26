// The person changed words on the Plan's page and the planner was told: until it has brought the Plan's
// text in line, Approve says so, so nobody approves two texts that differ without knowing it. This only
// says where the edit stands; no approval is refused for it.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { textsChanged } from "../artifact/page-changes.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { withoutMarkerText } from "../docs/markers.ts"
import { stopPageOfFile } from "../stop/names.ts"
import type { Task } from "../task/store.ts"
import { readComments } from "./comments.ts"
import { type GateFile, PLAN_TARGET } from "./gate-types.ts"

/** When the planner was told of an edit, and the Plan's text as it stood then. */
type Told = { at: number; page: string; text: string }
/** `written`: the Plan's text changed since; the planner may still be at it. */
export type PlanEdit = { at: number; written?: true }

const toldPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "edit-told.json")

/** The Plan's own words: neither its head nor what QualityLayer writes between its markers. */
async function planText(ctx: Ctx, task: Task): Promise<string> {
  const markdown = await ctx.fs.readFile(join(task.dir, PLAN_TARGET)).catch(() => "")
  return createHash("sha256")
    .update(withoutMarkerText(parseDoc(markdown).body))
    .digest("hex")
}

export async function noteEditTold(ctx: Ctx, task: Task, file: string): Promise<void> {
  const page = stopPageOfFile(file)
  if (page === null) return
  const told: Told = { at: ctx.clock.now(), page, text: await planText(ctx, task) }
  await ctx.fs.atomicWrite(toldPath(task), `${JSON.stringify(told)}\n`)
}

async function readTold(ctx: Ctx, task: Task): Promise<Told | null> {
  if (!(await ctx.fs.exists(toldPath(task)))) return null
  try {
    return JSON.parse(await ctx.fs.readFile(toldPath(task))) as Told
  } catch {
    return null
  }
}

/** The edit the planner has yet to take in; null once it opened the approval again or answered. */
export async function planEdit(ctx: Ctx, task: Task, gate: GateFile): Promise<PlanEdit | null> {
  if (gate.target !== PLAN_TARGET || gate.decision !== "pending" || gate.settled) return null
  const told = await readTold(ctx, task)
  if (told === null || gate.opened > told.at) return null
  // Its own note, never an answer to another comment on the page.
  const note = (await readComments(ctx, task)).findLast(
    ({ doc, remark }) => stopPageOfFile(doc) === told.page && textsChanged(remark) !== null,
  )
  if ((note?.answered ?? 0) > told.at) return null
  return { at: told.at, ...((await planText(ctx, task)) === told.text ? {} : { written: true }) }
}
