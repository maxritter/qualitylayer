// Verify's code-health lane: Qlty findings the change added or worsened against its base. Those fail
// Verify; old debt in a touched file is only counted. Where Qlty cannot run (not installed, slow,
// broken), the lane says it was not checked and why, and Verify's result does not depend on it.

import { basename, join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { checkIntroduced, type HealthCheck, revisionBase } from "./code-quality/introduced.ts"
import type { HealthChange } from "./code-quality/introduced-match.ts"
import { MAX_FILE_BYTES } from "./code-quality/project-config.ts"
import { qualityToolPath } from "./code-quality/setup.ts"
import type { SecondFiles } from "./git/second-code.ts"
import type { WorkingTreeDiffSummary } from "./git/verify-range.ts"

type IntroducedFinding = {
  id: string
  path: string
  line: number
  rule: string
  message: string
  change: "new" | "worsened"
  from?: number
}

export type CodeHealthLane = {
  /** `not_needed`: no source Qlty reads; `off`: turned off for the project or this run. */
  state: "clean" | "findings" | "not_needed" | "not_checked" | "off"
  /** Every finding in the changed files, old debt included. */
  findings: number
  /** Findings the change added or worsened: each one fails Verify until it is fixed. */
  introduced: IntroducedFinding[]
  /** Introduced findings an acknowledgment clears; the reviewer checks each reason. */
  acknowledged: (IntroducedFinding & { kind: string; reason: string })[]
  reason?: string
}

/** What the reply and the record say when Qlty did not check the change; null when it did. */
export const codeHealthNotChecked = (lane: CodeHealthLane): string | null =>
  lane.state === "not_checked" ? `Code health was not checked: ${lane.reason ?? "unknown"}.` : null

const WAIT_FOR_SCAN_MS = 20_000
const TIMEOUT_MS = 30_000

const STATES: Partial<Record<HealthCheck["status"], CodeHealthLane["state"]>> = {
  complete: "clean",
  no_files: "not_needed",
  disabled: "off",
}

export const codeHealthLane = (
  state: CodeHealthLane["state"],
  reason?: string,
): CodeHealthLane => ({
  state,
  findings: 0,
  introduced: [],
  acknowledged: [],
  ...(reason ? { reason } : {}),
})

function introducedFinding({ finding, kind, from }: HealthChange): IntroducedFinding {
  const { id, path, line, rule, message } = finding
  return { id, path, line, rule, message, change: kind, ...(from === undefined ? {} : { from }) }
}

/** The change's plain files that Qlty can read, and those that are gone. */
async function changedFiles(ctx: Ctx, root: string, all: readonly string[]) {
  const present: string[] = []
  const gone: string[] = []
  for (const path of all) {
    const entry = await ctx.fs.lstat?.(join(root, path))
    if (!entry) gone.push(path)
    else if (entry.kind === "file") {
      const size = (await ctx.fs.stat?.(join(root, path)))?.size ?? 0
      if (size <= MAX_FILE_BYTES) present.push(path)
    }
  }
  return { present, gone }
}

/** The revision the diff starts at: where the change left its base. */
async function diffStart(ctx: Ctx, root: string, base: string | null): Promise<string> {
  if (!base) return "HEAD"
  const merged = await ctx.git.run(root, ["merge-base", base, "HEAD"])
  return merged.code === 0 && merged.stdout.trim() !== "" ? merged.stdout.trim() : base
}

const WORST: CodeHealthLane["state"][] = ["findings", "not_checked", "clean", "not_needed", "off"]

/** Code health of the change here and in the Plan's other repositories, whose files lead with their folder. */
export async function codeHealthEverywhere(
  ctx: Ctx,
  root: string,
  diff: Pick<WorkingTreeDiffSummary, "base" | "allFiles">,
  second: readonly SecondFiles[],
): Promise<CodeHealthLane> {
  let all = await runCodeHealth(ctx, root, diff)
  for (const { root: other, base, files } of second) {
    // Qlty reads the project of the folder it is asked in.
    const at = { ...ctx, env: { ...ctx.env, cwd: () => other } }
    const there = await runCodeHealth(at, other, { base, allFiles: files })
    const named = <T extends IntroducedFinding>(row: T): T => ({
      ...row,
      path: `${basename(other)}/${row.path}`,
    })
    const reason = all.reason ?? there.reason
    all = {
      state: WORST.find((state) => [all.state, there.state].includes(state)) ?? all.state,
      findings: all.findings + there.findings,
      introduced: [...all.introduced, ...there.introduced.map(named)],
      acknowledged: [...all.acknowledged, ...there.acknowledged.map(named)],
      ...(reason ? { reason } : {}),
    }
  }
  return all
}

async function runCodeHealth(
  ctx: Ctx,
  root: string,
  diff: Pick<WorkingTreeDiffSummary, "base" | "allFiles">,
): Promise<CodeHealthLane> {
  if (diff.allFiles.length === 0) return codeHealthLane("not_needed")
  if (qualityToolPath(ctx) === null)
    return codeHealthLane("not_checked", "Qlty has no build for this platform")
  try {
    const { present, gone } = await changedFiles(ctx, root, diff.allFiles)
    if (present.length === 0) return codeHealthLane("not_needed")
    const start = await diffStart(ctx, root, diff.base)
    const check = await checkIntroduced(ctx, {
      paths: present,
      extraBasePaths: gone,
      base: (path) => revisionBase(ctx, root, { revision: start, path, timeoutMs: TIMEOUT_MS }),
      timeoutMs: TIMEOUT_MS,
      baseTimeoutMs: TIMEOUT_MS,
      lockWaitMs: WAIT_FOR_SCAN_MS,
    })
    return {
      ...codeHealthLane(
        check.introduced.length > 0 ? "findings" : (STATES[check.status] ?? "not_checked"),
        STATES[check.status] ? undefined : (check.reason ?? check.status),
      ),
      findings: check.report.findings.length,
      introduced: check.introduced.map(introducedFinding),
      acknowledged: check.cleared.map((change) => ({
        ...introducedFinding(change),
        kind: change.finding.acknowledgment?.kind ?? "",
        reason: change.finding.acknowledgment?.reason ?? "",
      })),
    }
  } catch (cause) {
    return codeHealthLane("not_checked", cause instanceof Error ? cause.message : String(cause))
  }
}
