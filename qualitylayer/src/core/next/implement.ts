import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import type { Config } from "../config.ts"
import { noteBuilder } from "../done/build.ts"
import { taskConfig } from "../factory/task-settings.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { type GateFile, readGate } from "../gate/gate-types.ts"
import { recordCheckout } from "../git/branch.ts"
import { implementPrompt } from "../handoff/prompt.ts"
import { stageWords } from "../integrations/ticket-file.ts"
import { patchReadme, readmeFrontmatter, type Task, touchSession } from "../task/store.ts"
import { base, type NextPayload, slicesFirst } from "./shared.ts"

/** What an approval leaves to do in the session that builds the Plan itself. */
export const BUILD_HERE = "qualitylayer done"

const handoffMarker = (task: Task) => join(task.runtimeDir, "handoff.json")

type HandoffMarker = { shown?: number; planDir?: string; committed?: boolean; recorded?: boolean }

const readHandoff = (ctx: Ctx, task: Task): Promise<HandoffMarker> =>
  ctx.fs
    .readFile(handoffMarker(task))
    .then((text) => JSON.parse(text) as HandoffMarker)
    // no marker yet: the caller writes it
    .catch(() => ({}))

/**
 * Once the Plan is approved, a marker says where its folder is, for any checkout to find and copy
 * it from. Written when the build starts, before its cards exist; no Git write is needed.
 */
export async function recordHandoff(ctx: Ctx, task: Task): Promise<void> {
  const marker = await readHandoff(ctx, task)
  if (marker.planDir === task.dir) return
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.writeFile(
    handoffMarker(task),
    `${JSON.stringify({ shown: ctx.clock.now(), ...marker, planDir: task.dir }, null, 2)}\n`,
  )
}

/**
 * Once the Plan is approved and its build starts: where the build starts (base and branch)
 * is recorded once. The person decides whether to commit the workflow documents.
 */
export async function recordApproval(ctx: Ctx, task: Task): Promise<Result<true>> {
  const marker = await readHandoff(ctx, task)
  if (marker.recorded === true || marker.committed === true) return ok(true)
  const frontmatter = await readmeFrontmatter(ctx, task)
  if (typeof frontmatter.base !== "string")
    await patchReadme(ctx, task, await recordCheckout(ctx, task))
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.writeFile(
    handoffMarker(task),
    `${JSON.stringify({ shown: marker.shown ?? ctx.clock.now(), planDir: task.dir, recorded: true }, null, 2)}\n`,
  )
  return ok(true)
}

/**
 * Where the approved Plan's build goes: the person's pick with this approval in the App
 * (Approve ▾, kept on the gate), else Settings' handover.
 */
export function approvedHandover(
  gate: Pick<GateFile, "decision" | "handover"> | null,
  config: Pick<Config, "planHandover">,
): NonNullable<GateFile["handover"]> {
  return (gate?.decision === "approved" ? gate.handover : undefined) ?? config.planHandover
}

/** Who asks for the fresh build session: the approval's own pick, else Workflow settings. */
export function freshPreferred(gate: Pick<GateFile, "decision" | "handover"> | null): string {
  return gate?.decision === "approved" && gate.handover === "fresh"
    ? "This approval asks for"
    : "Workflow settings prefer"
}

/**
 * The Plan's approval was applied: this session builds, unless the approval or Settings give the build
 * to a fresh session or leave the choice to the person. `here`: the App sent the build to this session.
 */
export async function implementStop(ctx: Ctx, task: Task, here = false): Promise<NextPayload> {
  const gate = await readGate(ctx, task)
  const handover = here ? "continue" : approvedHandover(gate, await taskConfig(ctx, task))
  if (handover === "continue") {
    await noteBuilder(ctx, task)
    const run = await pinnedRunOf(ctx, task)
    const words = (await stageWords(ctx, task, run)).trim()
    return base(task, {
      message: `The Plan is approved. ${slicesFirst(task)} Build it and test it, then run \`qualitylayer done\`.`,
      then_do: BUILD_HERE,
      ...(words === "" ? {} : { instructions: words }),
    })
  }
  const agent = detectAgent(ctx.env)
  await touchSession(ctx, task, agent, "waiting")
  // Approve ▾ › Choose where to build: the reply names no way to build here.
  if (handover === "manual") {
    const message =
      "The Plan is approved. The person chooses in the App where it is built: end your turn."
    return base(task, { message, then_do: message })
  }
  const { prompt } = implementPrompt(task, agent)
  const message = `The Plan is approved. ${freshPreferred(gate)} a fresh build session: give the person its prompt, \`${prompt}\`, and end your turn. Should they want it built here, run \`qualitylayer task takeover ${task.slug}\`.`
  return base(task, { message, prompt, then_do: message })
}
