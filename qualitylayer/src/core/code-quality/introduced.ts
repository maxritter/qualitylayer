// What a change added to code health: Qlty on the changed files, and on the same files as they were.

import { extname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { WorkflowStateBusy } from "../lock-busy.ts"
import type { Deadline } from "./deadline.ts"
import { runQuality } from "./engine.ts"
import type { BaseEntry } from "./hook-base.ts"
import { type HealthChange, introducedBetween, type Row } from "./introduced-match.ts"
import {
  checkProjectQuality,
  type QualityOptions,
  type QualityProjectReport,
  qualityProject,
  type ReviewedFinding,
} from "./project.ts"
import { analysisConfig, digest } from "./project-config.ts"
import { SCAN_BUSY } from "./project-review.ts"
import { createAnalysisSnapshot, toolEnvironment } from "./project-snapshot.ts"
import { qualityToolPath } from "./setup.ts"

/** An acknowledgment that clears a new finding: a Qlty misreading, or debt the person accepted. */
export const clearsNewFinding = (finding: ReviewedFinding): boolean =>
  finding.state === "acknowledged" &&
  (finding.acknowledgment?.kind === "false-positive" ||
    finding.acknowledgment?.kind === "accepted-debt")

export type HealthCheck = {
  status: QualityProjectReport["status"]
  reason?: string
  report: QualityProjectReport
  /** New or worse findings no acknowledgment clears. */
  introduced: HealthChange[]
  /** New or worse findings a false-positive or person-accepted acknowledgment clears. */
  cleared: HealthChange[]
}

/**
 * A file as `revision` has it. Git that could not answer (killed at `timeoutMs`, not started)
 * throws: an unread base must never make old findings look new.
 */
export async function revisionBase(
  ctx: Ctx,
  root: string,
  at: { revision: string; path: string; timeoutMs: number },
): Promise<BaseEntry> {
  const args = ["cat-file", "--filters", `${at.revision}:${at.path}`]
  const read = await ctx.git.run(root, args, { timeoutMs: at.timeoutMs })
  if (read.code === 0) return { text: read.stdout }
  if (read.code === 128) return { none: true }
  throw new Error(`git could not read ${at.path} at ${at.revision}: ${read.stderr || read.code}`)
}

/** The revision a change starts at: where it left its base. */
export async function diffStart(ctx: Ctx, root: string, base: string | null): Promise<string> {
  if (!base) return "HEAD"
  const merged = await ctx.git.run(root, ["merge-base", base, "HEAD"])
  return merged.code === 0 && merged.stdout.trim() !== "" ? merged.stdout.trim() : base
}

/** Base files read side by side; each may be a git process. */
const BASE_READS = 16

type Dependencies = { binary?: string; run?: typeof runQuality }

async function baseFindings(
  ctx: Ctx,
  texts: Map<string, string>,
  {
    timeoutMs,
    lockWaitMs,
    deadline,
  }: { timeoutMs: number; lockWaitMs: number; deadline?: Deadline },
  dependencies: Dependencies,
): Promise<{ findings: Row[] } | { reason: string }> {
  if (texts.size === 0) return { findings: [] }
  const project = await qualityProject(ctx)
  const binary = dependencies.binary ?? qualityToolPath(ctx)
  if (!project || !binary)
    return { reason: "Qlty is not installed; run qualitylayer quality setup" }
  const sources = new Map(
    [...texts].map(([path, text]) => [path, { text, sha256: digest(text) }] as const),
  )
  const files = [...sources.keys()].sort((a, b) => a.localeCompare(b))
  const check = async () => {
    const config = await analysisConfig(ctx, project.root)
    const snapshot = await createAnalysisSnapshot(ctx, project, sources, config, deadline)
    try {
      return await (dependencies.run ?? runQuality)({
        binary,
        root: snapshot,
        files: files.length > 200 ? ["."] : files,
        mode: "structure",
        timeoutMs: deadline?.within(timeoutMs) ?? timeoutMs,
        env: toolEnvironment(ctx),
      })
    } finally {
      await ctx.fs.remove(snapshot)
    }
  }
  try {
    // Another scan of this project removes the snapshots it finds: hold its lock.
    const result = await ctx.fs.withLock(join(project.folder, ".scan.lock"), check, {
      waitMs: lockWaitMs,
      label: "Code-quality analysis",
    })
    return result.status === "complete"
      ? { findings: result.findings }
      : { reason: `the code before the change was not checked: ${result.reason}` }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    const why = error instanceof WorkflowStateBusy ? SCAN_BUSY : text
    return { reason: `the code before the change was not checked: ${why}` }
  }
}

async function baseTexts(
  wanted: readonly string[],
  base: (path: string) => Promise<BaseEntry>,
): Promise<Map<string, string>> {
  const texts = new Map<string, string>()
  for (let at = 0; at < wanted.length; at += BASE_READS) {
    const paths = wanted.slice(at, at + BASE_READS)
    const entries = await Promise.all(paths.map((path) => base(path)))
    entries.forEach((entry, index) => {
      if ("text" in entry) texts.set(paths[index] as string, entry.text)
    })
  }
  return texts
}

/** Extra base files count only when the check reads their kind of file. */
function basePaths(files: readonly string[], extra: readonly string[]): string[] {
  const kinds = new Set(files.map((path) => extname(path)))
  return [...new Set([...files, ...extra.filter((path) => kinds.has(extname(path)))])]
}

/**
 * Checks `paths` and, when they have findings, the same files as they were before (`base` says
 * `none` for a file that did not exist). `extraBasePaths` adds files that are gone now, so a
 * function moved out of them is matched.
 */
export async function checkIntroduced(
  ctx: Ctx,
  options: Pick<
    QualityOptions,
    "paths" | "timeoutMs" | "limitFiles" | "lockWaitMs" | "deadline"
  > & {
    base: (path: string) => Promise<BaseEntry>
    extraBasePaths?: readonly string[]
    baseTimeoutMs?: number
  },
  dependencies: Dependencies = {},
): Promise<HealthCheck> {
  const report = await checkProjectQuality(
    ctx,
    {
      paths: options.paths,
      mode: "structure",
      timeoutMs: options.timeoutMs,
      limitFiles: options.limitFiles,
      lockWaitMs: options.lockWaitMs,
      deadline: options.deadline,
      skipBase: true,
    },
    dependencies,
  )
  const empty = { report, introduced: [], cleared: [] }
  if (report.status !== "complete")
    return { ...empty, status: report.status, ...(report.reason ? { reason: report.reason } : {}) }
  if (report.findings.length === 0) return { ...empty, status: "complete" }
  const wanted = basePaths(report.files, options.extraBasePaths ?? [])
  const texts = await baseTexts(wanted, options.base).catch((error: unknown) => String(error))
  if (typeof texts === "string") return { ...empty, status: "incomplete", reason: texts }
  const limits = {
    timeoutMs: options.baseTimeoutMs ?? 15_000,
    lockWaitMs: options.lockWaitMs ?? 0,
    deadline: options.deadline,
  }
  const base = await baseFindings(ctx, texts, limits, dependencies)
  if ("reason" in base) return { ...empty, status: "incomplete", reason: base.reason }
  const changes = introducedBetween(report.findings, base.findings)
  return {
    ...empty,
    status: "complete",
    introduced: changes.filter((change) => !clearsNewFinding(change.finding)),
    cleared: changes.filter((change) => clearsNewFinding(change.finding)),
  }
}

/** One line per change for the agent: where, what, and what it was before. */
export function changeLine(change: HealthChange): string {
  const { finding } = change
  const was = change.kind === "worsened" ? `, was ${change.from ?? "lower"}` : ", new"
  return `${finding.path}:${finding.line} ${finding.message}${was} (${finding.id})`
}
