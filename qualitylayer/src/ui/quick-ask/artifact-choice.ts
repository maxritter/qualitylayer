// The agent chosen for each artifact, kept across windows, and the signal its readers listen to.

import { useSyncExternalStore } from "react"
import { isNativeAgent } from "../../core/agents/ids.ts"
import { planModel } from "../../core/agents/model-values.ts"
import { folderArtifactOf } from "../../core/artifact/format.ts"
import { type Config, DEFAULTS_EFFORTS } from "../../core/config-values.ts"
import type { AgentLaunchValue } from "../run/AgentLaunchFields.tsx"

export type ArtifactAddress = { scope: "project" | "task"; id: string; file: string }

const choiceStorage = "qualitylayer.artifact-recipient"

const choices = new Map<string, AgentLaunchValue>()

const watchers = new Set<() => void>()

let version = 0

export function artifactChoiceKey(address: ArtifactAddress) {
  const folder = folderArtifactOf(address.file)
  return JSON.stringify([
    address.scope,
    address.id,
    folder ? `${folder.root}/${folder.name}` : address.file,
  ])
}

export function changed() {
  version += 1
  for (const watch of watchers) watch()
}

function validChoice(value: unknown): value is AgentLaunchValue {
  if (!value || typeof value !== "object") return false
  const { agent, model, effort, runWhere } = value as AgentLaunchValue
  const agentKnown = agent === "other" || isNativeAgent(agent)
  const modelKnown = typeof model === "string" && model.length <= 160
  if (!agentKnown || !modelKnown) return false
  const effortKnown = effort === "" || DEFAULTS_EFFORTS.includes(effort)
  return effortKnown && (runWhere === "app" || runWhere === "terminal")
}

function savedChoices(): Record<string, AgentLaunchValue> {
  try {
    const value = JSON.parse(window.localStorage.getItem(choiceStorage) ?? "{}")
    return Object.fromEntries(
      Object.entries(value).filter(([, choice]) => validChoice(choice)),
    ) as Record<string, AgentLaunchValue>
  } catch {
    return Object.fromEntries(choices)
  }
}

function syncPreferences(event: StorageEvent) {
  if (event.key === choiceStorage) changed()
}

function listenPreferences(listen: () => void) {
  watchers.add(listen)
  if (watchers.size === 1) window.addEventListener("storage", syncPreferences)
  return () => {
    watchers.delete(listen)
    if (!watchers.size) window.removeEventListener("storage", syncPreferences)
  }
}

export const useStore = () =>
  useSyncExternalStore(
    listenPreferences,
    () => version,
    () => version,
  )

export function rememberArtifactChoice(address: ArtifactAddress, choice: AgentLaunchValue): void {
  const key = artifactChoiceKey(address)
  const restored = Object.entries(savedChoices()).filter(([old]) => old !== key)
  restored.push([key, choice])
  const latest = restored.slice(-32)
  choices.clear()
  for (const [choiceKey, value] of latest) choices.set(choiceKey, value)
  try {
    window.localStorage.setItem(choiceStorage, JSON.stringify(Object.fromEntries(choices)))
  } catch {
    // The preference still works in this App window if local storage is unavailable.
  }
  changed()
}

export function forgetArtifactChoice(address: ArtifactAddress): void {
  const key = artifactChoiceKey(address)
  const saved = savedChoices()
  delete saved[key]
  choices.delete(key)
  try {
    window.localStorage.setItem(choiceStorage, JSON.stringify(saved))
  } catch {}
  changed()
}

/** The agent last chosen for this standalone artifact, in either of its provider controls. */
export function useArtifactChoice(address: ArtifactAddress | null): AgentLaunchValue | null {
  useStore()
  return address ? (savedChoices()[artifactChoiceKey(address)] ?? null) : null
}

export function patchArtifactChoice(
  choice: AgentLaunchValue,
  patch: Partial<AgentLaunchValue>,
  config?: Config | null,
): AgentLaunchValue {
  if (!patch.agent || patch.agent === choice.agent) return { ...choice, ...patch }
  const defaults = patch.agent === "other" ? undefined : config?.planning.defaults[patch.agent]
  return {
    ...choice,
    ...patch,
    model:
      patch.model ??
      defaults?.model ??
      (patch.agent === "other" ? "session" : planModel(patch.agent)),
    effort: defaults?.effort ?? patch.effort ?? "high",
  }
}
