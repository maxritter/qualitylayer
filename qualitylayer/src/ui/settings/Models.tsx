// Settings › Models: slimmed to Machine Role Defaults (`ql/planner`, `ql/builder`, `ql/reviewer`,
// `ql/fast`) per installed CLI with vendor marks, model, supported effort, Agent decides, and reset.
// Standard holds when reviews and second opinions run; who gives one is `secondOpinion.reviewers`, picked
// here per agent. A secondary model someone chose stays visible, with the command that changes it.

import { CircleAlertIcon, CircleDashedIcon, ShapesIcon, UserCheckIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { AGENT_DISPLAY_ORDER, AGENT_NAMES, type NativeAgent } from "../../core/agents/ids.ts"
import {
  builderModels,
  helperRoleModels,
  helpersTakeAliases,
  offeredModels,
  orchestratorModels,
  planModels,
  removeAddedModel,
} from "../../core/agents/model-values.ts"
import type { Config, EffortChoice } from "../../core/config-values.ts"
import { roleAgent } from "../../core/factory/role-agent.ts"
import { AGENT_CAPABILITIES } from "../../core/run/launch-spec.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import type { Api } from "../api.ts"
import { routeHash } from "../hooks.ts"
import { AgentMark } from "../kit/marks/index.ts"
import { customModelAgent, useKnownModels } from "../known-models.ts"
import { ModelPick } from "../ModelPick.tsx"
import { useOptionalRuns } from "../run-context.tsx"
import { Segmented } from "../Segmented.tsx"
import { VariantPick } from "../VariantPick.tsx"
import { useAgentHealth } from "./AgentHealth.tsx"
import type { SaveResult } from "./CommitField.tsx"
import { fromPick, launchEfforts, launchModelOptions, modelOptions, toPick } from "./Defaults.tsx"
import { ModelList } from "./ModelsList.tsx"
import {
  agentForRolePatch,
  customPairingExceptions,
  MACHINE_ROLES,
  type MachineRoleMeta,
  machineRoleBinding,
  machineRolePatch,
  resetMachineRolesPatch,
} from "./model-roles.ts"
import { accountOf, agentModels, removedPatch, saveModelPatch, usesOf } from "./models-data.tsx"
import { Pick, SettingRow, SettingsGroup, SettingsMore } from "./Rows.tsx"
import { SecondOpinionRow } from "./SecondOpinionRow.tsx"
import "./models.css"

/** Which agent takes the role, and the one move that gives it to the agent the page is about. */
function RoleOwner({
  role,
  agent,
  config,
  installed,
  disabled,
  onUse,
}: {
  role: MachineRoleMeta
  agent: NativeAgent
  config: Config
  /** The agents on this computer; undefined until they are known. */
  installed: readonly NativeAgent[] | undefined
  disabled: boolean
  onUse: () => void
}) {
  if (installed === undefined) return null
  const owner = roleAgent(config, role.id, installed)
  const offer = owner.agent !== agent && installed.includes(agent) && config.agents[agent].enabled
  return (
    <span className="q-role-owner" data-testid="role-owner">
      {owner.agent ? (
        <AgentMark agent={owner.agent} size={13} />
      ) : (
        <CircleDashedIcon size={13} aria-hidden="true" />
      )}
      <span>
        {owner.agent ? `Runs on ${AGENT_NAMES[owner.agent]}` : "No agent on this computer"}
        {owner.missing ? " · not installed or turned off" : ""}
      </span>
      {offer ? (
        <button type="button" className="q-link" disabled={disabled} onClick={onUse}>
          Use {AGENT_NAMES[agent]} for this role
        </button>
      ) : null}
    </span>
  )
}

function MachineRoleRow({
  role,
  agent,
  config,
  installed,
  disabled,
  error,
  onUse,
  onSave,
}: {
  role: MachineRoleMeta
  agent: NativeAgent
  config: Config
  installed: readonly NativeAgent[] | undefined
  disabled: boolean
  error: string | undefined
  onUse: () => void
  onSave: (patch: { model?: string; effort?: EffortChoice }) => void
}) {
  const binding = machineRoleBinding(config, agent, role.id)
  const supportedEfforts = AGENT_CAPABILITIES[agent].efforts
  const showEffort = role.hasEffort && supportedEfforts.length > 0
  const isReviewer = role.id === "ql/reviewer"
  const custom = isReviewer && !helpersTakeAliases(agent) ? customModelAgent(agent) : undefined

  const modelOpts = (() => {
    if (role.id === "ql/planner") {
      return launchModelOptions(
        agent,
        offeredModels(agent, planModels(agent), [binding.model]),
        binding.recommendedModel,
      )
    }
    if (role.id === "ql/builder") {
      return launchModelOptions(
        agent,
        offeredModels(agent, orchestratorModels(agent), [binding.model]),
        binding.recommendedModel,
      )
    }
    if (role.id === "ql/reviewer") {
      return modelOptions(
        agent,
        offeredModels(agent, helperRoleModels(agent), [binding.model]),
        binding.recommendedModel,
      )
    }
    return launchModelOptions(
      agent,
      offeredModels(agent, builderModels(agent), [binding.model]),
      binding.recommendedModel,
    )
  })()

  const RoleIcon = role.icon

  return (
    <SettingRow
      testId={`model-role-${role.id.replace("/", "-")}`}
      icon={<RoleIcon className="size-[15px]" />}
      label={role.label}
      hint={
        <>
          {role.hint} <code className="q-role-id">{role.id}</code>
        </>
      }
      below={
        <>
          <RoleOwner {...{ role, agent, config, installed, disabled, onUse }} />
          {error ? (
            <p className="q-mdl-problem" role="alert">
              <CircleAlertIcon className="size-[13px]" aria-hidden="true" />
              {error} The model in use stays.
            </p>
          ) : null}
        </>
      }
    >
      <div className="q-role-picks">
        <VariantPick
          agent={agent}
          label={`${role.id} model in ${AGENT_NAMES[agent]}`}
          look="row"
          custom={custom}
          value={isReviewer ? binding.model : toPick(binding.model)}
          options={modelOpts}
          disabled={disabled}
          onChange={(next) => onSave({ model: isReviewer ? next : fromPick(next) })}
        />
        {showEffort ? (
          <ModelPick
            look="row"
            label={`${role.id} effort in ${AGENT_NAMES[agent]}`}
            value={toPick(binding.effort)}
            options={launchEfforts(agent)}
            disabled={disabled}
            onChange={(next) => onSave({ effort: fromPick(next) as EffortChoice })}
          />
        ) : null}
      </div>
    </SettingRow>
  )
}

/** The agent a new standalone artifact starts with. */
function ArtifactAgentGroup({
  config,
  here,
  disabled,
  problem,
  onPick,
}: {
  config: Config
  here: readonly NativeAgent[]
  disabled: boolean
  problem: string | undefined
  onPick: (artifactAgent: string) => void
}) {
  return (
    <SettingsGroup title="New standalone artifacts" testId="models-artifact">
      <SettingRow
        icon={<ShapesIcon className="size-[15px]" />}
        label="Agent"
        hint="Uses this agent’s planning model and effort."
      >
        <Pick
          label="Agent for new standalone artifacts"
          disabled={disabled}
          value={config.artifactAgent ?? "planner"}
          options={[
            { id: "planner", name: "Follow Planner" },
            ...AGENT_DISPLAY_ORDER.filter(
              (a) => here.includes(a) || a === config.artifactAgent,
            ).map((id) => ({
              id,
              name: AGENT_NAMES[id],
              icon: <AgentMark agent={id} size={14} />,
            })),
          ]}
          onChange={onPick}
        />
      </SettingRow>
      {problem !== undefined ? <p role="alert">{problem}</p> : null}
    </SettingsGroup>
  )
}

/** Pairings a migration kept that no role here covers, each with where it is saved. */
function MigratedExceptions({
  exceptions,
}: {
  exceptions: ReturnType<typeof customPairingExceptions>
}) {
  return (
    <SettingsGroup
      title="Custom migrated exceptions"
      testId="models-custom-exceptions"
      end={`${exceptions.length} preserved`}
    >
      {exceptions.map((item) => (
        <SettingRow
          key={item.id}
          icon={<UserCheckIcon className="size-[15px]" />}
          label={item.label}
          hint={item.detail}
        >
          {item.command ? (
            <code className="q-sr-value q-mdl-command" title="Saved in QualityLayer’s config.json">
              {item.where}
            </code>
          ) : (
            <span className="q-sr-value">{item.where}</span>
          )}
        </SettingRow>
      ))}
    </SettingsGroup>
  )
}

/** Where reviews and second opinions are decided: Standard, opened on the current project. */
function StandardDecidesNote({ projectId }: { projectId: string | undefined }) {
  return (
    <div className="q-moved" data-testid="models-pairings-note">
      <UserCheckIcon className="size-[15px] shrink-0" aria-hidden="true" />
      <span className="q-moved-text">Standard decides when reviews and second opinions run.</span>
      <span className="q-moved-actions">
        <a
          className="q-btn"
          href={routeHash({
            view: "factories",
            factoryId: STANDARD_FACTORY_ID,
            ...(projectId ? { project: projectId } : {}),
          })}
        >
          Open ql/standard
        </a>
      </span>
    </div>
  )
}

export function ModelsTab({
  config,
  api,
  onChange,
  initialAgent,
  onAgent,
  available,
  projectId,
  permitted: allowed,
}: {
  config: Config
  permitted?: boolean
  api?: Pick<Api, "agentHealth" | "checkAgents">
  onChange: (patch: unknown) => SaveResult
  initialAgent?: NativeAgent
  onAgent?: (agent: NativeAgent) => void
  available?: readonly NativeAgent[] | undefined
  projectId?: string
}) {
  useKnownModels()
  const support = useOptionalRuns()?.support?.canConfigure === true
  const permitted = allowed ?? support
  const { agents } = useAgentHealth(api)
  const [picked, setPicked] = useState(initialAgent)
  useEffect(() => {
    if (initialAgent !== undefined) setPicked(initialAgent)
  }, [initialAgent])
  // Until the person picks one, the page is about an agent they have.
  const agent = picked ?? AGENT_DISPLAY_ORDER.find((id) => available?.includes(id)) ?? "claude-code"
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ role: string; why: string } | null>(null)

  const account = accountOf(agents.find((row) => row.agent === agent))
  const here = available ?? []
  const models = agentModels(config, agent, here)
  const changedCount = MACHINE_ROLES.filter(
    (role) => machineRoleBinding(config, agent, role.id).changed,
  ).length
  const exceptions = customPairingExceptions(config, agent)

  const save = async (roleKey: string, patch: unknown) => {
    if (busy || !permitted) return
    setBusy(true)
    setProblem(null)
    const why = await saveModelPatch(onChange, patch)
    if (why !== null) setProblem({ role: roleKey, why })
    setBusy(false)
  }

  const resetRoles = () => void save("reset", resetMachineRolesPatch(agent))
  const uses = (id: string) => usesOf(models, agent, id)
  const removed = (id: string) => {
    removeAddedModel(agent, id)
    const patch = removedPatch(models, agent, id)
    if (Object.keys(patch).length > 0) void save("reset", patch)
  }

  const disabled = !permitted || busy

  return (
    <div className="q-sgs q-mdl" data-testid="models">
      <SettingsGroup title="Agent" end={account} testId="models-agent">
        <div className="q-model-agent-pick">
          <Segmented
            size="md"
            label="Agent whose role defaults you set"
            value={agent}
            options={AGENT_DISPLAY_ORDER.map((id) => ({
              id,
              label: AGENT_NAMES[id],
              icon: <AgentMark agent={id} size={14} />,
            }))}
            onChange={(next) => {
              setPicked(next)
              setProblem(null)
              onAgent?.(next)
            }}
          />
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="Machine role defaults"
        testId="models-roles"
        end={
          changedCount === 0 ? (
            "All recommended"
          ) : (
            <>
              <span className="whitespace-nowrap">{changedCount} changed</span>
              <button type="button" className="q-link" disabled={disabled} onClick={resetRoles}>
                Reset to recommended
              </button>
            </>
          )
        }
      >
        {MACHINE_ROLES.map((role) => (
          <MachineRoleRow
            key={role.id}
            role={role}
            agent={agent}
            config={config}
            installed={available}
            disabled={disabled}
            onUse={() => void save(role.id, agentForRolePatch(agent, role.id))}
            error={problem?.role === role.id ? problem.why : undefined}
            onSave={(patch) => void save(role.id, machineRolePatch(agent, role.id, patch))}
          />
        ))}
        <SettingsMore summary="How factories use roles">
          <p className="q-sg-foot">
            Stages ask for <code>ql/planner</code>, <code>ql/builder</code>,{" "}
            <code>ql/reviewer</code>, or <code>ql/fast</code>. Everyone maps roles to their own
            installed agents without changing Git.
          </p>
        </SettingsMore>
      </SettingsGroup>

      <SettingsGroup title="Second opinion" testId="models-second-opinion">
        <SecondOpinionRow
          agent={agent}
          config={config}
          here={here}
          disabled={disabled}
          error={problem?.role === "second" ? problem.why : undefined}
          onSave={(patch) => void save("second", patch)}
        />
      </SettingsGroup>

      <ArtifactAgentGroup
        config={config}
        here={here}
        disabled={disabled}
        problem={problem?.role === "artifact" ? problem.why : undefined}
        onPick={(artifactAgent) => void save("artifact", { artifactAgent })}
      />
      {exceptions.length > 0 ? <MigratedExceptions exceptions={exceptions} /> : null}

      <StandardDecidesNote projectId={projectId} />

      <ModelList key={agent} agent={agent} uses={uses} disabled={disabled} onRemoved={removed} />
    </div>
  )
}
