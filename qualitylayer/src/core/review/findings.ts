// What the agents found in the change, on the lines it is about, for the Review workspace's threads.
// The Security review cites `path:line`; the Second opinion and a reviewer asked from the workspace
// do too where they can. A finding that names no line of a changed file stays where it is today, on
// the Review page. Each says how it was settled: fixed by the fix helper, kept by the build against
// its reviewer (a disagreement), open, or noted without stopping anything; and what the person did with
// it: made it their change request, or dismissed it with a reason, which becomes a project lesson.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { verifyLogPath } from "../docs/build-log.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { parseQualityPass } from "../polish.ts"
import { reviewFindings } from "../task/items.ts"
import type { Task } from "../task/store.ts"
import { reviewFile } from "./cross.ts"
import { anchorIn, clip, type FindingDisposition, type LineFinding } from "./line-finding.ts"
import { stageFindings } from "./stage-findings.ts"

export {
  anchorIn,
  type FindingDisposition,
  type LineFinding,
} from "./line-finding.ts"

/** One finding a reviewer asked from the workspace reported (review/another.ts). */
export type AskedFinding = { n: number; file: string; line: number; what: string }

/** A reviewer asked from the workspace: who, on what, how far, and what it found. */
export type AnotherRun = {
  id: string
  by: string
  model: string
  /** The file it was asked about; none for the whole change. */
  file?: string
  state: "running" | "done" | "failed"
  started: number
  ended?: number
  line?: string
  reason?: string
  pid?: number
  findings: AskedFinding[]
  /** What it said that stands on no line of the change, in its words, and why. */
  leftOut?: { what: string; why: string }[]
}

const dispositionsPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "finding-dispositions.json")
export const anotherRunsPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "another-reviews.json")

async function readJson<T>(ctx: Ctx, path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as T
  } catch {
    return fallback
  }
}

export const readAnotherRuns = (ctx: Ctx, task: Pick<Task, "runtimeDir">) =>
  readJson<AnotherRun[]>(ctx, anotherRunsPath(task), [])

/** The Security review's critical and high findings that name a line of a changed file. */
async function securityFindings(ctx: Ctx, task: Task, files: readonly string[]) {
  const log = await ctx.fs.readFile(verifyLogPath(task)).catch(() => "")
  const block = parseQualityPass(log).get("security")
  return (block?.items ?? []).flatMap((item): LineFinding[] => {
    if (item.severity !== "critical" && item.severity !== "high") return []
    const at = anchorIn(item.text, files)
    if (at === null) return []
    const what = item.text.split(" · ").find((part) => anchorIn(part, files) === null) ?? item.text
    return [
      {
        id: `security:${item.id}`,
        by: "Security review",
        ...at,
        what: clip(what.trim(), 300),
        state: item.ticked ? "fixed" : "open",
      },
    ]
  })
}

/** The Second opinion's findings on the change that name a line of a changed file. */
async function secondOpinionFindings(ctx: Ctx, task: Task, files: readonly string[]) {
  const text = await ctx.fs.readFile(reviewFile(task, "verify")).catch(() => "")
  if (text === "") return []
  const name = text.match(/^# Verification review by (.+?) \(/m)?.[1] ?? "another agent"
  return reviewFindings(text).flatMap((f, i): LineFinding[] => {
    const at = anchorIn(`${f.what} ${f.detail}`, files)
    if (at === null) return []
    return [
      {
        id: `second-opinion:${i + 1}`,
        by: `Second opinion · ${name}`,
        ...at,
        what: f.what,
        state: f.stance === "taken" ? "fixed" : f.stance === "kept" ? "kept" : "open",
        ...(f.stance === "kept" && f.answer !== undefined ? { reason: f.answer } : {}),
      },
    ]
  })
}

/** What reviewers asked from the workspace found. */
async function askedFindings(ctx: Ctx, task: Task): Promise<LineFinding[]> {
  return (await readAnotherRuns(ctx, task)).flatMap((run) =>
    run.findings.map((f) => ({
      id: `another:${run.id}:${f.n}`,
      by: `Another reviewer · ${run.by}`,
      file: f.file,
      line: f.line,
      what: f.what,
      state: "open" as const,
    })),
  )
}

/** Every finding on a line of the change, with what the person did with it. */
export async function lineFindings(
  ctx: Ctx,
  task: Task,
  files: readonly string[],
): Promise<LineFinding[]> {
  const dispositions = await readJson<Record<string, FindingDisposition>>(
    ctx,
    dispositionsPath(task),
    {},
  )
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  const found = [
    ...(await securityFindings(ctx, task, files)),
    ...(await secondOpinionFindings(ctx, task, files)),
    ...(await askedFindings(ctx, task)),
    ...(run === null ? [] : stageFindings(run, files)),
  ]
  return found.map((f) => {
    const disposition = dispositions[f.id]
    return disposition !== undefined ? { ...f, disposition } : f
  })
}

/** Record what the person did with a finding. */
export async function disposeFinding(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id: string,
  disposition: Omit<FindingDisposition, "at">,
): Promise<void> {
  await ctx.fs.withLock(`${dispositionsPath(task)}.lock`, async () => {
    const all = await readJson<Record<string, FindingDisposition>>(ctx, dispositionsPath(task), {})
    all[id] = { ...disposition, at: ctx.clock.now() }
    await ctx.fs.writeFile(dispositionsPath(task), `${JSON.stringify(all)}\n`)
  })
}
