// 02-implement.md: the slices the agent keeps there, word for word, and below them what QualityLayer adds
// from its records, what the agent said while it built and the files it changed.

import type { Ctx } from "../../ctx.ts"
import { agentsPart, OWN_HEADINGS, OWN_PART } from "../docs/slices.ts"
import { buildOwnPaths } from "../git/task-change.ts"
import { buildLines } from "../helpers-activity.ts"
import { type Task, taskDocPath } from "../task/store.ts"

const FILES_NAMED = 60

/** One line of Markdown, whatever is quoted in it. */
export const line = (text: string): string => text.replace(/\s+/g, " ").trim()

export const section = (heading: string, lines: readonly string[]): string[] =>
  lines.length === 0 ? [] : [`## ${heading}`, "", ...lines, ""]

/** What QualityLayer adds to the file of the build. */
async function buildPart(ctx: Ctx, task: Task): Promise<string> {
  const [said, changed] = await Promise.all([
    buildLines(ctx, task),
    buildOwnPaths(ctx, task).catch(() => null),
  ])
  const files = (changed ?? []).filter((path) => !path.startsWith("docs/plans/"))
  const more = files.length - FILES_NAMED
  return [
    OWN_PART,
    "",
    ...section(
      OWN_HEADINGS.said,
      // A line that starts like a task would read as one of the agent's own.
      said.map((each) => `- ${line(each.line).replace(/^\[[ xX]\] /, "")}`),
    ),
    ...section(OWN_HEADINGS.files, [
      ...files.slice(0, FILES_NAMED).map((path) => `- \`${path}\``),
      ...(more > 0 ? [`- and ${more} more`] : []),
    ]),
  ]
    .join("\n")
    .trimEnd()
}

/** The agent's text stays word for word above QualityLayer's part. */
export async function writeBuild(ctx: Ctx, task: Task): Promise<void> {
  const part = await buildPart(ctx, task)
  const path = taskDocPath(task, "implement")
  // Read last, so a task ticked while the records were read stays ticked.
  const before = (await ctx.fs.exists(path)) ? await ctx.fs.readFile(path) : ""
  const agents = agentsPart(before).trim() || `# ${task.title} · the build`
  const text = `${agents}\n\n${part}\n`
  if (text !== before) await ctx.fs.writeFile(path, text)
}
