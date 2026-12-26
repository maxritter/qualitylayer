// What a `qualitylayer task start` begins from: the person's words, a ticket link, or their own plan.

import { ARTIFACT_NAME } from "../../core/artifact/format.ts"
import type { OriginalSource } from "../../core/task/adoption.ts"
import type { TaskType } from "../../core/task/store.ts"
import { ok, type Result } from "../../ctx.ts"
import { bad, START_USAGE } from "./task-start-usage.ts"

function validateSources(
  said: string,
  from: string | true | undefined,
  fromPlan: string | true | undefined,
): Result<null> {
  if (from === true || (from !== undefined && fromPlan !== undefined))
    return bad(
      `--from takes one ticket link, and a task starts from a link or from a plan, not both. ${START_USAGE}`,
    )
  const missingAll = fromPlan === undefined && said === "" && from === undefined
  const planWithWords = fromPlan !== undefined && said !== ""
  if (fromPlan === true || missingAll || planWithWords) {
    return bad(
      fromPlan === undefined
        ? START_USAGE
        : `--from-plan takes the plan only: put your words in the plan, or name the task with --title. ${START_USAGE}`,
    )
  }
  return ok(null)
}

export async function readOriginalSource(
  fromPlan: string | true | undefined,
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<OriginalSource | undefined>> {
  if (typeof fromPlan !== "string") return ok(undefined)
  try {
    return ok(
      fromPlan === "-"
        ? { kind: "pasted", bytes: await readStdin() }
        : ARTIFACT_NAME.test(fromPlan)
          ? { kind: "artifact", name: fromPlan }
          : { kind: "file", path: fromPlan },
    )
  } catch (cause) {
    return bad(
      cause instanceof Error ? cause.message : "The original plan could not be read from stdin.",
    )
  }
}

/** A review takes a pull request link, or nothing for the current branch; other tasks check their sources. */
export function validateTypeSources(
  said: string,
  flags: Record<string, string | true>,
  chosenType: TaskType,
): Result<null> {
  if (chosenType !== "review") return validateSources(said, flags.from, flags["from-plan"])
  const extra = ["from", "from-plan", "planners", "plan", "agent"].find(
    (name) => flags[name] !== undefined,
  )
  return extra === undefined
    ? ok(null)
    : bad(`A review takes a pull request link or nothing: drop --${extra}. ${START_USAGE}`)
}
