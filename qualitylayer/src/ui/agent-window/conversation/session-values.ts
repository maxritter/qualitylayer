import type { NativeAgent } from "../../../core/agents/ids.ts"
import { modelName } from "../../../core/agents/model-values.ts"
import { modelLabel } from "../../../core/cost/labels.ts"
import type { RunSettings } from "../../../core/run/contracts.ts"
import type { NativeSettingField } from "../../native-settings-error.ts"
import { OWN_MODE } from "./permission-values.ts"

/** Match only aliases whose currently catalogued version is the observed native version. */
export function sessionModelId(agent: NativeAgent | undefined, value: string | undefined) {
  if (agent === "claude-code") {
    if (value === "claude-opus-5-6" && modelName(agent, "opus") === "Opus 5.6") return "opus"
    if (value === "claude-sonnet-5-6" && modelName(agent, "sonnet") === "Sonnet 5.6")
      return "sonnet"
    if (value === "claude-haiku-5-5" && modelName(agent, "haiku") === "Haiku 5.5") return "haiku"
  }
  return value
}

/**
 * The name of the model a session runs on. An alias is named by the catalog; an earlier Claude version,
 * which the catalog no longer lists, by its own id: `claude-opus-5-5` stays Opus 5.5.
 */
export function sessionModelName(agent: NativeAgent, value: string): string {
  const id = sessionModelId(agent, value) ?? value
  const name = modelName(agent, id)
  return agent === "claude-code" && name === id && id.startsWith("claude-") ? modelLabel(id) : name
}

export type SessionEffortInput = {
  agent: NativeAgent | undefined
  observedModel: string | undefined
  launchModel: string | undefined
  observedEffort: string | undefined
  launchEffort: string | undefined
  unknown?: readonly ("model" | "effort")[]
}

export function sessionEffort(input: SessionEffortInput) {
  const unknown = input.unknown ?? []
  if (unknown.includes("effort")) return undefined
  const same =
    !unknown.includes("model") &&
    (!input.observedModel ||
      sessionModelId(input.agent, input.observedModel) ===
        sessionModelId(input.agent, input.launchModel))
  return (input.observedEffort ?? (same ? input.launchEffort : undefined))?.toLowerCase()
}

export type Draft = { model?: string | undefined; effort?: string | undefined; perm: string }
export type DraftField = keyof Draft

/** The settings a restart is asked for: only the fields the person changed, each only if it differs. */
export function settingsToApply(
  agent: NativeAgent | "other",
  draft: Draft,
  source: Draft,
  edited: ReadonlySet<DraftField>,
  confirmed: Partial<Record<NativeSettingField, string>> = {},
): Partial<RunSettings> {
  const alias = (value: string | undefined) =>
    sessionModelId(agent === "other" ? undefined : agent, value)
  const settings: Partial<RunSettings> = {}
  if (edited.has("model") && alias(draft.model) !== alias(source.model))
    settings.model = draft.model
  if (edited.has("effort") && draft.effort !== source.effort) settings.effort = draft.effort
  if (edited.has("perm") && draft.perm !== source.perm)
    Object.assign(settings, draft.perm === OWN_MODE ? { perm: "own" } : { permMode: draft.perm })
  for (const field of ["model", "effort"] as const) {
    const value = confirmed[field]
    if (value !== undefined && draft[field] === value) settings[field] = value
  }
  if (agent === "antigravity") delete settings.effort
  return settings
}
