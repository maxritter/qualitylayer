import { Factory, Flag, GitBranch, Monitor, Tag } from "lucide-react"
import { useId } from "react"
import { AGENT_DISPLAY_ORDER } from "../../core/agents/ids.ts"
import type { BoardCard, BoardState } from "../../core/board/types.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { approvalSentence, type useTaskFactory } from "../new-task-factory.ts"
import { agentGap, gapWords } from "./agent-words.ts"
import type { BoardTargetMachine } from "./api.ts"
import { dependencyChoices } from "./card-depends.ts"
import { agentOn, type CardDraft, labelsInUse } from "./card-draft.ts"
import { agentName } from "./presentation.ts"

type TaskFactory = ReturnType<typeof useTaskFactory>

type FieldsProps = {
  draft: CardDraft
  edit: (change: Partial<CardDraft>) => void
  card?: BoardCard
  cards: BoardCard[]
  busy: boolean
  machines: BoardTargetMachine[]
  showMachine: boolean
  /** The agents on this Mac, for moving the card back here. */
  localAgents: string[]
  /** This computer's agents and what the others lack; undefined for a card on another machine. */
  board?: Pick<BoardState, "agents" | "agentGaps">
  /** The agents where the card will run, or undefined while that is unknown. */
  agents?: string[]
  factory: TaskFactory
}

function MachineField({ draft, edit, machines, localAgents }: FieldsProps) {
  const { machine, agent } = draft
  const choose = (next: string) => {
    const target = next ? machines.find((m) => m.id === next) : undefined
    edit({
      machine: next,
      branch: "",
      allowOriginBehind: false,
      agent: agentOn(target, localAgents, agent),
    })
  }
  return (
    <label>
      <span>
        <Monitor size={15} />
        Machine
      </span>
      <select aria-label="Machine" value={machine} onChange={(event) => choose(event.target.value)}>
        <option value="">This Mac</option>
        {machines.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
            {m.connected ? "" : " · Offline"}
          </option>
        ))}
        {machine && !machines.some((m) => m.id === machine) && (
          <option value={machine}>{machine} · Offline</option>
        )}
      </select>
    </label>
  )
}

function defaultFactoryLabel({ catalog, defaultName }: TaskFactory) {
  if (catalog) return `Project default · ${defaultName}`
  return catalog === null ? "Project default" : "Loading factories…"
}

function factoryStops({ catalog, detail }: TaskFactory) {
  if (detail) return approvalSentence(detail.spec)
  return catalog === null || detail === null ? "This factory could not be read." : ""
}

function FactoryField({ draft, edit, busy, factory }: FieldsProps) {
  const { factoryId } = draft
  return (
    <label>
      <span>
        <Factory size={15} />
        Run with
      </span>
      <select
        aria-label="Run with"
        data-testid="card-factory-select"
        value={factoryId}
        disabled={busy || !factory.catalog}
        onChange={(event) => edit({ factoryId: event.target.value })}
      >
        <option value="">{defaultFactoryLabel(factory)}</option>
        {factory.entries.map((entry) => (
          <option key={entry.id} value={entry.id} disabled={!entry.valid}>
            {factory.name(entry.id)} ({entry.stageCount} stages)
          </option>
        ))}
        {factoryId && !factory.entries.some((entry) => entry.id === factoryId) && (
          <option value={factoryId}>{factory.name(factoryId)}</option>
        )}
      </select>
      <small>{factoryStops(factory)}</small>
    </label>
  )
}

function LabelField({ draft, edit, cards }: FieldsProps) {
  const list = useId()
  const names = labelsInUse(cards)
  return (
    <label>
      <span>
        <Tag size={15} />
        Label
      </span>
      <input
        aria-label="Label"
        placeholder="Version or topic"
        maxLength={40}
        autoComplete="off"
        list={names.length ? list : undefined}
        value={draft.label}
        onChange={(event) => edit({ label: event.target.value })}
      />
      <datalist id={list}>
        {names.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </label>
  )
}

/** One field for each card this one waits for, and one more to add the next. */
function DependencyField({ draft, edit, card, cards }: FieldsProps) {
  const { dependsOn } = draft
  const more = dependencyChoices(cards, card?.id, "", dependsOn).length > 0
  const slots = !dependsOn.length || more ? [...dependsOn, ""] : dependsOn
  const choose = (at: number, id: string) =>
    edit({ dependsOn: Object.assign([...dependsOn], { [at]: id }).filter(Boolean) })
  return slots.map((chosen, at) => {
    const others = dependsOn.filter((id) => id !== chosen)
    const name = at ? "Also depends on" : "Depends on"
    return (
      <label key={chosen || "next"}>
        <span>
          <GitBranch size={15} />
          {name}
        </span>
        <select
          aria-label={name}
          value={chosen}
          onChange={(event) => choose(at, event.target.value)}
        >
          <option value="">None</option>
          {dependencyChoices(cards, card?.id, chosen, others).map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.id} · {entry.title}
            </option>
          ))}
          {chosen && !cards.some((entry) => entry.id === chosen) && (
            <option value={chosen}>{chosen} · Unavailable</option>
          )}
        </select>
      </label>
    )
  })
}

export function CardFields(props: FieldsProps) {
  const { draft, edit, agents, showMachine, board } = props
  const suffix = (id: string) => {
    const gap = board && agentGap(board, id)
    if (gap) return ` · ${gapWords(gap)}`
    return agents && !agents.includes(id) ? " · Unavailable" : ""
  }
  return (
    <div className="bb-field-group">
      <label>
        <span>
          <Flag size={15} />
          Priority
        </span>
        <select
          value={draft.priority}
          onChange={(event) => edit({ priority: event.target.value as BoardCard["priority"] })}
        >
          <option value="high">High</option>
          <option value="normal">Normal</option>
          <option value="low">Low</option>
        </select>
      </label>
      {showMachine && <MachineField {...props} />}
      <label>
        <span>
          <AgentMark agent={draft.agent} size={15} />
          Planning agent
        </span>
        <select
          aria-label="Planning agent"
          value={draft.agent}
          onChange={(event) => edit({ agent: event.target.value })}
        >
          {AGENT_DISPLAY_ORDER.map((id) => (
            <option key={id} value={id}>
              {agentName(id)}
              {suffix(id)}
            </option>
          ))}
        </select>
      </label>
      <FactoryField {...props} />
      <LabelField {...props} />
      <DependencyField {...props} />
    </div>
  )
}
