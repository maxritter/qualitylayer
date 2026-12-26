// Whether the New task card can stand open on Home.
import type { NewTaskCard } from "../new-task-card.ts"
import { type NewTaskDraft, unfinishedNewTaskDraft } from "../new-task-state.ts"
import { rememberedStart } from "../planning-start.ts"
import { availableLaunchAgents } from "../run/AgentLaunchFields.tsx"
import type { RunWindow } from "../run-context.tsx"

/** An agent this window may start, and a project to start it in. */
function startable({ runSupport, installed, projects }: NewTaskCard): boolean {
  const allowed =
    runSupport?.supported === true &&
    runSupport.canStart === true &&
    runSupport.canConfigure !== false
  return allowed && availableLaunchAgents(installed ?? []).length > 0 && projects.length > 0
}

/** The request has no choice that only the full card shows; `usual` is where the last task was built. */
function plain({ where, start, shared, branch }: NewTaskDraft, usual: string): boolean {
  const named = branch.branchEdit !== null || branch.nameEdit !== null
  // A plan somebody shared is filled in here too; one of the person's own needs the full card.
  const shown = start !== "existing" || shared !== undefined
  return where === "app" && shown && branch.works === usual && !named
}

/**
 * `reading` until it is known. It needs an agent the App can start and a project; a request with choices
 * only the full card shows stays there.
 */
export function quickTaskState(
  card: NewTaskCard | null | undefined,
  runs: readonly RunWindow[] = [],
): "off" | "reading" | "on" {
  if (card === undefined) return "off"
  if (card === null || card.runSupport === undefined || card.reading) return "reading"
  if (!startable(card)) return "off"
  const held = unfinishedNewTaskDraft(card.prompt, card.draft)
  // Where the last task was built is every new card's start, so it is no choice of this request.
  const usual = rememberedStart(card.config, runs)?.works ?? "checkout"
  return held === null || plain(held, usual) ? "on" : "off"
}
