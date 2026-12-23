// `artifact canvas <name> --use-in-plan`: the App's Use in Plan.

import { runCanvas } from "../../core/artifact/canvas.ts"
import { canvasSourceRevision } from "../../core/artifact/canvas-assignment.ts"
import type { CanvasAddress } from "../../core/artifact/canvas-assignment-types.ts"
import { LASTING_FIXED } from "../../core/artifact/lasting-home.ts"
import type { ArtifactHome } from "../../core/artifact/store.ts"
import { productRead } from "../../core/product/knowledge.ts"
import { registerProject } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { type ArtifactFlags, badArgs, closedTask, type Where } from "./artifact-shared.ts"

export const USE_IN_PLAN_USAGE =
  "qualitylayer artifact canvas <name> --use-in-plan --frame <frame> [--state <name>] [--theme light|dark] [--evidence <product ref>[,<ref>…]] [--page <page>] [--project]"

const OPTIONS = ["use-in-plan", "frame", "state", "theme", "evidence"]
export const asksForPlan = (flags: ArtifactFlags) => OPTIONS.some((flag) => flag in flags)

type View = { frame: string; state?: string; theme?: string }

function readView(flags: ArtifactFlags): Result<{ view: View; refs: string[] }> {
  const { frame, state, theme, evidence, operation } = flags
  const usable = flags["use-in-plan"] === true && operation === undefined
  const valued = ![frame, state, theme, evidence].includes(true)
  const themed = [undefined, "light", "dark"].includes(theme as string | undefined)
  if (!usable || !valued || !themed || typeof frame !== "string")
    return badArgs(`usage: ${USE_IN_PLAN_USAGE}`)
  return ok({
    view: {
      frame,
      ...(typeof state === "string" ? { state } : {}),
      ...(typeof theme === "string" ? { theme } : {}),
    },
    refs: typeof evidence === "string" ? evidence.split(",").map((each) => each.trim()) : [],
  })
}

/** Product records as the App pins them, at the revision they have now. */
async function evidencePins(ctx: Ctx, at: Where, refs: readonly string[]) {
  const pins: { ref: string; revision: string; query: string }[] = []
  for (const ref of refs) {
    const read = await productRead(ctx, at.repo, { ref })
    if (!read.ok) return read
    pins.push({ ref, revision: read.data.record.revision, query: "" })
  }
  return ok(pins)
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
  const view = await currentView(ctx, home, address.file, asked.data.view)
  if (!view.ok) return view
  const evidence = await evidencePins(ctx, at, asked.data.refs)
  if (!evidence.ok) return evidence
  // The picture is taken where the App finds the page: through the project it lists.
  if (home.scope === "project") await registerProject(ctx, at.repo)
  const { keepSelection } = await import("../../server/canvas-selection.ts")
  const input = { ...view.data, evidence: evidence.data }
  const kept = await keepSelection(ctx, home, address.owner, address.file, input)
  return kept.ok ? ok({ ...kept.data, reference: kept.data.marker ?? kept.data.file }) : kept
}
