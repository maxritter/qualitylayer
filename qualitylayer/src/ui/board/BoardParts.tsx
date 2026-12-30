import {
  Activity,
  Archive,
  Bot,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  ClipboardList,
  Clock3,
  Inbox,
  Layers,
  Lightbulb,
  Link2,
  MessageSquareText,
  PanelsTopLeft,
  StickyNote,
  UserRound,
} from "lucide-react"
import type { ComponentType, ReactNode } from "react"
import type { BoardContext } from "../../core/board/types.ts"

export const BOARD_TABS = [
  ["Overview", Layers],
  ["Inbox", Inbox],
  ["Activity", Activity],
  ["History", Clock3],
] as const
export type BoardTab = (typeof BOARD_TABS)[number][0]

export const LANES = [
  ["Ideas", Lightbulb, "Save an idea to get started."],
  ["With agents", Bot, "Drag an idea here to start planning."],
  ["Needs you", UserRound, "No card waits for you."],
  ["Shipped", CircleCheck, "No shipments yet."],
] as const

export const CONTEXT_ICONS = {
  feedback: MessageSquareText,
  note: StickyNote,
  link: Link2,
  plan: ClipboardList,
  artifact: PanelsTopLeft,
} satisfies Record<BoardContext["kind"], ComponentType<{ size?: number }>>

export const CARD_ICONS = {
  idea: CircleDashed,
  scheduled: Clock3,
  active: CircleDot,
  "needs-you": UserRound,
  shipped: CircleCheck,
  archived: Archive,
  failed: CircleAlert,
}

export function BoardButton({
  children,
  icon: Icon,
  onClick,
  label,
  disabled,
  primary,
  quiet,
  className = "",
}: {
  children?: ReactNode
  icon?: ComponentType<{ size?: number }>
  onClick: () => void
  label?: string
  disabled?: boolean
  primary?: boolean
  quiet?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      className={`q-btn sm ${primary ? "primary" : ""} ${quiet ? "quiet" : ""} ${className}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
    >
      {Icon && <Icon size={15} />}
      {children}
    </button>
  )
}
