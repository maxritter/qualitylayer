// The factory's words for its stages (their texts, who the agent is there, the blocks they name, what
// belongs on their page), read from the version pinned to the task.

import type { Ctx } from "../../ctx.ts"
import type { FactoryStageDef, ResolvedFactoryRun, StageSurface } from "../../factory-contracts.ts"
import { agentWords } from "../environment/words.ts"
import { leftOut, pageText } from "../factory/page-schema.ts"
import { stopOf, stopPageName } from "../stop/names.ts"
import type { Task } from "../task/store.ts"
import { readTaskFactoryRun } from "./pin-store.ts"
import { standardSurface } from "./stage-hold.ts"

const textOf = (run: ResolvedFactoryRun, key: string | undefined): string =>
  key === undefined ? "" : (run.pinnedTexts?.[key]?.trim() ?? "")

/** The words of the stage's worker, for the agent that works the stage. */
export function workerText(run: ResolvedFactoryRun, workerId: string | undefined): string {
  return textOf(run, workerId && run.pinnedSpec.workers[workerId]?.instructionsFile)
}

function blockLines(run: ResolvedFactoryRun, stage: FactoryStageDef): string[] {
  const refs = [...(stage.buildBlocks ?? []), ...(stage.verifyBlocks ?? [])]
  const lines = refs.map((ref) => textOf(run, ref)).filter((text) => text !== "")
  return lines.length > 0 ? [lines.map((text) => `- ${text}`).join("\n")] : []
}

/** What a stop is for where no factory says it: a task without a run, and a gate without a prompt. */
const ASK: Partial<Record<StageSurface, string>> = {
  plan: "Review what will be built, what changes and for whom, and how it works.",
  verify: "Review what was built, what is different from the Plan and how it was proven.",
}

/** What the person reviews at a stage's stop, in the factory's own sentence; null for a stage without one. */
export function stopAsk(
  stage: Pick<FactoryStageDef, "gates" | "gateOrder" | "surface">,
): string | null {
  const gate = stopOf(stage)
  if (gate === null) return null
  return gate.prompt.trim() || (ASK[stage.surface] ?? "Review what this stage found.")
}

/** What the factory asks of a stop's page; Standard's own pages are drawn as the task's text says. */
function pageWords(run: ResolvedFactoryRun, stage: FactoryStageDef): string[] {
  const ask = stopAsk(stage)
  if (ask === null || stage.noPage || run.pinnedSpec.background) return []
  const page = `\`qualitylayer artifact new ${stopPageName(stage.id)}\``
  const always = pageText(run, stage)
  const never = leftOut(run, stage)
  return [
    ...(standardSurface(stage)
      ? []
      : [
          `The person reads what you found and decides: ${ask} Draw their page (${page}) where there is something to see or explain: this stage's answer on a real case from this project, and what follows from it. Otherwise they read your output.`,
        ]),
    ...(always
      ? [
          `**The people here have their own template for the page of ${stage.displayName}** (${page}). Where it says something else than the text you have, it counts: its sections, their order, for whom and in which tone. Choose the form that shows each part best, and leave out an *only if* that does not apply.\n\n${always}`,
        ]
      : []),
    ...(never.length > 0
      ? [
          `**Their template leaves these off the page:** ${never.join("; ")}. Should the person need one of them to decide, one sentence says it where it matters.`,
        ]
      : []),
  ]
}

/** The factory's words for one stage: its text, who the agent is there, its blocks and its page. */
export function stageText(
  run: ResolvedFactoryRun,
  stageId: string,
  told: ReadonlySet<string> = new Set(),
): string {
  const stage = run.pinnedSpec.blueprint.stages[stageId]
  if (!stage) return ""
  const parts = [
    stage.promptInline?.trim() || textOf(run, stage.promptFile),
    textOf(run, stage.component),
    told.has(stage.worker) ? "" : workerText(run, stage.worker),
    ...blockLines(run, stage),
    ...pageWords(run, stage),
  ].filter((part) => part !== "")
  return parts.length === 0
    ? ""
    : [`## ${stage.displayName} in the ${run.factoryName} factory`, ...parts].join("\n\n")
}

/** QualityLayer runs such a stage itself: the agent has nothing to read for it. */
export const runsItself = ({ surface }: Pick<FactoryStageDef, "surface">): boolean =>
  surface === "checks" || surface === "reviews"

/**
 * The factory's words for the stage at work and for the Standard stages after it, up to the next
 * decision of the person: what the agent knows before it goes on alone. A stage of the factory's own
 * further on brings its words when `done` enters it.
 */
export function wordsAhead(run: ResolvedFactoryRun, fresh = false): string {
  const { stages, stageOrder } = run.pinnedSpec.blueprint
  const now = run.executingStageId
  if (now === null) return ""
  // The session of the stage before was told once who it is; a `fresh` one was not.
  const before = fresh ? undefined : run.attempts.at(-2)?.workerId
  const told = new Set(before === undefined ? [] : [before])
  const texts: string[] = []
  for (const id of [now, ...stageOrder.slice(stageOrder.indexOf(now) + 1)]) {
    const stage = stages[id]
    if (!stage || (id !== now && runsItself(stage))) continue
    if (id !== now && !standardSurface(stage)) break
    texts.push(stageText(run, id, told))
    told.add(stage.worker)
    if (stopOf(stage) !== null) break
  }
  texts.push(agentWords(run, stages[now]))
  return texts.filter((text) => text !== "").join("\n\n")
}

/** The task's own pinned run; null for a task without a factory. */
export async function pinnedRunOf(ctx: Ctx, task: Task): Promise<ResolvedFactoryRun | null> {
  if (task.layout !== "factory-v1") return null
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  return run !== null && run.runId === task.factory?.runId ? run : null
}
