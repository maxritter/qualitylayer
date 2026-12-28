// An artifact's place on the Board, from its ⋯ menu: the ideas it belongs to, and the way to add it to one.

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
  return {
    /** The menu's own button: the links open under it. */
    button,
    item: (
      <DropdownMenuItem onClick={() => setOpen(true)}>
        <Columns3Icon aria-hidden="true" />
        Open on the Board
      </DropdownMenuItem>
    ),
    links: <BoardLinks {...place} menu={{ button, open, onOpen: setOpen }} />,
  }
}
