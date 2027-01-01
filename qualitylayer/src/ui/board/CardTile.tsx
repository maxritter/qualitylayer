// One card on the Board, drawn for the lane it stands in. The whole card opens it; an idea also has
// Start and an archived card Restore, as buttons of their own beside the one that opens the card.

import {
  Archive,
  ArrowRight,
  CircleAlert,
  CircleCheck,
  LockKeyhole,
  Pause,
  Play,
  RotateCcw,
  WifiOff,
} from "lucide-react"
import type { ComponentType, ReactNode } from "react"
import type { BoardCard } from "../../core/board/types.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import {
  CardAgent,
  CardQuestion,
  FactoryChip,
  IdeaBadges,
  IssueChip,
  LabelChip,
  MachineChip,
  SameAs,
  SliceBar,
  StepTrack,
  type WaitingFor,
} from "./CardMarks.tsx"
import { LargeChangeChip, PartOfChip, PartRows, type Parts, PartsCount } from "./PartRows.tsx"
import { agentName, cardStatus, waitingMove } from "./presentation.ts"

/** The card's own button: Start on an idea, Restore on an archived card. */
export type CardMove = { title: string; disabled: boolean; run: () => void }

type CardTileProps = {
  card: BoardCard
  /** The card this one waits for, to ship or to merge, before an agent can take it. */
  waiting?: WaitingFor
  paused?: boolean
  /** Why the agent cannot run where the card does, in Setup's words: "Not installed". */
  agentMissing?: string
  machineLabel?: string
  machineOffline?: boolean
  dragging?: boolean
  onOpen: () => void
  onDrag: () => void
  onDragEnd: () => void
  move?: CardMove
  /** Answers an idea's question with one of its choices. */
  answer?: (choice: string) => void
  /** Moves what the idea holds to the card it repeats. */
  merge?: () => void
  /** The card's project, drawn only when the Board shows several projects. */
  project?: ProjectFacts
  rank?: number
  /** The parts of a large change. */
  parts?: Parts
}

/** What a card's body draws: the tile's props and its project's mark. */
type CardFace = CardTileProps & { tile: ReactNode }

const LANE_CARD = "bb-card"
const LINE = "bb-done"
const FACES: Record<BoardCard["state"], [kind: string, Face: ComponentType<CardFace>]> = {
  idea: [LANE_CARD, IdeaFace],
  scheduled: ["bb-next-card", QueuedFace],
  active: [LANE_CARD, WorkingFace],
  "needs-you": [LANE_CARD, WaitingFace],
  failed: [LANE_CARD, WaitingFace],
  shipped: [LINE, LineFace],
  archived: [LINE, LineFace],
}

export function CardTile(props: CardTileProps) {
  const { card, waiting, dragging, onOpen, onDrag, onDragEnd, project } = props
  const [kind, Face] = FACES[card.state]
  const status = waiting?.words ?? cardStatus(card)
  const tile = project && (
    <ProjectTile letters={project.letters} color={project.color} size="row" label={project.label} />
  )
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a click on a mark with a tooltip opens the card too; the keyboard has the card's own button
    <article
      className={`bb-tile ${kind} ${dragging ? "bb-dragging" : ""}`}
      data-card={card.id}
      draggable={card.state === "idea" || card.state === "scheduled"}
      onClick={(event) => {
        if (!(event.target as Element).closest("button, a")) onOpen()
      }}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", card.id)
        onDrag()
      }}
      onDragEnd={onDragEnd}
    >
      <button
        type="button"
        className="bb-tile-open"
        aria-label={[card.id, card.title, status].filter(Boolean).join(" · ")}
        // Only a lane's own cards draw a long title in full.
        title={kind === LANE_CARD ? undefined : card.title}
        onClick={onOpen}
      />
      <Face {...props} tile={tile} />
    </article>
  )
}

/** The card's first row: project, ID, label, factory and machine, then what stands at its end. */
function CardMeta({ face, children }: { face: CardFace; children?: ReactNode }) {
  const { card, tile, machineLabel, machineOffline } = face
  return (
    <small className="bb-id">
      {tile}
      <span className="bb-id-text">{card.id}</span>
      {face.parts && <LargeChangeChip />}
      <PartOfChip id={card.partOf} />
      <IssueChip issue={card.issue} />
      <LabelChip name={card.label} />
      <FactoryChip factory={card.factory} why={card.factoryWhy} />
      {machineLabel && <MachineChip label={machineLabel} offline={machineOffline} />}
      {children}
    </small>
  )
}

function MoveButton({ card, move }: { card: BoardCard; move?: CardMove }) {
  if (!move) return null
  const [label, Icon] = card.state === "archived" ? ["Restore", RotateCcw] : ["Start", Play]
  return (
    <button
      type="button"
      className="bb-start"
      aria-label={`${label} ${card.id}`}
      title={move.title}
      disabled={move.disabled}
      onClick={move.run}
    >
      <Icon size={12} aria-hidden="true" />
      <span className="bb-start-word">{label}</span>
    </button>
  )
}

function IdeaFace(face: CardFace) {
  const { card, waiting, move } = face
  return (
    <>
      <CardMeta face={face}>
        <MoveButton card={card} move={move} />
      </CardMeta>
      <strong>{card.title}</strong>
      <CardQuestion card={card} answer={face.answer} />
      <SameAs id={card.overlaps} merge={face.merge} />
      <PartRows parts={face.parts} />
      <IdeaBadges card={card} waiting={waiting} />
    </>
  )
}

/** A card at work: its agent and since when, its step, and the slice being built once it is known. */
function WorkingFace(face: CardFace) {
  const { card, parts } = face
  const { slice, now } = card.live ?? {}
  const status = cardStatus(card)
  // A large change is at work in its parts; what its own task does is nothing to look at.
  if (parts && card.stage !== "plan")
    return (
      <>
        <CardMeta face={face}>
          <PartsCount cards={parts.cards} />
        </CardMeta>
        <strong>{card.title}</strong>
        <PartRows parts={parts} />
      </>
    )
  return (
    <>
      <WorkMeta {...face} />
      <strong>{card.title}</strong>
      <small className="bb-card-status bb-working">
        <StepTrack card={card} />
        <span className="bb-status-text" title={status}>
          {status}
        </span>
        {slice && (
          <span className="bb-slice" title={`Slice ${slice.at} of ${slice.of}`}>
            {slice.at} of {slice.of}
          </span>
        )}
      </small>
      {slice && <SliceBar {...slice} />}
      {now && (
        <small className="bb-now" title={now}>
          {now}
        </small>
      )}
      <PartRows parts={parts} />
    </>
  )
}

/** A card that waits for the person: the move it asks for, after what went wrong if something did. */
function WaitingFace(face: CardFace) {
  const { card } = face
  const { trouble, move } = waitingMove(card)
  return (
    <>
      <WorkMeta {...face} />
      <strong>{card.title}</strong>
      {trouble && (
        <small className="bb-card-status bb-danger">
          <CircleAlert size={13} aria-hidden="true" />
          <span className="bb-status-text">{trouble}</span>
        </small>
      )}
      <span className="bb-move">
        <span className="bb-status-text">{move}</span>
        <ArrowRight size={14} aria-hidden="true" />
      </span>
      <PartRows parts={face.parts} />
    </>
  )
}

/** An agent that cannot run names its machine in its tooltip, so the row keeps one chip. */
function WorkMeta(face: CardFace) {
  const { card, agentMissing, machineLabel } = face
  return (
    <CardMeta face={agentMissing ? { ...face, machineLabel: undefined } : face}>
      <CardAgent card={card} missing={agentMissing} machineLabel={machineLabel} />
    </CardMeta>
  )
}

/** A shipped or archived card asks for nothing: one quiet line. */
function LineFace({ card, tile, move }: CardFace) {
  const Icon = card.state === "archived" ? Archive : CircleCheck
  return (
    <>
      <Icon size={14} aria-hidden="true" />
      <span className="bb-done-title">{card.title}</span>
      {tile}
      <small>{card.id}</small>
      <MoveButton card={card} move={move} />
    </>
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
        <LabelChip name={card.label} />
        {machineLabel && <MachineChip label={machineLabel} offline={machineOffline} />}
        <span className="bb-next-end">
          <AgentMark agent={card.agent} />
          {agentName(card.agent)}
        </span>
      </span>
      <span className="bb-next-title">{card.title}</span>
      <QueuedStatus
        waiting={face.waiting?.words}
        machineLabel={machineOffline ? machineLabel : undefined}
        agent={agentMissing && `${agentName(card.agent)} ${agentMissing.toLowerCase()}`}
        paused={paused ? (project ? `Paused · ${project.label}` : "Paused") : undefined}
      />
    </>
  )
}

/** A queued card's one status line, the first that applies: waiting, machine offline, agent missing, paused. */
function QueuedStatus({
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
