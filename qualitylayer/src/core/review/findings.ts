// What the agents found in the change, on the lines it is about, for the Review workspace's threads.
// The Security review cites `path:line`; the Second opinion and a reviewer asked from the workspace
// do too where they can. A finding that names no line of a changed file stays where it is today, on
// the Review page. Each says how it was settled: fixed by the fix helper, kept by the build against
// its reviewer (a disagreement), open, or noted without stopping anything; and what the person did with
// it: made it their change request, or dismissed it with a reason, which becomes a project lesson.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  QlCheckFinding,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { verifyLogPath } from "../docs/build-log.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { recordedChecks } from "../factory-runtime/recorded-checks.ts"
import { parseQualityPass } from "../polish.ts"
import { reviewFindings } from "../task/items.ts"
import type { Task } from "../task/store.ts"
import { reviewFile } from "./cross.ts"

/** `noted`: reported below what blocks, so nobody has to act on it. */
export type FindingState = "fixed" | "kept" | "open" | "noted"

export type FindingDisposition = {
  kind: "adopted" | "dismissed"
  /** Why it is not a problem: saved as a project lesson. */
  reason?: string
  at: number
}

export type LineFinding = {
  /** Stable across reads: the source and the reviewer's own number. */
  id: string
  /** Who found it, in the words the thread shows: "Security review", "Second opinion · Codex". */
  by: string
  file: string
  line: number
  what: string
  state: FindingState
  /** The build's reason for keeping it, when it kept it. */
  reason?: string
  disposition?: FindingDisposition
}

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

/** A file and line the text cites, as one of the changed files: `src/a.ts:12`, `a.ts#L12`, `a.ts line 12`. */
export function anchorIn(
  text: string,
  files: readonly string[],
): { file: string; line: number } | null {
  const cited = /(?<![\w@./-])([\w@./-]+\.[A-Za-z0-9]+)(?::(\d+)|#L(\d+)|,? line (\d+))/g
  for (const m of text.matchAll(cited)) {
    const path = (m[1] as string).replace(/^\.\//, "")
    const line = Number(m[2] ?? m[3] ?? m[4])
    const file = files.find((f) => f === path || f.endsWith(`/${path}`))
    if (file !== undefined && line > 0) return { file, line }
  }
  return null
}

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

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

/** One finding of a check through its rounds: as it was last named, and the record that named it. */
type Followed = { id: string; label: string; check: string } & Named
type Named = { finding: QlCheckFinding; record: ComponentCheckRecord }

const sameWords = (a: QlCheckFinding, b: QlCheckFinding): boolean =>
  a.file === b.file && a.message === b.message

/**
 * What each check and review reported on lines, through all rounds. A finding is known by its words and
 * its line, or, where its line moved since the round before, by its words: a reviewer numbers its
 * findings anew each round.
 */
function followed(run: ResolvedFactoryRun): (Followed & { latest: boolean })[] {
  const all: Followed[] = []
  const last = new Map<string, ComponentCheckRecord>()
  for (const { record, check, label = record.stepId } of recordedChecks(run)) {
    if (record.outcome === "not-needed" || record.outcome === "unavailable") continue
    const before = last.get(check)
    last.set(check, record)
    const take = (finding: QlCheckFinding, moved: boolean): boolean => {
      const known = all.find(
        (each) =>
          each.check === check &&
          sameWords(each.finding, finding) &&
          (moved ? each.record === before : each.finding.startLine === finding.startLine),
      )
      if (known) Object.assign(known, { finding, record })
      return known !== undefined
    }
    for (const finding of record.findings.filter((each) => !take(each, false))) {
      if (take(finding, true)) continue
      const { file, message, startLine } = finding
      let id = JSON.stringify([check, file, message, startLine])
      // The one first named on this line moved on, and another came in its place.
      while (all.some((each) => each.id === id)) id += "+"
      all.push({ id, label, check, finding, record })
    }
  }
  return all.map((each) => ({ ...each, latest: last.get(each.check) === each.record }))
}

/** What the factory's own checks and reviews found: open while it blocks, fixed once a later run is without it. */
export function stageFindings(run: ResolvedFactoryRun, files: readonly string[]): LineFinding[] {
  return followed(run).flatMap(({ id, label, finding, record, latest }): LineFinding[] => {
    const { file: named, startLine: line } = finding
    const file = named ? files.find((f) => f === named || f.endsWith(`/${named}`)) : undefined
    if (!file || !line) return []
    const blocked = record.outcome === "failed"
    // Something small that a later run no longer names was never waited for: it needs no "fixed".
    if (!latest && !blocked) return []
    return [
      {
        id: `stage:${createHash("sha256").update(id).digest("hex").slice(0, 16)}`,
        by: label,
        file,
        line,
        what: clip(finding.message, 300),
        state: latest ? (blocked ? "open" : "noted") : "fixed",
      },
    ]
  })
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
