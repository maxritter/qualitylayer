// The panel's own words: what a row is called, what stands behind its mark, and what a choice leads to
// before it is made.
import { ownValue } from "../../../core/own-value.ts"
import type { FactoryParameterDef, MemoryStagePolicy } from "../../../factory-contracts.ts"
import { orderedChoices, type ParamValue, paramLabel } from "../standard-config.ts"

const NAMES: Readonly<Record<string, string>> = {
  planApproval: "Your approval",
  finalApproval: "Your approval",
  sessionMode: "Session",
  pullRequestWatch: "Watch its checks",
}
/** A row's name; the factory's own label for a parameter QualityLayer does not know. */
export const rowName = (def: FactoryParameterDef): string =>
  ownValue(NAMES, def.id) ?? def.label ?? paramLabel(def)

const NEW_TASKS = "New tasks use it; a running one keeps its own."
const HINTS: Readonly<Record<string, string>> = {
  planApproval: `You approve the plan before any code is written. ${NEW_TASKS}`,
  finalApproval: `Skip also skips the Plan's approval. A pull request always asks you. ${NEW_TASKS}`,
}
export const rowHint = (def: FactoryParameterDef): string | undefined =>
  ownValue(HINTS, def.id) ?? def.description

const SAYS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  planApproval: {
    ask: "You approve the plan before any code is written",
    skip: "The agent builds the plan without asking you",
  },
  finalApproval: {
    ask: "You approve the finished change",
    skip: "Works to the end without stopping, the Plan included; the result still opens for you",
  },
  sessionMode: {
    same: "Goes on in the session that planned",
    fresh: "A new session reads the approved Plan",
  },
  pullRequest: { ready: "Reviewers are asked at once", draft: "You say when it is ready" },
}
export function choiceSays(def: FactoryParameterDef, value: string): string | undefined {
  const own = ownValue(SAYS, def.id)?.[value]
  if (own) return own
  const choice = orderedChoices(def).find((each) => each.value === value)
  return choice?.description ?? (value === "auto" ? "When the change calls for it" : undefined)
}

export function valueWords(def: FactoryParameterDef, value: ParamValue | undefined): string {
  if (typeof value === "boolean") return value ? "On" : "Off"
  const choice = orderedChoices(def).find((each) => each.value === value)
  return choice?.label ?? String(value ?? "")
}

const LESSONS: Readonly<Record<string, string>> = {
  project: "The project's lessons",
  personal: "your own",
}
const yes = (on: boolean): string => (on ? "Yes" : "No")

/** What a memory rule of a stage's own says, line by line; none for the three usual ones. */
export function memoryLines(policy: MemoryStagePolicy): [string, string][] {
  if (typeof policy === "string") return []
  const { read, capture, maintain } = policy
  const scopes: readonly string[] = read === true ? Object.keys(LESSONS) : read || []
  const reads = scopes.map((scope) => ownValue(LESSONS, scope) ?? scope).join(" and ")
  return [
    ["Reads", reads === LESSONS.personal ? "Your own lessons" : reads || "Nothing"],
    ["Saves what it decided", yes(capture)],
    ["Keeps lessons up to date", yes(maintain)],
  ]
}
