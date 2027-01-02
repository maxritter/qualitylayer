// A part of a large change asks on its own page. The person may answer in the chat of the session that looks
// after the whole as well: that session then names the part with `--task`, and their words count for it alone.

import type { Ctx } from "../../ctx.ts"
import { linkedTask } from "../board/progress.ts"
import { partsOfTask } from "../board/task-parts.ts"
import { resolveBoundRepo } from "../paths.ts"
import { aboutTask, taskNames, taskOfCaller } from "../run/asked-about.ts"
import { namesIt } from "../run/names-in-words.ts"
import type { Wish } from "../run/person-asked.ts"
import { sessionCaller } from "../run/session-caller.ts"
import type { Task } from "../task/store.ts"
import { foreignBuildLead } from "./outside-actions.ts"

/** The part, in the copy it is built in, what they may call it, and what else of the large change they may mean. */
export type LedPart = { task: Task; names: readonly string[]; others: readonly string[] }

/** The part this command names, when the session that runs it looks after its large change; else null. */
export async function ledPart(ctx: Ctx): Promise<LedPart | null> {
  const named = ctx.invocationTask
  const caller = named ? sessionCaller(ctx) : null
  if (!named || !caller?.ok || caller.data === null) return null
  const own = await taskOfCaller(ctx, caller.data)
  const repo = await resolveBoundRepo(ctx)
  if (!own || !repo.ok) return null
  const at = { root: repo.data.root, id: own.split("~")[0] ?? "" }
  const whole = await linkedTask(ctx, at, own)
  if (whole === null || (await foreignBuildLead(ctx, whole)) !== null) return null
  const parts = (await partsOfTask(ctx, whole))?.parts ?? []
  const [card, ...alike] = parts.filter(
    ({ task, remote }) => !remote && (task === named || task?.split("~")[1] === named),
  )
  const task = card?.task && alike.length === 0 ? await linkedTask(ctx, at, card.task) : null
  if (task === null) return null
  const others = parts.flatMap((part) => (part === card ? [] : [part.title, part.id]))
  return {
    task,
    names: [...taskNames(task), card?.title ?? "", card?.id ?? ""].filter(Boolean),
    others: [...taskNames(whole), ...others],
  }
}

/**
 * What makes the person's words in that chat words about this part: naming it is the command's job, so they
 * need only name no other one; and an answer in a dialog counts where the dialog asked about this part.
 */
export function saidToLead(ctx: Ctx, part: LedPart): Pick<Wish, "about" | "elsewhere"> {
  const about = aboutTask(ctx, part.task)
  return {
    about: {
      ...about,
      names: part.names,
      named: true,
      others: async () => {
        const { names, ...rest } = await about.others()
        return { ...rest, names: [...names, ...part.others] }
      },
    },
    elsewhere: ({ dialog }) =>
      dialog !== undefined && !namesIt(dialog.question, part.names, part.others),
  }
}
