// A run in the background (`runs: background`): an agent works through the stages alone. Nobody is
// asked, and the App lists it only under its factory's Runs. One a trigger starts is a round (round.ts).

import { join } from "node:path"
import { type Ctx, err, type Result } from "../../ctx.ts"
import type { FactorySpec, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { keepDocuments } from "../task/ended-round.ts"
import type { Task } from "../task/store.ts"

const DONE =
  "The run is over. It ran in the background: nobody has to approve it. Its results stand under the factory's Runs."

/** What a round was started for; only a task a trigger started has this file. */
export const roundFile = (task: Pick<Task, "runtimeDir">): string =>
  join(task.runtimeDir, "round.json")

/** Whether the run has no stage left: the last one ended, green or red. */
export const runIsOver = ({ status, executingStageId }: ResolvedFactoryRun): boolean =>
  executingStageId === null && ["completed", "failed", "cancelled"].includes(status)

/** The last thing such a run does, with its last reply: its documents leave the repository. */
export async function backgroundEnd(task: Task, lead = "") {
  await keepDocuments(task)
  return {
    task: task.slug,
    done: true as const,
    message: [lead, DONE].filter(Boolean).join("\n\n"),
  }
}

/** What its agent does with a stage that used up its fix rounds. */
export const blockedAlone = (label: string) => ({
  message: `${label} used up its fix rounds. This run is yours alone: go on when another round can settle it, else end it and say why where you report.`,
  moves: [
    { command: "qualitylayer factory retry", does: `run ${label} again`, by: "agent" as const },
    {
      command: "qualitylayer factory retry --back",
      does: `fix once more in the stage before ${label}`,
      by: "agent" as const,
    },
    { command: "qualitylayer task abandon", does: "end the run as it is", by: "agent" as const },
  ],
})

/** Whether a factory takes work only when it is named: a review needs its change, a background run asks nobody. */
export const onlyByName = ({ kind, background }: Pick<FactorySpec, "background" | "kind">) =>
  kind !== "task" || background === true

/** The person's tasks among these: a background run is its agent's own. */
export const supervised = (tasks: readonly Task[]): Task[] =>
  tasks.filter((task) => !task.factory?.background)

/** Why a question of this task reaches nobody; null where a person reads it. */
export async function unreadQuestion(
  ctx: Ctx,
  find: (ctx: Ctx) => Promise<Result<Task>>,
): Promise<Result<never> | null> {
  const at = await find(ctx)
  return at.ok && at.data.factory?.background
    ? err({
        code: "bad_args",
        message:
          "This run is in the background, so nobody reads a question: decide it yourself, and say what you decided in the stage's output.",
      })
    : null
}
