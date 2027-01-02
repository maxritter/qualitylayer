// Which factory a task runs on, as its run pinned it or, without a run, as the task holds it.

import { personalDir } from "../../core/factory/personal-dir.ts"
import { trimEndCharacters } from "../../core/text-boundaries.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import type { TaskDetail } from "../api.ts"
import { routeHash } from "../hooks-route.ts"

const CLASSIC = "Runs without a factory: made before version 16, or started as a chat."

const plural = (count: number) => `${count} ${count === 1 ? "stage" : "stages"}`

function originOf(task: TaskDetail, standard: boolean): string {
  const builtIn = standard || task.source === "builtin" || task.factoryRun?.pinnedSpec.builtIn
  if (builtIn) return "Built-in"
  return personalDir(task.factoryRun?.pinnedSpec.relDir) ? "This computer" : "Repository"
}

export function factoryFacts(task: TaskDetail) {
  const run = task.factoryRun
  const id = run?.factoryId ?? task.factoryId ?? task.factory?.id
  const address = routeHash({
    view: "factories",
    project: task.project,
    ...(id ? { factoryId: id } : {}),
  })
  if (task.isClassic || !id)
    return { name: "Classic", note: "Classic", about: CLASSIC, classic: true, address }
  const standard = id === STANDARD_FACTORY_ID
  const name = standard
    ? "Standard"
    : (run?.factoryName ?? task.displayName ?? task.factory?.name ?? id)
  const count = task.stageCount ?? run?.pinnedSpec.blueprint?.stageOrder.length ?? null
  const stages = count === null ? [] : [plural(count)]
  return {
    name,
    note: standard ? name : [name, ...stages].join(", "),
    // Why the agent took it (`task start --why`), ahead of where it comes from.
    about: [trimEndCharacters(task.factory?.why ?? "", ". \n"), originOf(task, standard), ...stages]
      .filter(Boolean)
      .join(" · "),
    classic: false,
    address,
  }
}

/** What the person set for this run, away from the factory's own values. */
export function ownValues(task: TaskDetail) {
  const run = task.factoryRun
  return Object.entries(run?.parameters ?? {}).flatMap(([key, { origin, value }]) =>
    origin === "factory" || origin === "default"
      ? []
      : [{ key, label: run?.pinnedSpec.parameters?.[key]?.label ?? key, value: String(value) }],
  )
}

export const pinnedDigest = (task: TaskDetail) =>
  task.factoryRun?.definitionDigest ?? task.pinDigest
