// A factory's further actions, in one icon menu at the end of the Studio header. Permissions
// opens Settings › Permissions on this checkout: its grants cover every factory there, so the page
// lists them all. Its Back returns to this factory.

import { EllipsisIcon, LayersIcon, PlusIcon, ShieldCheckIcon } from "lucide-react"
import type { ReactElement } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx"
import { routeHash } from "../hooks-route.ts"
import { rememberPermissionsReturn } from "../settings/permissions-return.ts"

/** The Permissions page for one checkout, with this factory as the place Back returns to. */
export function openPermissions(
  scope: { projectId: string; checkoutId?: string },
  from: { hash: string; label: string },
): void {
  rememberPermissionsReturn(from)
  window.location.hash = routeHash({
    view: "settings",
    tab: "permissions",
    project: scope.projectId,
    ...(scope.checkoutId ? { checkout: scope.checkoutId } : {}),
  })
}

export function FactoryActionsMenu({
  projectId,
  checkoutId,
  factoryName,
  onNewFactory,
  onEject,
}: {
  projectId: string
  /** The checkout's path as the App registered it; the repository's first checkout when absent. */
  checkoutId?: string
  factoryName: string
  onNewFactory?: () => void
  /** Makes a factory that builds on another one a full copy of its own. */
  onEject?: () => void
}): ReactElement | null {
  if (projectId === "" && !onNewFactory) return null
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
        {onNewFactory ? (
          <DropdownMenuItem onClick={onNewFactory}>
            <PlusIcon size={14} aria-hidden="true" />
            New factory…
          </DropdownMenuItem>
        ) : null}
        {onEject ? (
          <DropdownMenuItem onClick={onEject}>
            <LayersIcon size={14} aria-hidden="true" />
            Eject to full copy…
          </DropdownMenuItem>
        ) : null}
        {projectId === "" ? null : (
          <DropdownMenuItem
            data-testid="factory-permissions"
            onClick={() =>
              openPermissions(
                { projectId, ...(checkoutId ? { checkoutId } : {}) },
                { hash: window.location.hash, label: factoryName },
              )
            }
          >
            <ShieldCheckIcon size={14} aria-hidden="true" />
            Permissions
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
