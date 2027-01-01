// 02-implement.md: the slices the agent keeps there, word for word, and below them what the agent said while
// it built, from QualityLayer's records. The files it changed stand under Code.

import type { Ctx } from "../../ctx.ts"
import { agentsPart, OWN_HEADINGS, OWN_PART } from "../docs/slices.ts"
import { buildLines } from "../helpers-activity.ts"
import { type Task, taskDocPath } from "../task/store.ts"

/** One line of Markdown, whatever is quoted in it. */
export const line = (text: string): string => text.replace(/\s+/g, " ").trim()

export const section = (heading: string, lines: readonly string[]): string[] =>
  lines.length === 0 ? [] : [`## ${heading}`, "", ...lines, ""]

/** What QualityLayer adds to the file of the build. */
async function buildPart(ctx: Ctx, task: Task): Promise<string> {
  const said = (await buildLines(ctx, task)).map(
    // A line that starts like a task would read as one of the agent's own.
    (each) => `- ${line(each.line).replace(/^\[[ xX]\] /, "")}`,
  )
  return [OWN_PART, "", ...section(OWN_HEADINGS.said, said)].join("\n").trimEnd()
}

/** What the agent wrote, under the title QualityLayer gave the file where the agent gave none. */
function agentsText(before: string, title: string): string {
  const own = agentsPart(before)
  const text = own
    .split("\n")
    .filter((each) => each !== title)
    .join("\n")
    .trim()
  return text === "" || own.includes(title) ? `${title}\n\n${text}`.trim() : text
}

/** The agent's text stays word for word above QualityLayer's part. */
export async function writeBuild(ctx: Ctx, task: Task): Promise<void> {
  const part = await buildPart(ctx, task)
  const path = taskDocPath(task, "implement")
  // Read last, so a task ticked while the records were read stays ticked.
  const before = (await ctx.fs.exists(path)) ? await ctx.fs.readFile(path) : ""
  const agents = agentsText(before, `# ${task.title} · the build`)
  const text = `${agents}\n\n${part}\n`
  if (text !== before) await ctx.fs.writeFile(path, text)
}
