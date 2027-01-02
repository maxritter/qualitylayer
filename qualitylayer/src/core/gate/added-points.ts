// Points of Done means that came after the approval, each in a block that says whose it is: the agent's
// own list for a page the person approved, and a wish of theirs during the build. An approval of the
// Plan never covers a block (docs/added.ts); the final review does.

import type { Ctx } from "../../ctx.ts"
import { type AddedBlock, addedBlocks, includingAdded } from "../docs/added.ts"
import { doneMeansOf, donePoints } from "../docs/done-means.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { mendedPlan } from "../docs/plan-file.ts"
import { sectionRanges } from "../docs/rules/types.ts"
import { type Task, taskDocPath } from "../task/store.ts"

const DONE_MEANS = "Done means"
const AGENTS = "Written by the agent. You approved the page, not this list."

export const isAgentsList = ({ reason }: AddedBlock): boolean => reason === AGENTS

/** The Plan without the agent's own list: the rest is the person's to change. */
export const withoutAgentsList = (body: string): string =>
  addedBlocks(body)
    .filter(isAgentsList)
    .reduce((text, block) => text.replace(block.text, () => ""), body)

/** The body with `block` at the end of its Done means. */
function underDoneMeans(body: string, block: string): string {
  const range = sectionRanges(body).find(({ heading }) => heading === DONE_MEANS)
  if (range === undefined) return `${body.trimEnd()}\n\n## ${DONE_MEANS}\n\n${block}\n`
  const lines = body.split("\n")
  const before = lines
    .slice(0, range.end - 1)
    .join("\n")
    .trimEnd()
  return [before, "", block, "", ...lines.slice(range.end - 1)].join("\n")
}

async function changePlan(ctx: Ctx, task: Task, change: (body: string) => string): Promise<void> {
  const path = taskDocPath(task, "plan")
  const text = (await ctx.fs.readFile(path)).replaceAll("\r\n", "\n")
  const { body } = parseDoc(text)
  await ctx.fs.writeFile(path, `${text.slice(0, text.length - body.length)}${change(body)}`)
}

/** The Plan of a task whose page says it all: nothing but the place for the agent's list. */
export const leaveListToAgent = (ctx: Ctx, task: Task): Promise<void> =>
  changePlan(ctx, task, (body) =>
    underDoneMeans(
      mendedPlan(body).replace(/^## Summary[^\S\n]*\n+(?=## )/m, ""),
      `> [!ADDED] build · ${AGENTS}\n>`,
    ),
  )

/** What the person asked for during the build, as the next point with their words: its number, null where it stands already. */
export async function addWish(
  ctx: Ctx,
  task: Task,
  { asked, point }: { asked: string; point: string },
): Promise<number | null> {
  const n = Math.max(0, ...(await doneMeansOf(ctx, task)).map((each) => each.n)) + 1
  const words = asked.replace(/\s+/g, " ").trim()
  const reason = `You asked for this: “${words}”`
  const { body } = parseDoc(await ctx.fs.readFile(taskDocPath(task, "plan")))
  if (addedBlocks(body).some((block) => block.reason === reason)) return null
  const block = `> [!ADDED] build · ${reason}\n>\n> ${n}. ${point}`
  await changePlan(ctx, task, (text) => underDoneMeans(text, block))
  return n
}

/** Whether the agent's list is still to be written: then nothing says what to check. */
export async function listIsEmpty(ctx: Ctx, task: Task): Promise<boolean> {
  const { body } = parseDoc(await ctx.fs.readFile(taskDocPath(task, "plan")))
  return addedBlocks(body).some(
    (block) => isAgentsList(block) && donePoints(includingAdded(block.text)).length === 0,
  )
}
