// Point and ask on an artifact no agent works on yet (App Model artifact-feedback, "Ask at the place"):
// the bar names the agent it starts (agent · model · effort, the App's one-row picker) and Send starts
// that agent with the words, the places and the files in one step. The start is the agent panel's own
// (its "Start and send request"): the words go to the panel as before and the panel starts the chosen
// agent with them at once. While an agent works on the artifact, the bar sends to it as before.

import { createContext, useContext, useEffect, useState } from "react"
import { AGENT_NAMES, NATIVE_AGENTS, type NativeAgent } from "../../core/agents/ids.ts"
import { planModel, startModel } from "../../core/agents/model-values.ts"
import { artifactDefault } from "../../core/artifact/recipient.ts"
import type { Config } from "../../core/config-values.ts"
import { defaultPermissionChoice } from "../../core/run/launch-spec.ts"
import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import type { SubagentModels } from "../api.ts"
import {
  type AgentLaunchValue,
  availableLaunchAgents,
  type LaunchAgentDiscovery,
  launchAgentAvailable,
  preferredLaunchAgent,
} from "../run/AgentLaunchFields.tsx"
import { type RunWindow, useOptionalRuns } from "../run-context.tsx"
import { recommendedModel } from "../settings/Defaults.tsx"
import {
  type ArtifactAddress,
  artifactChoiceKey,
  changed,
  forgetArtifactChoice,
  patchArtifactChoice,
  rememberArtifactChoice,
  useArtifactChoice,
  useStore,
} from "./artifact-choice.ts"
import { artifactAskKey, type QuickAskResult, runAskKey } from "./deliver.ts"

export {
  type ArtifactAddress,
  artifactChoiceKey,
  forgetArtifactChoice,
  patchArtifactChoice,
  rememberArtifactChoice,
  useArtifactChoice,
}

const LIVE = new Set(["starting", "running", "stopping"])
/** How long the bar waits for the panel to start the agent before leaving the words there. */
const START_WAIT_MS = 20_000

/** The artifact a quick-message key names (`artifact:[scope, id, file]`), or nothing. */
export function artifactOfAskKey(key: string): ArtifactAddress | null {
  if (!key.startsWith("artifact:")) return null
  try {
    const [scope, id, file] = JSON.parse(key.slice("artifact:".length)) as unknown[]
    if ((scope !== "project" && scope !== "task") || typeof id !== "string") return null
    if (typeof file !== "string" || !id || !file) return null
    return { scope, id, file }
  } catch {
    return null
  }
}

/** The agent an artifact's start uses by default: the first installed one, its plan model, high effort. */
export const ArtifactDefaults = createContext<Config | null>(null)
export function defaultArtifactChoice(
  installed: LaunchAgentDiscovery | null | undefined,
  config?: Config | null,
): AgentLaunchValue {
  const agent = artifactDefault(
    config,
    preferredLaunchAgent(installed),
    availableLaunchAgents(installed),
  )
  if (config && agent !== "other")
    return {
      agent,
      model: config.planning.defaults[agent].model,
      effort: config.planning.defaults[agent].effort,
      runWhere: "app",
    }
  const model =
    agent === "other"
      ? "session"
      : agent === "pi"
        ? (startModel(agent) ?? recommendedModel(agent))
        : planModel(agent)
  return { agent, model, effort: "high", runWhere: "app" }
}
let installedShared: readonly SubagentModels[] | null = null

/** The agents the App found installed, as the agent panel was given them. */
export function shareInstalledAgents(
  installed: readonly SubagentModels[] | null | undefined,
): void {
  if (!installed || installed === installedShared) return
  installedShared = installed
  changed()
}

// Read once, through the page's own API (the App's server, or the demo's adapter), when no panel has said.
let installedRead: Promise<readonly SubagentModels[]> | null = null
let installedReader: (() => Promise<readonly SubagentModels[]>) | null = null
/** The page that shows the bar names how to read the installed agents. */
export function readInstalledAgentsWith(read: () => Promise<readonly SubagentModels[]>): void {
  installedReader = read
}
export function useInstalledAgents(wanted: boolean): readonly SubagentModels[] | null {
  useStore()
  const [read, setRead] = useState<readonly SubagentModels[] | null>(null)
  useEffect(() => {
    if (!wanted || installedShared || !installedReader) return
    let live = true
    installedRead ??= installedReader().catch(() => [])
    void installedRead.then((agents) => live && setRead(agents))
    return () => {
      live = false
    }
  }, [wanted])
  return installedShared ?? read
}

// The panel's start card takes a start the bar asked for: the chosen agent, started at once.
type Waiting = { choice: AgentLaunchValue; done(started: boolean): void }
const waiting = new Map<string, Waiting>()

/** For the panel's start card: a start the bar asked for on this artifact, taken once. */
export function takeAskedStart(address: ArtifactAddress): Waiting | undefined {
  const key = artifactAskKey(address)
  const asked = waiting.get(key)
  waiting.delete(key)
  return asked
}

/** Whether the bar asked the panel to start an agent on this artifact. */
export function useAskedStart(address: ArtifactAddress): boolean {
  useStore()
  return waiting.has(artifactAskKey(address))
}

function askStart(address: ArtifactAddress, choice: AgentLaunchValue): Promise<boolean> {
  const key = artifactAskKey(address)
  waiting.get(key)?.done(false)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (waiting.get(key) === entry) {
        waiting.delete(key)
        // Subscribers showing the ask as pending ("sending") read the store again.
        changed()
      }
      resolve(false)
    }, START_WAIT_MS)
    const entry: Waiting = {
      choice,
      done: (started) => {
        clearTimeout(timer)
        resolve(started)
      },
    }
    waiting.set(key, entry)
    changed()
  })
}

const nativeOf = (name: string): NativeAgent | undefined =>
  NATIVE_AGENTS.find((agent) => AGENT_NAMES[agent] === name)

/** Whether a run is the one this key asks, or a live one with this artifact open. */
function worksOn(run: RunWindow, key: string, address: ArtifactAddress): boolean {
  if (runAskKey(run) === key) return true
  if (!LIVE.has(run.status)) return false
  const { purpose } = run
  const opened = purpose.kind === "terminal" ? purpose.context : purpose
  return opened?.kind === "artifact" && artifactChoiceKey(opened) === artifactChoiceKey(address)
}

export type ArtifactStart = {
  choice: AgentLaunchValue
  choose(patch: Partial<AgentLaunchValue>): void
  installed: LaunchAgentDiscovery
  /** The permissions it starts with, as the App's settings have them; null until those are read. */
  permission: ReturnType<typeof defaultPermissionChoice> | null
  /** Starts the chosen agent on the artifact with these words as its first message. */
  send(draft: MessageDraft): Promise<QuickAskResult>
}

/**
 * The bar's start, while no agent works on the artifact this key names and the App can start one;
 * null otherwise (a task's session, an agent already working, no installed agent). `stage` puts the
 * words in the artifact's agent panel and opens it; `named` is the agent the App would start.
 */
export function useArtifactStart(
  key: string,
  stage: ((draft: MessageDraft) => Promise<QuickAskResult>) | undefined,
  named: string,
): ArtifactStart | null {
  const runs = useOptionalRuns()
  const address = stage ? artifactOfAskKey(key) : null
  const canStart =
    address !== null && runs?.support?.supported === true && runs.support.canStart !== false
  const bound = Boolean(address && runs?.runs.some((run) => worksOn(run, key, address)))
  const listed = useInstalledAgents(canStart && !bound)
  const config = useContext(ArtifactDefaults)
  const chosen = useArtifactChoice(address)
  if (!address || !stage || address.scope !== "project") return null
  if (!canStart || bound) return null
  // Until the App's list arrives, the agent it named is the one known to be installed.
  const own = nativeOf(named)
  const installed: LaunchAgentDiscovery = listed ?? (own ? [own] : [])
  const choice = chosen ?? defaultArtifactChoice(installed, config)
  return {
    choice,
    installed,
    permission: config ? defaultPermissionChoice(config, choice.agent) : null,
    choose: (patch) => rememberArtifactChoice(address, patchArtifactChoice(choice, patch, config)),
    send: async (draft) => {
      if (choice.agent === "other" || !launchAgentAvailable(choice.agent, installed))
        return {
          status: "failed",
          reason: "Choose an available agent. Your request and places are kept.",
        }
      const started = askStart(address, choice)
      const staged = await stage(draft)
      if (staged.status !== "staged") {
        takeAskedStart(address)?.done(false)
        changed()
        return staged
      }
      // Started: the words are in its conversation. Not started: they wait in the panel, with its
      // reason and Try again.
      return (await started) ? { status: "delivered", where: "conversation" } : staged
    },
  }
}
