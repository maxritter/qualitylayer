// Who works in a stage: each role's agent, model and effort, chosen where they are read. They are this
// computer's choice for every factory, so they stand apart from the factory's own settings and say so.
import { ChevronDownIcon, CircleDashedIcon, SquareTerminalIcon, UserCheckIcon } from "lucide-react"
import { useState } from "react"
import type { FactoryRoleId, FactoryStageDef } from "../../../factory-contracts.ts"
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx"
import { AgentMark } from "../../kit/marks/index.ts"
import { AgentLaunchFields, type AgentLaunchValue } from "../../run/AgentLaunchFields.tsx"
import { availableLaunchAgents } from "../../run/launch-agents.ts"
import { agentForRolePatch, MACHINE_ROLES, machineRolePatch } from "../../settings/model-roles.ts"
import { errorWords } from "../factory-format.ts"
import { Note, Refused, Row, Words } from "./PanelParts.tsx"
import { type AgentLine, agentLines, agentWords } from "./panel-agents.ts"
import type { PanelModel } from "./panel-model.ts"
import { roleModels } from "./role-models.ts"

/** Another agent brings the model and effort it has for the role; the other two are saved for it. */
function patchOf(line: AgentLine, role: FactoryRoleId, patch: Partial<AgentLaunchValue>) {
  const { agent, model, effort } = patch
  if (agent !== undefined) return agent === "other" ? null : agentForRolePatch(agent, role)
  if (!line.agent) return null
  return machineRolePatch(line.agent, role, {
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
  })
}

function useRoleSave(onSettings: PanelModel["onSettings"], onSaved: () => void) {
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<{ message: string; patch: unknown } | null>(null)
  async function save(patch: unknown) {
    if (!onSettings || patch === null) return
    setBusy(true)
    setRefused(null)
    try {
      await onSettings(patch)
      onSaved()
    } catch (cause) {
      setRefused({ message: errorWords(cause, "Could not save."), patch })
    } finally {
      setBusy(false)
    }
  }
  return { busy, refused, save }
}

/** The agent's mark and words, or why it cannot take the role. */
const Says = ({ line }: { line: AgentLine }) => (
  <>
    {line.problem || !line.agent ? (
      <CircleDashedIcon aria-hidden="true" />
    ) : (
      <AgentMark agent={line.agent} size={14} />
    )}
    <span data-mark={line.problem !== null}>{line.problem ?? agentWords(line)}</span>
  </>
)

type RowProps = { line: AgentLine; model: PanelModel; onSaved: () => void }

function RoleRow({ line, role, model, onSaved }: RowProps & { role: FactoryRoleId }) {
  const { settings, onSettings } = model
  const { busy, refused, save } = useRoleSave(onSettings, onSaved)
  const about = MACHINE_ROLES.find(({ id }) => id === role)
  const Icon = about?.icon ?? UserCheckIcon
  const agent = line.agent ?? availableLaunchAgents(settings.installed)[0] ?? "claude-code"
  const value: AgentLaunchValue = { agent, model: line.model, effort: line.effort, runWhere: "app" }
  const words = line.problem ?? agentWords(line)
  return (
    <Row
      icon={<Icon size={15} aria-hidden="true" />}
      name={line.name}
      hint={about?.hint}
      under={
        <>
          {line.notes.length > 0 ? <Note>{line.notes.join(". ")}.</Note> : null}
          {refused ? (
            <Refused words={refused.message} onRetry={() => void save(refused.patch)} />
          ) : null}
        </>
      }
    >
      <Popover>
        <PopoverTrigger
          className="fac-pan-pick"
          title={words}
          aria-label={`${line.name}: ${words}`}
          disabled={!line.changes || onSettings === null}
        >
          <Says line={line} />
          <ChevronDownIcon size={13} aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent align="end" className="fac-pan-agent" aria-label={line.name}>
          <p>
            <b>{line.name}</b> in every factory on this computer
          </p>
          <AgentLaunchFields
            value={value}
            onChange={(patch) => void save(patchOf(line, role, patch))}
            installed={settings.installed}
            supported
            disabled={busy}
            location={false}
            nativeOnly
            models={roleModels(agent, role, line.model)}
            scope={line.name}
          />
        </PopoverContent>
      </Popover>
    </Row>
  )
}

/** A worker the factory or QualityLayer picks the agent for: shown with who decides, not chosen here. */
const WorkerRow = ({ line }: { line: AgentLine }) => (
  <Row
    icon={<UserCheckIcon size={15} aria-hidden="true" />}
    name={line.name}
    under={line.notes.length > 0 ? <Note>{line.notes.join(". ")}.</Note> : null}
  >
    <span className="fac-pan-fixed" title={line.problem ?? agentWords(line)}>
      <Says line={line} />
    </span>
  </Row>
)

export function Who({
  model,
  stage,
  onSaved,
}: {
  model: PanelModel
  stage: FactoryStageDef | null
  onSaved: () => void
}) {
  const { spec, settings, readiness } = model
  const computer = {
    config: settings.config,
    installed: availableLaunchAgents(settings.installed),
    bindings: readiness.bindings,
  }
  const lines = agentLines(computer, spec, stage)
  return (
    <section className="fac-pan-who" aria-label="Who works here">
      {lines.length > 0 ? (
        <p>Who works, in every factory on this computer</p>
      ) : (
        <Row icon={<SquareTerminalIcon size={15} aria-hidden="true" />} name="Runs by itself">
          <Words>No agent needed</Words>
        </Row>
      )}
      {lines.map((line) =>
        line.role ? (
          <RoleRow key={line.name} line={line} role={line.role} model={model} onSaved={onSaved} />
        ) : (
          <WorkerRow key={line.name} line={line} />
        ),
      )}
    </section>
  )
}
