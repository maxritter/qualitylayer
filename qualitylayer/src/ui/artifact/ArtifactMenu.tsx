// The ⋯ menu of an artifact: what is looked up or done now and then. First the page that is open, then the
// artifact itself; inside a task the task's own part follows (TaskMoreMenu.tsx).

import {
  Columns2Icon,
  CopyPlusIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  HistoryIcon,
  MaximizeIcon,
  MonitorIcon,
  SmartphoneIcon,
} from "lucide-react"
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
  /** Absent where nothing can be varied, and once the switch in the bar leads there. */
  onVary?: (() => void) | undefined
  onCompare?: (() => void) | undefined
  onSource?: (() => void) | undefined
  /** "20 min ago", beside Source and history. */
  updated: string
  phone: boolean
  onPhone?: (() => void) | undefined
  onFullScreen?: (() => void) | undefined
  onBrowser?: (() => void) | undefined
}

type Entry = [icon: ReactNode, words: string, act: (() => void) | undefined, note?: string]

/** Its heading comes from the menu it stands in: this one, or a task's. */
export function ArtifactMenuItems({
  onVary,
  onCompare,
  onSource,
  updated,
  phone,
  onPhone,
  onFullScreen,
  onBrowser,
}: ArtifactMenuActions) {
  const entries: Entry[] = [
    [<CopyPlusIcon key="vary" aria-hidden="true" />, "Try a variation", onVary],
    [<Columns2Icon key="compare" aria-hidden="true" />, "Compare artboards", onCompare],
    [<HistoryIcon key="source" aria-hidden="true" />, "Source and history", onSource, updated],
    phone
      ? [<MonitorIcon key="wide" aria-hidden="true" />, "Show it at desktop width", onPhone]
      : [<SmartphoneIcon key="phone" aria-hidden="true" />, "Show it at phone width", onPhone],
    [<MaximizeIcon key="full" aria-hidden="true" />, "Full screen", onFullScreen],
    [
      <ExternalLinkIcon key="browser" aria-hidden="true" />,
      "Open in browser",
      offersHostActions() ? onBrowser : undefined,
    ],
  ]
  return (
    <>
      {entries.map(([icon, words, act, note]) =>
        act === undefined ? null : (
          <DropdownMenuItem key={words} onClick={act}>
            {icon}
            {words}
            {note ? (
              <span className="tb-menu-note" aria-hidden="true">
                {note}
              </span>
            ) : null}
          </DropdownMenuItem>
        ),
      )}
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
  /** What belongs to the artifact: its place on the Board, its name, Archive, Delete. */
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
