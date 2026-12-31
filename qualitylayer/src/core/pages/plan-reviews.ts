// Who read the Plan and what came of it: its own review (reviews/plan.md) and the design review of its
// pages (reviews/artifact-<name>.md).

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { modelName } from "../agents/model-values.ts"
import { REVIEWS_DIR } from "../docs/names.ts"
import { readRun, reasonOf, reviewFile } from "../review/cross.ts"
import { unreadOf } from "../review/panel.ts"
import { planReviewCoverage } from "../review/plan-input.ts"
import { reviewFindings } from "../task/items.ts"
import type { Task } from "../task/store.ts"

/** A task's Plan review as its document names it: who read it, how it ended, what it found. */
export type PlanReviewState = {
  /** "Second opinion · Codex, GPT-6.1 Sol", or "Plan review · Sonnet 5.6 (no second vendor installed)". */
  label: string
  state: "running" | "done" | "failed" | "timed_out"
  /** Who was named to read the Plan and did not, each with the reason. */
  without?: string[]
  /** The Plan changed after this review read it. */
  earlier?: true
  /** When it failed: why, in plain words. */
  reason?: string
  /** `APPROVE`, `REVISE: 2 items` or `BLOCK: …`, once it answered. */
  verdict: string | null
  /** A panel while it runs: the round it is in (1 reads the Plan, 2 answers the others' findings). */
  round?: 1 | 2
  findings: {
    what: string
    /** A panel's backing of the finding, as its review file says it (`all` and "Codex, Grok, Pi"). */
    panel?: { backing: "all" | "split" | "one"; who: string }
    stance?: "taken" | "kept" | "ask"
    answer?: string
  }[]
}

/** What the fresh checks of a task's Plan artifacts found: all their findings, and how many the planner took or kept. */
export type DesignReviewState = { findings: number; fixed: number; kept: number }

const read = async (ctx: Ctx, path: string) =>
  (await ctx.fs.exists(path)) ? await ctx.fs.readFile(path) : ""

type PlanRun = NonNullable<Awaited<ReturnType<typeof readRun>>>

function planReviewLabel(run: PlanRun): string {
  // A panel names the reviewers whose review stands; one that did not answer is not named here
  // (the review file says so).
  const standing = run.panel?.members.filter((m) => m.round1 === "running" || m.round1 === "done")
  if (standing !== undefined) {
    // Nobody answered: the label names no one, and ends without a dangling separator.
    return ["Review panel", standing.map((m) => m.name).join(", ")].filter(Boolean).join(" · ")
  }
  if (run.kind === "sonnet") return `Plan review · ${run.name} (fresh session)`
  const base = `Second opinion · ${run.name}, ${modelName(run.by, run.model)}`
  return run.kind === "same-family" ? `${base} (no other maker's model available)` : base
}

function planReviewFindings(done: boolean, text: string): PlanReviewState["findings"] {
  if (!done) return []
  return reviewFindings(text).map((f) => ({
    what: f.what,
    ...(f.panel !== undefined ? { panel: f.panel } : {}),
    ...(f.stance !== undefined ? { stance: f.stance } : {}),
    ...(f.answer !== undefined ? { answer: f.answer } : {}),
  }))
}

/** The Plan's review as the document names it; undefined while none has started. */
export async function planReviewState(ctx: Ctx, task: Task): Promise<PlanReviewState | undefined> {
  const run = await readRun(ctx, task, "plan")
  if (run === null) return undefined
  const text = await read(ctx, reviewFile(task, "plan"))
  const done = run.state === "done"
  const verdict = done
    ? (text.match(/^(APPROVE|REVISE[^\n]*|BLOCK[^\n]*)/m)?.[1]?.trim() ?? null)
    : null
  const without = [...(run.without ?? []), ...unreadOf(run.panel?.members ?? [])]
  return {
    label: planReviewLabel(run),
    state: run.state,
    ...(without.length > 0 ? { without } : {}),
    ...((await planReviewCoverage(ctx, task, run)) === "earlier" ? { earlier: true as const } : {}),
    ...(run.state === "failed" ? { reason: reasonOf(run) } : {}),
    verdict,
    ...(run.state === "running" && run.panel !== undefined ? { round: run.panel.round } : {}),
    findings: planReviewFindings(done, text),
  }
}

/**
 * The design review of the Plan's artifacts: every finding the reports of the fresh checks hold, and
 * what the planner answered. Undefined while no report stands.
 */
export async function designReviewState(
  ctx: Ctx,
  task: Task,
): Promise<DesignReviewState | undefined> {
  const folder = join(task.dir, REVIEWS_DIR)
  if (!(await ctx.fs.exists(folder))) return undefined
  const reports = (await ctx.fs.readdir(folder)).filter((file) =>
    /^artifact-[a-z0-9-]+\.md$/.test(file),
  )
  if (reports.length === 0) return undefined
  const findings = (
    await Promise.all(
      reports.map(async (file) => reviewFindings(await ctx.fs.readFile(join(folder, file)))),
    )
  ).flat()
  const stanced = (stance: "taken" | "kept") => findings.filter((f) => f.stance === stance).length
  return { findings: findings.length, fixed: stanced("taken"), kept: stanced("kept") }
}
