// The rows of the bars' ⋯ menus: an icon, what it does, and quietly on the right what it is about.

import type { ReactNode } from "react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"

export function MenuEntry({
  icon,
  note,
  children,
  ...item
}: {
  icon: ReactNode
  note?: ReactNode
  children: ReactNode
  disabled?: boolean
  variant?: "default" | "destructive"
  title?: string | undefined
  onClick?: () => void
  "data-testid"?: string
}) {
  return (
    <DropdownMenuItem {...item}>
      {icon}
      {children}
      {note ? <span className="tb-menu-note">{note}</span> : null}
    </DropdownMenuItem>
  )
}

export const MenuHead = ({ children }: { children: ReactNode }) => (
  <p className="tb-menu-head">{children}</p>
)
