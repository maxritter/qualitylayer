// The words and the standing a publication starts from: the commit message drafted from the page the
// person approved, and whether a factory's own stage waits for the person to publish.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import { drawnLead, toldPage } from "../stop/lead.ts"
import { finalStop } from "../stop/stops.ts"
import { readmePath, type Task, taskDocPath, titleInFull } from "../task/store.ts"
import { headline, planSummary } from "./pr-text.ts"

const WIDTH = 72

/** Lines of at most 72 characters, as `git log` shows a message best; a list keeps its points. */
function wrapped(text: string): string {
  const points: string[][] = [[]]
  for (const line of text.trim().split("\n")) {
    if (/^\s*[-*] /.test(line)) points.push([])
    points.at(-1)?.push(line)
  }
  return points
    .filter((lines) => lines.length > 0)
    .map((lines) => wrappedPoint(lines.join(" ").trim()))
    .join("\n")
}

function wrappedPoint(text: string): string {
  const indent = /^[-*] /.test(text) ? "  " : ""
  const lines: string[] = [""]
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const last = lines.at(-1) ?? ""
    if (last !== "" && last.length + 1 + word.length > WIDTH) lines.push(`${indent}${word}`)
    else lines[lines.length - 1] = last === "" ? word : `${last} ${word}`
  }
  return lines.join("\n")
}

/** The task's name as a commit says it, never cut short. */
export async function publicTitle(ctx: Ctx, task: Task): Promise<string> {
  const request = parseDoc(await ctx.fs.readFile(readmePath(task)).catch(() => "")).frontmatter
    ?.request
  return typeof request === "string" ? titleInFull(task.title, request) : task.title
}

/** The title of its pull request: the headline of the result page, else the task's name. */
export async function requestTitle(ctx: Ctx, task: Task): Promise<string> {
  const stop = await finalStop(ctx, task)
  const page = stop === null ? null : await toldPage(ctx, task, stop)
  return (page ? headline(page) : null) ?? publicTitle(ctx, task)
}

/** What the change does in one paragraph, for a commit message and a ticket: its page's words or its Plan's. */
export const changeSummary = async (ctx: Ctx, task: Task): Promise<string> =>
  (await drawnLead(ctx, task)) ||
  planSummary(await ctx.fs.readFile(taskDocPath(task, "plan")).catch(() => ""))

/** The commit message the sheet offers: the task's title, then what the change does. */
export async function commitMessage(ctx: Ctx, task: Task): Promise<string> {
  const summary = await changeSummary(ctx, task)
  const title = await publicTitle(ctx, task)
  return summary === "" ? title : `${title}\n\n${wrapped(summary)}`
}

/** Whether the run waits on a publication the person decides next, everything before it settled. */
export function stagePublication(run: ResolvedFactoryRun | null): boolean {
  if (run?.status !== "waiting-human") return false
  const attempt = run.attempts.find((entry) => entry.attemptId === run.executingAttemptId)
  return attempt?.gates.find((gate) => gate.state === "pending")?.kind === "publish"
}
