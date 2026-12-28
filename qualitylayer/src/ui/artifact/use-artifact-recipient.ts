// Which agent an artifact in the Library belongs to: the one at work on it, else the one its next request
// starts. The person chooses it in the agent's panel, where they write to it.

import { useContext, useRef } from "react"
import { AGENT_NAMES, isNativeAgent } from "../../core/agents/ids.ts"
import { runPermissionWaiting } from "../../core/run/contracts.ts"
import { artifactRunFor } from "../app-runs.ts"
import {
  type ArtifactAddress,
  ArtifactDefaults,
  artifactChoiceKey,
  defaultArtifactChoice,
  useArtifactChoice,
  useInstalledAgents,
} from "../quick-ask/agent-start.ts"
import { launchAgentAvailable } from "../run/AgentLaunchFields.tsx"
import { type RunWindow, useOptionalRuns } from "../run-context.tsx"
import type { AgentState } from "../shell/use-agent-status.ts"

const live = (state: string) => state === "starting" || state === "running" || state === "stopping"

const isUnavailable = (
  agent: Parameters<typeof launchAgentAvailable>[0],
  installed: Parameters<typeof launchAgentAvailable>[1] | null,
) => agent === "other" || (!!installed && !launchAgentAvailable(agent, installed))

/** What the bar's Agent button says: nobody until one was started here. */
function stateOf(run: RunWindow | null | undefined, unavailable: boolean): AgentState {
  if (!run || unavailable) return "nobody"
  if (run.status === "failed") return "stopped"
  if (!live(run.status)) return "idle"
  return run.attention === "waiting" || runPermissionWaiting(run) ? "waits" : "working"
}

export function useArtifactRecipient(address: ArtifactAddress, initial: string | null | undefined) {
  const runs = useOptionalRuns()
  const config = useContext(ArtifactDefaults)
  const installed = useInstalledAgents(Boolean(runs))
  const selected = useArtifactChoice(address)
  const choice =
    selected ??
    defaultArtifactChoice(installed ?? (isNativeAgent(initial) ? [initial] : []), config)
  const key = artifactChoiceKey(address)
  const owner = artifactRunFor(runs?.runs ?? [], address)
  const sibling = runs?.runs.find(
    (run) =>
      run.purpose.kind === "artifact" &&
      run.purpose.file !== address.file &&
      live(run.status) &&
      artifactChoiceKey(run.purpose) === key,
  )
  const current = sibling ?? owner
  const latest = useRef(current)
  latest.current = current
  const agent = current?.agent ?? choice.agent
  const name = isNativeAgent(agent) ? AGENT_NAMES[agent] : (current?.title ?? "Choose agent")
  return {
    agent,
    name,
    current,
    sibling,
    running: Boolean(owner && !sibling && live(owner.status)),
    state: stateOf(current, !current && isUnavailable(agent, installed)),
    confirmedOwner: () =>
      Boolean(
        current &&
          latest.current?.id === current.id &&
          latest.current.generation === current.generation &&
          live(latest.current.status),
      ),
  }
}
