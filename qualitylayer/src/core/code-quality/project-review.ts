// Finding state classification and concise summaries for project quality checks.

import type { Ctx } from "../../ctx.ts"
import type { runQuality } from "./engine.ts"
import type { QualityMode, ReviewedFinding } from "./project.ts"
import type { CapturedSource } from "./project-capture.ts"
import { type AnalysisConfig, type Controls, digest, type Stored } from "./project-config.ts"
import { buildReviewedFindings, FILE_LEVEL_RULES, type Finding } from "./project-findings.ts"
import { createAnalysisSnapshot, toolEnvironment } from "./project-snapshot.ts"

export { buildReviewedFindings } from "./project-findings.ts"

/** The reason of a scan that found another scan holding the lock; the hook queue tries the file again on its next edit. */
export const SCAN_BUSY = "another code-health scan is running; it runs again after your next edit"

export function applyReviews(
  findings: ReviewedFinding[],
  mode: QualityMode,
  savedControls: Controls,
): ReviewedFinding[] {
  return findings.map((finding) => {
    const ack = mode === "lint" ? undefined : savedControls.acknowledgments[finding.id]
    const matches =
      ack?.sourceHash === finding.sourceHash &&
      (finding.actual === undefined || (ack.actual !== null && finding.actual <= ack.actual))
    return matches && ack
      ? {
          ...finding,
          state: "acknowledged" as const,
          acknowledgment: {
            reason: ack.reason,
            at: ack.at,
            ...(ack.kind ? { kind: ack.kind } : {}),
          },
        }
      : {
          ...finding,
          state: finding.state === "acknowledged" ? ("known" as const) : finding.state,
          acknowledgment: undefined,
        }
  })
}

function unbaselinedPaths(
  mode: QualityMode,
  findings: readonly Finding[],
  previous: Stored | null,
  since?: string,
): string[] {
  if (mode !== "structure") return []
  // When --since is specified or no prior report exists (e.g. a fresh worktree), baseline every
  // file that has findings so untouched pre-existing functions are not marked "new".
  if (since !== undefined || previous === null) {
    return [...new Set(findings.map((row) => row.path))].sort((a, b) => a.localeCompare(b))
  }
  const seen = new Set(
    previous.report.findings.filter((row) => FILE_LEVEL_RULES.has(row.rule)).map((row) => row.path),
  )
  return [
    ...new Set(
      findings
        .filter((row) => FILE_LEVEL_RULES.has(row.rule) && !seen.has(row.path))
        .map((row) => row.path),
    ),
  ].sort((a, b) => a.localeCompare(b))
}

async function resolveGitBaseRef(
  ctx: Ctx,
  root: string,
  since?: string,
): Promise<{ ref: string; label: string }> {
  if (since === undefined) return { ref: "HEAD", label: "head" }
  const merged = await ctx.git.run(root, ["merge-base", since, "HEAD"])
  const ref = merged.code === 0 && merged.stdout.trim() !== "" ? merged.stdout.trim() : since
  return { ref, label: `since:${since}` }
}

export async function baseFileComplexityFindings(
  input: {
    ctx: Ctx
    project: { root: string; id: string; folder: string }
    mode: QualityMode
    binary: string
    timeoutMs?: number
    since?: string
    run: typeof runQuality
  },
  config: AnalysisConfig,
  findings: readonly Finding[],
  previous: Stored | null,
  meta?: { configurationHash: string; analyzer: string },
): Promise<{
  findings: { id?: string; rule: string; path: string; actual?: number }[]
  baseline: string
}> {
  const paths = unbaselinedPaths(input.mode, findings, previous, input.since)
  if (!paths.length) {
    return { findings: [], baseline: previous ? "previous" : "none" }
  }
  const { ref, label } = await resolveGitBaseRef(input.ctx, input.project.root, input.since)
  const baseSources = new Map<string, CapturedSource>()
  for (const path of paths) {
    const gitRead = await input.ctx.git.run(input.project.root, [
      "cat-file",
      "--filters",
      `${ref}:${path}`,
    ])
    if (gitRead.code === 0 && gitRead.stdout.length > 0)
      baseSources.set(path, { text: gitRead.stdout, sha256: digest(gitRead.stdout) })
  }
  if (!baseSources.size) {
    return { findings: [], baseline: previous ? "previous" : "none" }
  }
  const baseFiles = [...baseSources.keys()].sort((a, b) => a.localeCompare(b))
  const baseSnapshot = await createAnalysisSnapshot(input.ctx, input.project, baseSources, config)
  try {
    const baseResult = await input.run({
      binary: input.binary,
      root: baseSnapshot,
      files: baseFiles,
      mode: "structure",
      timeoutMs: Math.min(input.timeoutMs ?? 15_000, 15_000),
      env: toolEnvironment(input.ctx),
    })
    if (baseResult.status !== "complete") {
      return { findings: [], baseline: previous ? "previous" : "none" }
    }
    if (!meta) return { findings: baseResult.findings, baseline: label }
    const reviewed = buildReviewedFindings(baseResult.findings, baseSources, null, meta)
    return { findings: reviewed, baseline: label }
  } finally {
    await input.ctx.fs.remove(baseSnapshot)
  }
}

function isPrintableChar(code: number): boolean {
  if (code === 9 || code === 10) return true
  return code >= 32 && (code < 127 || code > 159)
}

/** Text an agent reads from a hook: printable, and at most `limit` bytes. */
export function boundedText(text: string, limit = 1200): string {
  let result = ""
  let bytes = 0
  for (const character of text) {
    const clean = isPrintableChar(character.charCodeAt(0)) ? character : " "
    const next = Buffer.byteLength(clean)
    if (bytes + next > limit) break
    result += clean
    bytes += next
  }
  return result
}
