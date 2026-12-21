// Settings › Models: slimmed to Machine Role Defaults (`ql/planner`, `ql/builder`, `ql/reviewer`,
// `ql/fast`) per installed CLI with vendor marks, model, supported effort, Agent decides, and reset.
// Global Second Opinion pairing matrix removed; review pairings live in each factory. Any custom
// migrated pairings or secondary model overrides stay visible and read-only below.

import { CircleAlertIcon, UserCheckIcon } from "lucide-react"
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
  customPairingExceptions,
  MACHINE_ROLES,
  type MachineRoleMeta,
  machineRoleBinding,
  machineRolePatch,
  resetMachineRolesPatch,
} from "./model-roles.ts"
import { accountOf, agentModels, removedPatch, saveModelPatch, usesOf } from "./models-data.tsx"
import { SettingRow, SettingsGroup, SettingsMore } from "./Rows.tsx"
import "./models.css"

function MachineRoleRow({
  role,
  agent,
  config,
  disabled,
  error,
  onSave,
}: {
  role: MachineRoleMeta
  agent: NativeAgent
  config: Config
  disabled: boolean
  error: string | undefined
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
        error ? (
          <p className="q-mdl-problem" role="alert">
            <CircleAlertIcon className="size-[13px]" aria-hidden="true" />
            {error} The model in use stays.
          </p>
        ) : undefined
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
  const [agent, setAgent] = useState<NativeAgent>(initialAgent ?? "claude-code")
  useEffect(() => {
    if (initialAgent !== undefined) setAgent(initialAgent)
  }, [initialAgent])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ role: string; why: string } | null>(null)

  const account = accountOf(agents.find((row) => row.agent === agent))
  const here = available ?? []
  const models = agentModels(config, agent, here)
  const changedCount = MACHINE_ROLES.filter(
    (role) => machineRoleBinding(config, agent, role.id).changed,
  ).length
  const exceptions = customPairingExceptions(config, agent, here)

  const save = async (roleKey: string, patch: unknown) => {
    if (busy || !permitted) return
    setBusy(true)
    setProblem(null)
    const why = await saveModelPatch(onChange, patch)
    if (why !== null) setProblem({ role: roleKey, why })
    setBusy(false)
  }

  const resetRoles = () => void save("reset", resetMachineRolesPatch(config, agent))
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
              setAgent(next)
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
            disabled={disabled}
            error={problem?.role === role.id ? problem.why : undefined}
            onSave={(patch) => void save(role.id, machineRolePatch(config, agent, role.id, patch))}
          />
        ))}
        <SettingsMore summary="How factories use roles">
          <p className="q-sg-foot">
            Stages ask for <code>ql/planner</code>, <code>ql/builder</code>,{" "}
            <code>ql/reviewer</code>, or <code>ql/fast</code>. Each teammate maps roles to their own
            installed CLIs without changing Git.
          </p>
        </SettingsMore>
      </SettingsGroup>

      {exceptions.length > 0 ? (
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
              <span className="q-sr-value">{item.where}</span>
            </SettingRow>
          ))}
        </SettingsGroup>
      ) : null}

      <div className="q-moved" data-testid="models-pairings-note">
        <UserCheckIcon className="size-[15px] shrink-0" aria-hidden="true" />
        <span className="q-moved-text">
          Second opinion and review pairings live in each factory. Custom migrated pairings stay
          intact in <code>standard.override.yaml</code>.
        </span>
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

      <ModelList key={agent} agent={agent} uses={uses} disabled={disabled} onRemoved={removed} />
    </div>
  )
}
