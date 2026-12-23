import { ChevronDownIcon } from "lucide-react"
import { useContext, useRef } from "react"
import { AGENT_NAMES, isNativeAgent } from "../../core/agents/ids.ts"
import { artifactRunFor } from "../app-runs.ts"
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover.tsx"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import {
  type ArtifactAddress,
  ArtifactDefaults,
  artifactChoiceKey,
  defaultArtifactChoice,
  forgetArtifactChoice,
  patchArtifactChoice,
  rememberArtifactChoice,
  useArtifactChoice,
  useAskedStart,
  useInstalledAgents,
} from "../quick-ask/agent-start.ts"
import { AgentLaunchFields, launchAgentAvailable } from "../run/AgentLaunchFields.tsx"
import { useOptionalRuns } from "../run-context.tsx"
import "./artifact-recipient.css"

const live = (state: string) => state === "starting" || state === "running" || state === "stopping"

export function useArtifactRecipient(address: ArtifactAddress, initial: string | null | undefined) {
  const runs = useOptionalRuns()
  const config = useContext(ArtifactDefaults)
  const installed = useInstalledAgents(Boolean(runs))
  const selected = useArtifactChoice(address)
  const sending = useAskedStart(address)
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
  const state = current?.status
  const agent = current?.agent ?? choice.agent
  const name = isNativeAgent(agent) ? AGENT_NAMES[agent] : (current?.title ?? "Choose agent")
  return {
    address,
    choice,
    agent,
    name,
    config,
    installed,
    sending,
    selected: Boolean(selected),
    current,
    sibling,
    running: Boolean(owner && !sibling && live(owner.status)),
    unavailable:
      !current && (agent === "other" || (!!installed && !launchAgentAvailable(agent, installed))),
    state,
    confirmedOwner: () =>
      Boolean(
        current &&
          latest.current?.id === current.id &&
          latest.current.generation === current.generation &&
          live(latest.current.status),
      ),
  }
}

export function ArtifactAgentChip({
  recipient,
  title,
  onOpen,
}: {
  recipient: ReturnType<typeof useArtifactRecipient>
  title: string
  onOpen: () => void
}) {
  const {
    address,
    choice,
    current,
    agent,
    name,
    config,
    installed,
    sending,
    selected,
    running,
    unavailable,
    state,
  } = recipient
  const status = unavailable
    ? "unavailable"
    : state === "stopping"
      ? "stopping"
      : state === "failed"
        ? "unavailable"
        : state === "stopped"
          ? "stopped"
          : running || recipient.sibling
            ? "working"
            : "not running"
  return (
    <div className="dg-recipient">
      <button
        type="button"
        className="dg-chip"
        data-testid="artifact-agent-chip"
        data-state={status}
        aria-label={`Open Agent for ${title}`}
        aria-description={`${name}, ${status}`}
        title={`${name} · ${status} · Open Agent for ${title}`}
        onClick={onOpen}
      >
        <AgentMark agent={agent} size={14} />
        <b>{name}</b>
        {status === "working" || status === "stopping" ? (
          <i className="ds-mk" data-state="work" aria-hidden="true" />
        ) : null}
      </button>
      {address.scope === "project" && !current ? (
        <Popover>
          <PopoverTrigger
            className="q-btn icon sm quiet"
            title="Choose artifact agent"
            aria-label="Choose artifact agent"
            disabled={sending}
          >
            <ChevronDownIcon size={15} aria-hidden="true" />
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="w-[min(360px,calc(100vw-32px))]"
            aria-label="Artifact agent preferences"
          >
            <strong>Artifact agent</strong>
            <AgentLaunchFields
              value={choice}
              onChange={(patch) =>
                rememberArtifactChoice(address, patchArtifactChoice(choice, patch, config))
              }
              installed={installed}
              supported
              scope="Artifact agent"
              nativeOnly
              location={false}
            />
            {unavailable && <p role="status">Choose an available agent for the next request.</p>}
            {selected && (
              <button
                className="q-btn sm"
                type="button"
                onClick={() => forgetArtifactChoice(address)}
              >
                Use default agent
              </button>
            )}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  )
}
