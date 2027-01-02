// The ⋯ menu of an artifact: what is looked up or done now and then. First the page that is open, then the
// artifact itself; inside a task the task's own part follows (TaskMoreMenu.tsx).

import { CopyPlusIcon, EllipsisIcon, ExternalLinkIcon, LayersIcon } from "lucide-react"
import type { ReactNode, Ref } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { offersHostActions } from "../machines/framed.ts"
import "../shell/task-bar.css"

export type ArtifactMenuActions = {
  /** Absent where nothing can be varied. */
  onVary?: (() => void) | undefined
  /** Absent without an older page beside it that could be joined. */
  onJoin?: (() => void) | undefined
  onBrowser?: (() => void) | undefined
}

/** Its heading comes from the menu it stands in: this one, or a task's. */
export function ArtifactMenuItems({ onVary, onJoin, onBrowser }: ArtifactMenuActions) {
  return (
    <>
      {onVary ? (
        <DropdownMenuItem onClick={onVary}>
          <CopyPlusIcon aria-hidden="true" />
          Try another idea beside it
        </DropdownMenuItem>
      ) : null}
      {onJoin ? (
        <DropdownMenuItem onClick={onJoin}>
          <LayersIcon aria-hidden="true" />
          Is a newer version of…
        </DropdownMenuItem>
      ) : null}
      {onBrowser && offersHostActions() ? (
        <DropdownMenuItem onClick={onBrowser}>
          <ExternalLinkIcon aria-hidden="true" />
          Open in browser
        </DropdownMenuItem>
      ) : null}
    </>
  )
}

export function ArtifactMenu({
  children,
  own,
  ref,
}: {
  /** What belongs to the page that is open. */
  children: ReactNode
  /** What belongs to the artifact: its name, Archive, Delete. */
  own?: ReactNode
  ref?: Ref<HTMLButtonElement>
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            ref={ref}
            type="button"
            className="tb-ic"
            aria-label="More: this artifact"
            title="More: this artifact"
            data-testid="artifact-actions"
          />
        }
      >
        <EllipsisIcon size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="tb-menu">
        <p className="tb-menu-head">This artifact</p>
        {children}
        {own ? (
          <>
            <DropdownMenuSeparator />
            {own}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
