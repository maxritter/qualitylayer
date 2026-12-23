// Idempotent document approval stamping for gate settlement.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { parseDoc, patchFrontmatter } from "../docs/frontmatter.ts"
import { grantAtApproval } from "../docs/grant.ts"
import type { PageStamp } from "../stop/page-stamp.ts"
import type { Task } from "../task/store.ts"
import { bindApprovedPage } from "./approved-page.ts"
import { writeBaseline } from "./baseline.ts"
import { type GateFile, isDocument, PLAN_TARGET } from "./gate-types.ts"
import { approvalFields, documentRevision, reviewTargets } from "./revision.ts"

const approvedBy = (by: string | undefined) =>
  by === undefined || by === "chat" ? "in chat" : by === "cockpit" ? "in the App" : `by ${by}`

async function grantBuildPermission(ctx: Ctx, task: Task, gate: GateFile): Promise<void> {
  for (const target of reviewTargets(gate.target, task)) {
    const docPath = join(task.dir, target)
    if (!(await ctx.fs.exists(docPath))) continue
    const text = await ctx.fs.readFile(docPath)
    const granted = grantAtApproval(text, {
      by: approvedBy(gate.by),
      at: gate.decided ?? ctx.clock.now(),
    })
    if (granted !== text) await ctx.fs.writeFile(docPath, granted)
  }
}

export async function isDocStampedApproved(ctx: Ctx, docPath: string): Promise<boolean> {
  if (!(await ctx.fs.exists(docPath))) return true
  const { frontmatter } = parseDoc(await ctx.fs.readFile(docPath))
  return frontmatter?.approved === true && frontmatter?.status === "approved"
}

/** `page`: the one the person approved, whatever is on disk by now; absent where nobody was asked. */
async function stampSingleDocument(
  ctx: Ctx,
  task: Task,
  target: string,
  page: PageStamp | null | undefined,
): Promise<void> {
  const docPath = join(task.dir, target)
  if (await isDocStampedApproved(ctx, docPath)) return
  await bindApprovedPage(ctx, task, target, { again: true, page })
  const markdown = await ctx.fs.readFile(docPath)
  const revision = await documentRevision(ctx, task, target, { page })
  await ctx.fs.writeFile(
    docPath,
    patchFrontmatter(markdown, {
      status: "approved",
      approved: true,
      review_digest: revision,
      ...(await approvalFields(ctx, task, target, page)),
    }),
  )
}

export async function stampApprovedDocuments(ctx: Ctx, task: Task, gate: GateFile): Promise<void> {
  if (isDocument(gate.target)) {
    const targets = reviewTargets(gate.target, task)
    const checks = await Promise.all(
      targets.map((target) => isDocStampedApproved(ctx, join(task.dir, target))),
    )
    if (!checks.every(Boolean)) {
      if (gate.target === PLAN_TARGET) await grantBuildPermission(ctx, task, gate)
      for (const target of targets) await stampSingleDocument(ctx, task, target, gate.page)
    }
  }
  if (gate.target === PLAN_TARGET) await writeBaseline(ctx, task)
}
