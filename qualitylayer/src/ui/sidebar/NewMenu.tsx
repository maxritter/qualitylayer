// The one + that starts new work, in the sidebar's header and the compact top bar. It opens a small menu
// that names each kind with an icon and a line: Task (Feature or bug fix, the workflow), Chat (Free-form,
// no steps) and Review (Current branch or pull request, checked without a Plan or a build). Each opens the same
// New task card with its kind. The menu is the library's, so the arrows, Enter and Esc work as in any menu
// and Esc gives focus back to the +. No keyboard shortcut.

import { ListChecksIcon, MessageSquareIcon, PlusIcon, ScanEyeIcon } from "lucide-react"
import { type ReactNode, useRef, useState } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import "./new-menu.css"

/** What the card is opened for: a Feature or Bugfix (the workflow), a Chat, or a Review of a change that exists. */
export type NewKind = "task" | "chat" | "review"

const KINDS: { kind: NewKind; label: string; hint: string; icon: ReactNode }[] = [
  {
    kind: "task",
    label: "Task",
    hint: "Feature or bug fix",
    icon: <ListChecksIcon aria-hidden="true" />,
  },
  {
    kind: "chat",
    label: "Chat",
    hint: "Free-form, no steps",
    icon: <MessageSquareIcon aria-hidden="true" />,
  },
  {
    kind: "review",
    label: "Review",
    hint: "Current branch or pull request",
    icon: <ScanEyeIcon aria-hidden="true" />,
  },
]

export function NewMenu({
  onPick,
  cardOpen = false,
}: {
  /** The + (the card's focus anchor) and the kind picked. */
  onPick: (anchor: HTMLElement, kind: NewKind) => void
  /** The card is open: the + stays marked, as it did while it opened the card directly. */
  cardOpen?: boolean
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        ref={trigger}
        type="button"
        className="q-btn sm q-newbtn q-newmenu"
        aria-label="New"
        title="New"
        data-new-task-toggle
        data-card-open={cardOpen ? "" : undefined}
        data-testid="new-task-button"
      >
        <PlusIcon className="size-[13px]" aria-hidden="true" />
        <span>New</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={6}
        className="ses-new-menu min-w-52"
        aria-label="New"
      >
        {KINDS.map(({ kind, label, hint, icon }) => (
          <DropdownMenuItem
            key={kind}
            className="ses-new-mi gap-2.5 py-1.5"
            data-kind={kind}
            onClick={() => {
              if (trigger.current !== null) onPick(trigger.current, kind)
            }}
          >
            <span className="ses-new-tile" aria-hidden="true">
              {icon}
            </span>
            <span className="ses-new-text">
              <b>{label}</b>
              <small>{hint}</small>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
