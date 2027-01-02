// An artifact's place on the Board, from the ⋯ menu of its card: the ideas it belongs to, and the way to add it to one.

import { Columns3Icon } from "lucide-react"
import { useRef, useState } from "react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { BoardLinks } from "../board/BoardLinks.tsx"
import type { Route } from "../hooks.ts"

export function useBoardMenu(place: {
  project: string
  title: string
  go: (route: Route) => void
  target: { file: string; section?: string }
}) {
  const button = useRef<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(false)
  // A card reads the Board only once somebody asks for it.
  const [asked, setAsked] = useState(false)
  return {
    /** The menu's own button: the links open under it. */
    button,
    item: (
      <DropdownMenuItem
        onClick={() => {
          setAsked(true)
          setOpen(true)
        }}
      >
        <Columns3Icon aria-hidden="true" />
        Open on the Board
      </DropdownMenuItem>
    ),
    links: asked ? <BoardLinks {...place} menu={{ button, open, onOpen: setOpen }} /> : null,
  }
}
