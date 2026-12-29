// `artifact canvas <name> --use-in-plan`: the App's Use in Plan.

import { runCanvas } from "../../core/artifact/canvas.ts"
import { canvasSourceRevision } from "../../core/artifact/canvas-assignment.ts"
import type { CanvasAddress } from "../../core/artifact/canvas-assignment-types.ts"
import { LASTING_FIXED } from "../../core/artifact/lasting-home.ts"
import type { ArtifactHome } from "../../core/artifact/store.ts"
import { registerProject } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { type ArtifactFlags, badArgs, closedTask, type Where } from "./artifact-shared.ts"

export const USE_IN_PLAN_USAGE =
  "qualitylayer artifact canvas <name> --use-in-plan --frame <frame> [--state <name>] [--theme light|dark] [--page <page>] [--project]"

const OPTIONS = ["use-in-plan", "frame", "state", "theme"]
export const asksForPlan = (flags: ArtifactFlags) => OPTIONS.some((flag) => flag in flags)

type View = { frame: string; state?: string; theme?: string }

function readView(flags: ArtifactFlags): Result<View> {
  const { frame, state, theme, operation } = flags
  const usable = flags["use-in-plan"] === true && operation === undefined
  const valued = ![frame, state, theme].includes(true)
  const themed = [undefined, "light", "dark"].includes(theme as string | undefined)
  if (!usable || !valued || !themed || typeof frame !== "string")
    return badArgs(`usage: ${USE_IN_PLAN_USAGE}`)
  return ok({
    frame,
    ...(typeof state === "string" ? { state } : {}),
    ...(typeof theme === "string" ? { theme } : {}),
  })
}

/** Why nothing may be saved beside this artifact, or null when it can be. */
async function savingProblem(ctx: Ctx, at: Where, home: ArtifactHome): Promise<string | null> {
  if (at.task && (await closedTask(ctx, at.task)))
    return "This task is closed. Make a separate draft to edit it."
  return home.scope === "project" && home.lasting?.fixed ? LASTING_FIXED : null
}

/** The view at the revisions it has now, which the App holds its own request to. */
async function currentView(ctx: Ctx, home: ArtifactHome, file: string, view: View) {
  const doc = await runCanvas(ctx, home, file)
  if (!doc.ok) return doc
  const source = doc.data.frames.find(({ id }) => id === view.frame)?.source
  return source && source !== "note"
    ? ok({
        ...view,
        expected: doc.data.revision,
        revision: canvasSourceRevision(doc.data, source),
      })
    : badArgs("Choose a design view of this canvas.")
}

/** The view as a fixed selection, and the reference a Plan names it by. */
export async function keepForPlan(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  address: CanvasAddress,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const asked = readView(flags)
  if (!asked.ok) return asked
  const problem = await savingProblem(ctx, at, home)
  if (problem) return badArgs(problem)
  const view = await currentView(ctx, home, address.file, asked.data)
  if (!view.ok) return view
  // The picture is taken where the App finds the page: through the project it lists.
  if (home.scope === "project") await registerProject(ctx, at.repo)
  const { keepSelection } = await import("../../server/canvas-selection.ts")
  const kept = await keepSelection(ctx, home, address.owner, address.file, view.data)
  return kept.ok ? ok({ ...kept.data, reference: kept.data.marker ?? kept.data.file }) : kept
}
