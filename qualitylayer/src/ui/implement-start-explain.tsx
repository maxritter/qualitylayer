import { ChevronRightIcon, InfoIcon, SettingsIcon, SparklesIcon, SplitIcon } from "lucide-react"
import { AGENT_NAMES, type NativeAgent } from "../core/agents/ids.ts"
import {
  AGENT_OWN,
  canSetBuildWorkers,
  modelName,
  offeredModels,
  orchestratorModel,
  stepModels,
} from "../core/agents/model-values.ts"
import { DEFAULT_CONFIG } from "../core/config-values.ts"
import { AGENT_CAPABILITIES } from "../core/run/launch-spec.ts"
import { modelSummary } from "./antigravity-variants.ts"
import { ModelPick } from "./ModelPick.tsx"
import { fromPick, launchModelOptions, toPick } from "./settings/Defaults.tsx"

/** What the card says differs for an agent, from its row in agents.json: question picker, effort, subagent model. */
function buildDifferences(agent: NativeAgent): string[] {
  const capabilities = AGENT_CAPABILITIES[agent]
  return [
    ...(agent === "cursor" ? ["Effort is part of the model"] : []),
    ...(capabilities.picker ? [] : ["Questions as numbered choices"]),
    ...(canSetBuildWorkers(agent) ? [] : ["No subagent model to pick here"]),
  ]
}

export function BuildExplain({ agent, workers }: { agent: NativeAgent; workers: string }) {
  const recommended = orchestratorModel(agent)
  const different = buildDifferences(agent)
  const helpers = workers === AGENT_OWN ? "the agent’s settings" : modelName(agent, workers)
  return (
    <div className="q-start-explain">
      {recommended !== "" ? (
        <p data-testid="build-recommended">
          <SparklesIcon size={13} aria-hidden="true" />
          <span>Recommended · {modelSummary(agent, recommended)} leads the build</span>
        </p>
      ) : null}
      <p data-testid="build-who">
        <SplitIcon size={13} aria-hidden="true" />
        <span>
          {canSetBuildWorkers(agent)
            ? `Independent parts may go to subagents on ${helpers}.`
            : `Writes the code itself; ${AGENT_NAMES[agent]} decides whether to start helpers.`}
        </span>
      </p>
      {different.length ? (
        <div className="q-start-different" data-testid="build-different">
          <InfoIcon size={13} aria-hidden="true" />
          <b>What’s different</b>
          <ul>
            {different.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

export function BuildRoleLine({
  agent,
  workers,
  disabled,
  onPick,
  onDefaults,
}: {
  agent: NativeAgent
  workers: string
  disabled: boolean
  onPick(value: string): void
  onDefaults: (() => void) | null
}) {
  const options = launchModelOptions(
    agent,
    offeredModels(agent, stepModels(agent), [toPick(workers)]),
    DEFAULT_CONFIG.implement.defaults[agent].subagents,
  )
  const name = options.find((option) => option.id === toPick(workers))?.name ?? workers
  return (
    <div className="q-start-role-line">
      {canSetBuildWorkers(agent) ? (
        <details className="q-start-subagents" data-testid="subagent-fold">
          <summary>
            <ChevronRightIcon size={13} aria-hidden="true" />
            <span>Subagent model</span>
            <small>{name}</small>
          </summary>
          <div className="q-model-field">
            <ModelPick
              label="Build subagent model"
              look="row"
              value={toPick(workers)}
              options={options}
              disabled={disabled}
              onChange={(next) => onPick(fromPick(next))}
            />
          </div>
        </details>
      ) : null}
      {onDefaults ? (
        <button
          type="button"
          className="q-link"
          aria-label="Open model defaults in Settings"
          onClick={onDefaults}
        >
          <SettingsIcon size={12} aria-hidden="true" />
          Model defaults
        </button>
      ) : null}
    </div>
  )
}
