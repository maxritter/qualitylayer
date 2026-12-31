import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CircleCheck,
  Clock3,
  CodeXml,
  Ellipsis,
  Factory,
  LogIn,
  type LucideIcon,
  Monitor,
  Network,
  Play,
  RotateCcw,
  Save,
  ShieldCheck,
  Tag,
} from "lucide-react"
import { Fragment, type RefObject } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { BoardCard } from "../../core/board/types.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { BoardButton } from "./BoardParts.tsx"
import { agentName, cardStatus, stepIndex } from "./presentation.ts"

export function cardHeading(card: BoardCard | undefined): string {
  if (!card) return "New idea"
  if (card.state === "needs-you" && card.status !== "Workflow unavailable") return "Needs you"
  return cardStatus(card) || "Idea"
}

const STEPS = [
  [Network, "Plan"],
  [CodeXml, "Implement"],
  [ShieldCheck, "Verify"],
] as const

function WorkflowTrack({ card }: { card: BoardCard }) {
  const at = stepIndex(card)
  return (
    <fieldset className="bb-track" aria-label="Workflow progress">
      {STEPS.map(([Icon, name], step) => (
        <Fragment key={name}>
          {step > 0 && <i />}
          <span
            aria-current={step === at ? "step" : undefined}
            data-passed={step < at}
            className={card.state === "needs-you" ? "bb-attention" : ""}
          >
            {step < at ? <CircleCheck size={16} /> : <Icon size={16} />}
            {name}
          </span>
        </Fragment>
      ))}
    </fieldset>
  )
}

export function TaskSummary({ card, machineName }: { card: BoardCard; machineName?: string }) {
  const branch = card.remote?.branch ?? card.branch
  return (
    <>
      <div className="bb-task-facts">
        <AgentMark agent={card.agent} />
        {agentName(card.agent)} · {card.priority} priority
        {card.label && (
          <>
            {" · "}
            <Tag size={13} aria-hidden="true" />
            {card.label}
          </>
        )}
        {card.factory ? (
          <>
            {" · "}
            <Factory size={13} aria-hidden="true" />
            {card.factory.id}
          </>
        ) : null}
        {machineName && (
          <>
            {" · "}
            <Monitor size={13} aria-hidden="true" />
            {machineName}
            {branch ? ` · origin/${branch}` : ""}
          </>
        )}
      </div>
      {card.status === "Workflow unavailable" ? (
        <p className="bb-unlinked">
          The linked workflow couldn’t be found. Your idea and its feedback are still here.
        </p>
      ) : (
        card.task && <WorkflowTrack card={card} />
      )}
    </>
  )
}

export function DiscardBar({ keep, discard }: { keep: () => void; discard: () => void }) {
  return (
    <div className="bb-unsaved-bar bb-discard-bar" role="alert">
      <span>Discard unsaved changes?</span>
      <BoardButton className="bb-push" quiet onClick={keep}>
        Keep editing
      </BoardButton>
      <BoardButton className="bb-delete" onClick={discard}>
        Discard
      </BoardButton>
    </div>
  )
}

/** Starting the card, or taking a queued one back: the label and mark for the state it is in. */
function startMove(card: BoardCard, timing: string): [LucideIcon, string] {
  if (card.state === "scheduled") return [ArrowLeft, "Return to Ideas"]
  if (card.state === "failed") return [RotateCcw, "Retry start"]
  return timing ? [Clock3, "Start when available"] : [Play, "Start planning"]
}

/** The card's place among its siblings, when it can be moved from here. */
type CardOrder = { at: number; last: number; moveBy: (delta: -1 | 1) => void }

/** What a person rarely does with an open idea: change its rank by keyboard, or put it away. */
export function CardMenu({
  busy,
  order,
  dialog,
  archive,
}: {
  busy: boolean
  order?: CardOrder
  dialog: RefObject<HTMLDialogElement | null>
  archive: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="q-btn sm icon quiet"
        aria-label="Card actions"
        title="Card actions"
        disabled={busy}
      >
        <Ellipsis size={15} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" container={dialog}>
        {order ? (
          <>
            <DropdownMenuItem disabled={order.at <= 0} onClick={() => order.moveBy(-1)}>
              <ArrowUp aria-hidden="true" />
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={order.at < 0 || order.at >= order.last}
              onClick={() => order.moveBy(1)}
            >
              <ArrowDown aria-hidden="true" />
              Move down
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem onClick={archive}>
          <Archive aria-hidden="true" />
          Archive
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function EditFooter({
  card,
  busy,
  canSave,
  timing,
  startBlocked,
  hint,
  signIn,
  submit,
}: {
  card?: BoardCard
  busy: boolean
  canSave: boolean
  timing: string
  startBlocked: boolean
  hint: string
  /** The chosen agent cannot plan until the person signs in: that move takes Start's place. */
  signIn?: { label: string; open: () => void }
  submit: (op: string) => Promise<void>
}) {
  const scheduled = card?.state === "scheduled"
  const [StartIcon, startLabel] = card ? startMove(card, timing) : [Play, ""]
  return (
    <footer>
      <p className="bb-hint">{hint}</p>
      {signIn && (
        <BoardButton icon={LogIn} disabled={busy} onClick={signIn.open}>
          {signIn.label}
        </BoardButton>
      )}
      {card && !signIn && (
        <BoardButton
          icon={StartIcon}
          disabled={busy || (!scheduled && startBlocked)}
          onClick={() => void submit(scheduled ? "withdraw" : "start")}
        >
          {startLabel}
        </BoardButton>
      )}
      <BoardButton
        primary
        icon={Save}
        disabled={busy || !canSave}
        onClick={() => void submit(card ? "edit" : "create")}
      >
        {card ? "Save" : "Save idea"}
      </BoardButton>
    </footer>
  )
}
