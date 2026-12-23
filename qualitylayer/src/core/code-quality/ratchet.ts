// The code-health ratchet: the whole repository's Qlty findings per rule against a committed
// baseline that only moves down. It counts; the turn-end check and Verify name what a change added.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { byCode } from "../code-order.ts"
import { runQuality } from "./engine.ts"
import { qualityProject } from "./project.ts"
import { captureSources, projectInventory } from "./project-capture.ts"
import { analysisConfig, readJson } from "./project-config.ts"
import { createAnalysisSnapshot, toolEnvironment } from "./project-snapshot.ts"
import { qualityToolPath } from "./setup.ts"

export const RATCHET_FILE = ".qualitylayer/quality-baseline.json"
const UPDATE = "qualitylayer quality check --ratchet --update"
const MAX_RATCHET_FILES = 20_000

type Counts = Record<string, number>
type Baseline = { schema: 1; qlty: string; rules: Counts }

export type RatchetChange = { rule: string; baseline: number; now: number }
export type RatchetReport = {
  status: "held" | "grew" | "no_baseline"
  baseline: string
  files: number
  total: number
  rules: Counts
  grew: RatchetChange[]
  shrank: RatchetChange[]
  /** The baseline file was written. */
  updated: boolean
  message: string
}

const sum = (counts: Counts) => Object.values(counts).reduce((total, count) => total + count, 0)

export function compareCounts(
  baseline: Counts,
  now: Counts,
): Pick<RatchetReport, "grew" | "shrank"> {
  const rules = [...new Set([...Object.keys(baseline), ...Object.keys(now)])].sort(byCode)
  const changes = rules.map((rule) => ({
    rule,
    baseline: baseline[rule] ?? 0,
    now: now[rule] ?? 0,
  }))
  return {
    grew: changes.filter((change) => change.now > change.baseline),
    shrank: changes.filter((change) => change.now < change.baseline),
  }
}

async function readBaseline(ctx: Ctx, path: string): Promise<Baseline | null> {
  if (!(await ctx.fs.exists(path))) return null
  const saved = await readJson<Baseline>(ctx, path)
  const valid =
    saved?.schema === 1 &&
    typeof saved.rules === "object" &&
    saved.rules !== null &&
    Object.values(saved.rules).every((count) => Number.isSafeInteger(count) && count >= 0)
  if (!valid) throw new Error(`${RATCHET_FILE} is not a code-health baseline; restore it from Git`)
  return saved
}

async function countFindings(
  ctx: Ctx,
  dependencies: { binary?: string; run?: typeof runQuality },
): Promise<{ root: string; files: number; rules: Counts; version: string }> {
  const project = await qualityProject(ctx)
  if (!project) throw new Error("Run this command inside a Git repository")
  const binary = dependencies.binary ?? qualityToolPath(ctx)
  if (!binary || !(await ctx.fs.exists(binary)))
    throw new Error("Qlty is not installed; run qualitylayer quality setup")
  const config = await analysisConfig(ctx, project.root)
  const inventory = await projectInventory(ctx, project.root)
  const sources = await captureSources(
    ctx,
    project.root,
    { paths: ["."], inventory },
    { mode: "duplication", limit: MAX_RATCHET_FILES, config },
  )
  if (sources.size === 0) return { root: project.root, files: 0, rules: {}, version: "" }
  const snapshot = await createAnalysisSnapshot(ctx, project, sources, config)
  try {
    const result = await (dependencies.run ?? runQuality)({
      binary,
      root: snapshot,
      files: ["."],
      mode: "duplication",
      timeoutMs: 120_000,
      env: toolEnvironment(ctx),
    })
    if (result.status !== "complete") throw new Error(`Qlty did not complete: ${result.reason}`)
    const rules: Counts = {}
    for (const { rule } of result.findings) rules[rule] = (rules[rule] ?? 0) + 1
    return { root: project.root, files: sources.size, rules, version: result.version ?? "" }
  } finally {
    await ctx.fs.remove(snapshot)
  }
}

const changeText = ({ rule, baseline, now }: RatchetChange) => `${rule} ${baseline} → ${now}`

/**
 * Compares the repository with its baseline. `update` writes the baseline when no rule grew, so it
 * only moves down; the first baseline, and one another Qlty version counted, are written as counted.
 */
export async function runRatchet(
  ctx: Ctx,
  options: { update?: boolean } = {},
  dependencies: { binary?: string; run?: typeof runQuality } = {},
): Promise<RatchetReport> {
  const { root, files, rules, version } = await countFindings(ctx, dependencies)
  const path = join(root, RATCHET_FILE)
  const saved = await readBaseline(ctx, path)
  const { grew, shrank } = compareCounts(saved?.rules ?? {}, rules)
  const recount = saved !== null && version !== "" && saved.qlty !== version
  const mayWrite = saved === null || recount || (grew.length === 0 && shrank.length > 0)
  const updated = options.update === true && mayWrite
  if (updated) {
    const sorted = Object.fromEntries(Object.entries(rules).sort(([a], [b]) => a.localeCompare(b)))
    const baseline: Baseline = { schema: 1, qlty: version, rules: sorted }
    await ctx.fs.mkdir(join(root, ".qualitylayer"))
    await ctx.fs.atomicWrite(path, `${JSON.stringify(baseline, null, 2)}\n`)
  }
  const report = {
    baseline: RATCHET_FILE,
    files,
    total: sum(rules),
    rules,
    grew: saved === null || updated ? [] : grew,
    shrank: saved === null ? [] : shrank,
    updated,
  }
  if (updated)
    return {
      ...report,
      status: "held",
      message: `Wrote ${RATCHET_FILE}: ${report.total} findings. Commit it.`,
    }
  if (saved === null)
    return {
      ...report,
      status: "no_baseline",
      message: `No baseline yet: ${report.total} findings now. Create it with \`${UPDATE}\` and commit ${RATCHET_FILE}.`,
    }
  if (grew.length > 0) {
    const cause = recount
      ? ` Qlty changed from ${saved.qlty} to ${version}: count again with \`${UPDATE}\`.`
      : " Fix what was added: `qualitylayer quality check --since <rev>` names it."
    return {
      ...report,
      status: "grew",
      message: `Code-health findings grew: ${grew.map(changeText).join(", ")}.${cause}`,
    }
  }
  const lower = shrank.length > 0 ? ` Lower the baseline with \`${UPDATE}\`.` : ""
  return {
    ...report,
    status: "held",
    message: `Code health held: ${report.total} findings, baseline ${sum(saved.rules)}.${lower}`,
  }
}
