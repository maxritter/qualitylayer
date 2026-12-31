import { Check } from "lucide-react"
import type { ReactNode } from "react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"

/** One choice of a Board menu: its mark, its name, how many cards it shows, and a check on the chosen one. */
export function MenuChoice({
  icon,
  name,
  count,
  on,
  pick,
}: {
  icon: ReactNode
  name: string
  count?: number
  on: boolean
  pick: () => void
}) {
  return (
    <DropdownMenuItem role="menuitemradio" aria-checked={on} onClick={pick}>
      {icon}
      {name}
      <span className="bb-menu-end">
        {count ? <small>{count}</small> : null}
        {on && <Check size={14} aria-hidden="true" />}
      </span>
    </DropdownMenuItem>
  )
}
