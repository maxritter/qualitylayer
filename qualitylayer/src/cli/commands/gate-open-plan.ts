// What `gate open plan` does before and beside the approval: the Plan's file put in order, its
// pictures taken before anything is bound to them, and the design checks handed out.

import {
  dueArtifactChecks,
  noteArtifactChecksOffered,
  unansweredArtifactFindings,
} from "../../core/artifact-check.ts"
import { type FiledHelper, withBriefFiles } from "../../core/briefs.ts"
import { parseDoc } from "../../core/docs/frontmatter.ts"
import { mendedPlan } from "../../core/docs/plan-file.ts"
import { staff } from "../../core/helper-staff.ts"
import { startHelpers } from "../../core/helpers.ts"
import { capturePlanAssets } from "../../core/plan-assets.ts"
import { managedPlanningContext } from "../../core/run/bind.ts"
import { readmePath, type Task } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import { renderPlanFences } from "../../server/render.ts"
import { chromeRenderer } from "./plan-export.ts"

/** The Plan as it goes to the person: QualityLayer's own sections back, its pictures beside it. */
export async function preparePlan(ctx: Ctx, task: Task): Promise<void> {
  if (task.stage !== "plan") return
  const path = readmePath(task)
  const text = await ctx.fs.readFile(path)
  const { body } = parseDoc(text)
  const mended = mendedPlan(body)
  if (mended !== body && text.endsWith(body))
    await ctx.fs.writeFile(path, `${text.slice(0, text.length - body.length)}${mended}`)
  await renderPlanFences(ctx, task)
  // A computer without a browser keeps the text alone.
  await capturePlanAssets(ctx, task, chromeRenderer(ctx)).catch(() => [])
}

/** The helpers of the design checks due now, started, and where each writes its report. */
async function startedChecks(
  ctx: Ctx,
  task: Task,
): Promise<{ on: FiledHelper[]; own: string; handles: unknown[] }> {
  const checks = await dueArtifactChecks(ctx, task, await ctx.fs.readFile(readmePath(task)))
  const { on, own } = await staff(ctx, checks.helpers)
  await startHelpers(ctx, task, on)
  await noteArtifactChecksOffered(ctx, task, checks.seen, checks.ids)
  return { on: await withBriefFiles(ctx, task, on), own, handles: checks.handles }
}

/** The design checks due for the Plan's artifacts, handed out, and the findings without an answer. */
export async function designChecks(ctx: Ctx, task: Task): Promise<Record<string, unknown>> {
  const planning = await managedPlanningContext(ctx, task)
  const { on, own, handles } = await startedChecks(planning, task)
  const unanswered = await unansweredArtifactFindings(ctx, task)
  return {
    ...(on.length > 0
      ? {
          helpers: on,
          design_check:
            "Start a fresh helper with each of these briefs and go on meanwhile; write its report to its `report` file and answer each finding there.",
        }
      : {}),
    // Settings run helpers in this session: the brief is the agent's own to follow.
    ...(own !== "" ? { design_check: own } : {}),
    ...(handles.length > 0 ? { artifact_checks: handles } : {}),
    ...(unanswered.length > 0 ? { unanswered: unanswered.map(({ message }) => message) } : {}),
  }
}
