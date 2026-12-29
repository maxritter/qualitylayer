// A factory's further actions, in one icon menu at the end of the Studio header.

import { EllipsisIcon, LayersIcon, PlusIcon } from "lucide-react"
import type { ReactElement } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx"

export function FactoryActionsMenu({
  onNewFactory,
  onEject,
}: {
  onNewFactory: () => void
  /** Makes a factory that builds on another one a full copy of its own. */
  onEject?: () => void
}): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="q-btn sm icon"
        aria-label="Factory actions"
        title="Factory actions"
        data-testid="factory-actions"
      >
        <EllipsisIcon size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label="Factory actions">
        <DropdownMenuItem onClick={onNewFactory}>
          <PlusIcon size={14} aria-hidden="true" />
          New factory…
        </DropdownMenuItem>
        {onEject ? (
          <DropdownMenuItem onClick={onEject}>
            <LayersIcon size={14} aria-hidden="true" />
            Eject to full copy…
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
