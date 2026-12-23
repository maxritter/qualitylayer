import { join } from "node:path"
import { type Ctx, err, ok, type Result, type ValidationError } from "../../ctx.ts"
import { addedBlocks } from "../docs/added.ts"
import { parseDoc, patchFrontmatter } from "../docs/frontmatter.ts"
import { agentFileOf, folderDoc } from "../docs/names.ts"
import { allTasks, type Outline } from "../docs/outline.ts"
import { validateDoc } from "../docs/validate.ts"
import type { Task } from "../task/store.ts"
import { bindApprovedPage } from "./approved-page.ts"
import type { Baseline } from "./baseline.ts"
import { approvalFields, documentRevision, gateRevision, reviewTargets } from "./revision.ts"
import type { StaleStep } from "./stale-steps.ts"

export type Addition = { doc: string; text: string }

const agreedPath = (task: Task) => join(task.runtimeDir, "agreed-additions.json")

/** The approved Plan, when its recorded approval no longer describes it. */
export async function staleApprovals(ctx: Ctx, task: Task): Promise<string[]> {
  const stale: string[] = []
  for (const name of reviewTargets(folderDoc("plan"), task)) {
    const path = join(task.dir, name)
    if (!(await ctx.fs.exists(path))) continue
    const fm = parseDoc(await ctx.fs.readFile(path)).frontmatter
    if (fm?.approved !== true) continue
    if (fm.review_basis !== (await gateRevision(ctx, task, name))) stale.push(name)
  }
  return stale
}

export async function agreedAdditions(ctx: Ctx, task: Task): Promise<Addition[]> {
  try {
    return JSON.parse(await ctx.fs.readFile(agreedPath(task))) as Addition[]
  } catch {
    // None recorded yet.
    return []
  }
}

/** The `[!ADDED] build` blocks in the Plan no `plan amend --by user` recorded yet. */
export async function unagreedBuildAdditions(ctx: Ctx, task: Task): Promise<Addition[]> {
  const agreed = await agreedAdditions(ctx, task)
  const found: Addition[] = []
  for (const doc of reviewTargets(folderDoc("plan"), task)) {
    const path = join(task.dir, doc)
    if (!(await ctx.fs.exists(path))) continue
    for (const block of addedBlocks(parseDoc(await ctx.fs.readFile(path)).body)) {
      if (block.stage === "build" && !agreed.some((a) => a.doc === doc && a.text === block.text))
        found.push({ doc, text: block.text })
    }
  }
  return found
}

export async function recordAgreedAdditions(
  ctx: Ctx,
  task: Task,
  added: Addition[],
): Promise<void> {
  const agreed = await agreedAdditions(ctx, task)
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(agreedPath(task), `${JSON.stringify([...agreed, ...added])}\n`)
}

/**
 * The cards the build finished and the cards file shows open again: a box of a known card found
 * unticked in Verify, or on a shipped task, is one the build reopens, and the amendment records
 * it. A card the baseline did not know is an addition, not a reopened task.
 */
export function reopenedTasks(
  task: Task,
  cards: Outline,
  baseline: Baseline | null,
  afterApproval: boolean,
): string[] {
  if (!afterApproval && task.stage !== "verify") return []
  const known = baseline?.tasks ?? []
  return allTasks(cards)
    .filter((t) => !t.checked && known.includes(t.id))
    .map((t) => t.id)
}

/** Validate each stale document before rebinding its approval. */
export async function validateAmendedDocs(
  ctx: Ctx,
  task: Task,
  stale: readonly string[],
): Promise<Result<void>> {
  const errors: ValidationError[] = []
  for (const name of stale) {
    const report = await validateDoc(ctx, task.dir, name, { runtimeDir: task.runtimeDir })
    if (!report.ok) return report
    errors.push(
      ...report.data.errors
        .filter((e) => e.severity === "error")
        .map((e) => ({ ...e, message: `${name}: ${e.message}` })),
    )
  }
  if (errors.length > 0) {
    return err({
      code: "validation_failed",
      message: `the amended Plan has ${errors.length} validation error(s); fix them and run plan amend again`,
      errors,
    })
  }
  return ok(undefined)
}

/** Rebind approvals on every stale document and return those whose digest moved. */
export async function rebindAmendedDocs(
  ctx: Ctx,
  task: Task,
  stale: readonly string[],
  by: "agent" | "user",
): Promise<string[]> {
  const changed: string[] = []
  for (const name of stale) {
    const path = join(task.dir, name)
    // Only the person's own amendment approves the page as it is now.
    if (by === "user") await bindApprovedPage(ctx, task, name, { again: false })
    const revision = await documentRevision(ctx, task, name)
    const content = await ctx.fs.readFile(path)
    if (parseDoc(content).frontmatter?.review_digest !== revision) changed.push(name)
    await ctx.fs.writeFile(
      path,
      patchFrontmatter(content, {
        status: "approved",
        approved: true,
        review_digest: revision,
        ...(await approvalFields(ctx, task, name)),
      }),
    )
  }
  return changed
}

export function formatAmendMessage(input: {
  plan: string
  stale: readonly string[]
  documents: readonly string[]
  open: readonly string[]
  logWritten: boolean
  line: string
  repaired: { repaired: boolean; message: string }
  steps: readonly StaleStep[]
}): string {
  const lead =
    input.stale.length === 0
      ? `The amendment is recorded (${input.documents.join(", ")}) and the Plan's approval holds; `
      : `The Plan is amended and its approval rebound (${input.documents.join(", ")}); `
  const openNote =
    input.open.length > 0
      ? `${input.open.join(", ")} ${input.open.length === 1 ? "is" : "are"} open: build ${input.open.length === 1 ? "it" : "them"} and tick ${input.open.length === 1 ? "its box" : "their boxes"} before the next reviewer; `
      : ""
  const logNote = input.logWritten
    ? `${input.line.slice(2)} is recorded in ${agentFileOf("implement")}; add the full reasoning under its heading there. `
    : `${input.line.slice(2)} is recorded in the task's events and shows on the Plan page; keep the reasoning in the note. `
  const stepsNote =
    input.steps.length > 0
      ? ` These Done means steps no longer match the cards; correct the step in ${input.plan} and amend again: ${input.steps.map((s) => `step ${s.step} ${s.problem}`).join("; ")}.`
      : ""
  const repairNote = input.repaired.repaired ? ` ${input.repaired.message}` : ""
  return (
    lead +
    openNote +
    logNote +
    "Keep the workflow documents on disk; the person decides whether to commit them. Run qualitylayer next." +
    repairNote +
    stepsNote
  )
}
