import {
  Archive,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Factory,
  LockKeyhole,
  type LucideIcon,
  Monitor,
  Pause,
  WifiOff,
} from "lucide-react"
import type { ReactNode } from "react"
import type { BoardCard, BoardContext } from "../../core/board/types.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import { StepRing } from "../sidebar/StepMark.tsx"
import { CONTEXT_ICONS } from "./BoardParts.tsx"
import { agentName, CONTEXT_NAMES, cardStatus, stepIndex } from "./presentation.ts"

type CardTileProps = {
  card: BoardCard
  blocked: boolean
  waitingToLand?: string
  paused?: boolean
  /** Why the agent cannot run where the card does, in Setup's words: "Not installed". */
  agentMissing?: string
  machineLabel?: string
  machineOffline?: boolean
  dragging?: boolean
  onOpen: () => void
  onDrag: () => void
  onDragEnd: () => void
  /** The card's project, drawn only when the Board shows several projects. */
  project?: ProjectFacts
  rank?: number
}

/** What a card's body draws: the tile's props, its status line and whether it waits. */
type CardFace = CardTileProps & {
  status: string
  /** Waiting for another card or for a merge: the status line shows a lock. */
  held: boolean
  tile: ReactNode
}

export function CardTile(props: CardTileProps) {
  const { card, blocked, waitingToLand, dragging, onOpen, onDrag, onDragEnd, project } = props
  const scheduled = card.state === "scheduled"
  const status = blocked
    ? `Waiting for ${card.dependsOn}`
    : waitingToLand
      ? `Waiting for ${waitingToLand} to merge`
      : cardStatus(card)
  const face = {
    ...props,
    status,
    held: Boolean(blocked || waitingToLand),
    tile: project && (
      <ProjectTile
        letters={project.letters}
        color={project.color}
        size="row"
        label={project.label}
        className="bb-card-project"
      />
    ),
  }
  return (
    <button
      type="button"
      className={`${scheduled ? "bb-next-card" : "bb-card"} ${dragging ? "bb-dragging" : ""}`}
      data-card={card.id}
      onClick={onOpen}
      draggable={card.state === "idea" || scheduled}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", card.id)
        onDrag()
      }}
      onDragEnd={onDragEnd}
    >
      {scheduled ? <QueuedFace {...face} /> : <LaneFace {...face} />}
    </button>
  )
}

function QueuedFace(face: CardFace) {
  const { card, rank, tile, machineLabel, machineOffline, agentMissing, paused, project } = face
  return (
    <>
      {/* As on the other lanes: rank, tile and ID first, the agent at the end. */}
      <span className="bb-next-meta">
        <b>{rank}</b>
        {tile}
        <small>{card.id}</small>
        {machineLabel && <MachineChip label={machineLabel} offline={machineOffline} />}
        <span className="bb-next-end">
          <AgentMark agent={card.agent} />
          {agentName(card.agent)}
        </span>
      </span>
      <span className="bb-next-title" title={card.title}>
        {card.title}
      </span>
      <WaitingStatus
        waiting={face.held ? face.status : undefined}
        machineLabel={machineOffline ? machineLabel : undefined}
        agent={agentMissing && `${agentName(card.agent)} ${agentMissing.toLowerCase()}`}
        paused={paused ? (project ? `Paused · ${project.label}` : "Paused") : undefined}
      />
    </>
  )
}

const STATUS_TONE: Partial<Record<BoardCard["state"], [attention: string, danger: string]>> = {
  "needs-you": ["bb-attention", ""],
  failed: ["", "bb-danger"],
}

function LaneFace({
  card,
  status,
  held,
  tile,
  agentMissing,
  machineLabel,
  machineOffline,
}: CardFace) {
  const idea = card.state === "idea"
  // An agent works the card: neither an idea, shipped nor archived.
  const working = !idea && card.state !== "shipped" && card.state !== "archived"
  const [attention, danger] = STATUS_TONE[card.state] ?? ["", ""]
  return (
    <>
      <small className="bb-id">
        {idea && <Priority priority={card.priority} />}
        {tile}
        <span className="bb-id-text">{card.id}</span>
        <FactoryChip factory={card.factory} />
        {/* An agent that cannot run names its machine in its tooltip, so the row keeps one chip. */}
        {machineLabel && !(agentMissing && working) && (
          <MachineChip label={machineLabel} offline={machineOffline} />
        )}
        {working && <CardAgent card={card} missing={agentMissing} machineLabel={machineLabel} />}
        <ChevronRight className="bb-chevron" size={14} />
      </small>
      <strong>{card.title}</strong>
      {idea && <ContextBadges context={card.context} />}
      {status && (
        <small
          className={`bb-card-status ${attention} ${danger} ${card.state === "active" ? "bb-working" : ""}`}
        >
          <CardStatusIcon card={card} held={held} at={stepIndex(card)} />
          <span className="bb-status-text" title={status}>
            {status}
          </span>
        </small>
      )}
    </>
  )
}

function FactoryChip({ factory }: { factory: BoardCard["factory"] }) {
  if (!factory || factory.id === STANDARD_FACTORY_ID) return null
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-line bg-sunken px-1.5 text-[11px] text-muted-foreground"
      title={`Run with ${factory.id}`}
      data-testid="board-card-factory"
    >
      <Factory size={11} aria-hidden="true" />
      {factory.id.split("/").pop() ?? factory.id}
    </span>
  )
}

/** A queued card's one status line, the first that applies: waiting, machine offline, agent missing, paused. */
function WaitingStatus({
  waiting,
  machineLabel,
  agent,
  paused,
}: {
  waiting?: string
  machineLabel?: string
  /** The agent and what it lacks. */
  agent?: string
  paused?: string
}) {
  const line = (className: string, icon: ReactNode, text: string, titled = true) => (
    <small className={className}>
      {icon}
      <span className="bb-status-text" title={titled ? text : undefined}>
        {text}
      </span>
    </small>
  )
  if (waiting !== undefined) return line("bb-card-status", <LockKeyhole size={13} />, waiting)
  if (machineLabel !== undefined)
    return line("bb-card-status", <WifiOff size={13} />, `Waiting for ${machineLabel}`, false)
  if (agent !== undefined)
    return line("bb-card-status bb-danger", <CircleAlert size={13} />, agent, false)
  if (paused !== undefined) return line("bb-card-status bb-attention", <Pause size={13} />, paused)
  return null
}

function MachineChip({ label, offline }: { label: string; offline?: boolean }) {
  const text = offline ? `${label} · Offline` : label
  return (
    <span className={`bb-machine-chip ${offline ? "bb-machine-offline" : ""}`} title={text}>
      <Monitor size={11} aria-hidden="true" />
      <span>{text}</span>
    </span>
  )
}

function CardAgent({
  card,
  missing,
  machineLabel,
}: {
  card: BoardCard
  missing?: string
  machineLabel?: string
}) {
  return (
    <span
      className="bb-agent"
      title={
        missing
          ? `${agentName(card.agent)} ${missing.toLowerCase()}${machineLabel ? ` on ${machineLabel}` : ""}`
          : undefined
      }
    >
      <AgentMark agent={card.agent} />
      {agentName(card.agent)}
      {missing && <span className="bb-agent-offline">· {missing}</span>}
    </span>
  )
}

const SETTLED_ICONS: Partial<Record<BoardCard["state"], LucideIcon>> = {
  shipped: CircleCheck,
  archived: Archive,
  failed: CircleAlert,
}

/** Waiting shows a lock, shipped a check, archived a box, failed an alert; a card at work shows its three steps. */
function CardStatusIcon({ card, held, at }: { card: BoardCard; held: boolean; at: number }) {
  if (held) return <LockKeyhole size={13} />
  const Settled = SETTLED_ICONS[card.state]
  if (Settled) return <Settled size={13} />
  if (card.state === "idea") return null
  return (
    <span className="bb-mini-track" aria-hidden="true">
      {[0, 1, 2].map((step) => (
        <span key={step} data-who={step > at ? "todo" : undefined}>
          <StepRing size={12} fill={step < at ? 1 : step === at ? 0.5 : 0} />
        </span>
      ))}
    </span>
  )
}

function Priority({ priority }: { priority: BoardCard["priority"] }) {
  const filled = { high: 3, normal: 2, low: 1 }[priority]
  return (
    <span
      className="bb-priority"
      data-priority={priority}
      role="img"
      title={`${priority} priority`}
      aria-label={`${priority} priority`}
    >
      {[1, 2, 3].map((level) => (
        <i key={level} data-filled={level <= filled} style={{ height: 3 + level * 2 }} />
      ))}
    </span>
  )
}

/** Where a context kind reads shorter on a card than its full name. */
const BADGE_NAMES: Partial<Record<BoardContext["kind"], string>> = {
  plan: "Plan",
}

function ContextBadges({ context }: { context: BoardContext[] }) {
  return (
    <small className="bb-context-badges">
      {(Object.keys(CONTEXT_NAMES) as BoardContext["kind"][]).map((kind) => {
        const count = context.filter((item) => item.kind === kind).length
        if (!count) return null
        const Icon = CONTEXT_ICONS[kind]
        const label =
          kind === "feedback"
            ? `${count} ${count === 1 ? "comment" : "comments"}`
            : (BADGE_NAMES[kind] ?? CONTEXT_NAMES[kind])
        return (
          <span key={kind}>
            <Icon size={14} />
            {label}
          </span>
        )
      })}
    </small>
  )
}
