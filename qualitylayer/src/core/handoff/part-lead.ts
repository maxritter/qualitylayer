// A part of a large change asks on its own page. The person may answer in the chat of the session that looks
// after the whole as well: that session then names the part with `--task`, and their words count for it alone.

import type { Ctx } from "../../ctx.ts"
import { linkedTask } from "../board/progress.ts"
import { partsOfTask } from "../board/task-parts.ts"
import { resolveBoundRepo } from "../paths.ts"
import { aboutTask, type Subject, taskNames, taskOfCaller } from "../run/asked-about.ts"
import { sessionCaller } from "../run/session-caller.ts"
import type { Task } from "../task/store.ts"
import { foreignBuildLead } from "./outside-actions.ts"

export type LedPart = {
  /** The part, in the copy it is built in. */
  task: Task
  /** What they may call it, and what else of the large change they may mean. */
  names: readonly string[]
  others: readonly string[]
  /** The checkout of the large change, with tasks the part's own copy may not hold. */
  checkout: string
}

/** The part this command names, when the session that runs it looks after its large change; else null. */
export async function ledPart(ctx: Ctx): Promise<LedPart | null> {
  const named = ctx.invocationTask
  const caller = named ? sessionCaller(ctx) : null
  if (!named || !caller?.ok || caller.data === null) return null
  const own = await taskOfCaller(ctx, caller.data)
  const repo = await resolveBoundRepo(ctx)
  if (!own || !repo.ok) return null
  const at = { root: repo.data.root, id: own.split("~")[0] ?? "" }
  const lead = await linkedTask(ctx, at, own)
  if (lead === null || (await foreignBuildLead(ctx, lead)) !== null) return null
  const large = await partsOfTask(ctx, lead)
  const linked = (ref: string | undefined) => (ref ? linkedTask(ctx, at, ref) : null)
  const [card, ...alike] = (large?.parts ?? []).filter(
    ({ task, remote }) => !remote && (task === named || task?.split("~")[1] === named),
  )
  const task = alike.length === 0 ? await linked(card?.task) : null
  if (!large || !card || task === null) return null
  const beside = [...large.parts, ...large.gone].filter((part) => part !== card)
  const tasks = await Promise.all(beside.map((part) => (part.remote ? null : linked(part.task))))
  return {
    task,
    names: [...taskNames(task), card.title, card.id],
    others: [
      ...[large.whole, ...beside].flatMap(({ title, id }) => [title, id]),
      ...[lead, ...tasks].flatMap((each) => (each ? taskNames(each) : [])),
    ],
    checkout: lead.repoRoot,
  }
}

/** The part as what the person's words in that chat are about. */
export const aboutPart = (ctx: Ctx, { task, names, ...part }: LedPart): Subject => ({
  ...aboutTask(ctx, task),
  names,
  named: true,
  others: async () => {
    const copies = [task, { ...task, repoRoot: part.checkout }]
    const beside = await Promise.all(copies.map((copy) => aboutTask(ctx, copy).others()))
    return { names: [...part.others, ...beside.flatMap((each) => each.names)], several: false }
  },
})
