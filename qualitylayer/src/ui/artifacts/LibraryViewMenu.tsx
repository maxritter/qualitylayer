// The Artifacts list's one View menu: how the artifacts are sorted inside their project, whether they
// are rows or cards, and the way into the archive and to what was recently deleted.

import {
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  LayoutGridIcon,
  ListIcon,
  type LucideIcon,
  ShapesIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from "lucide-react"
import type { ReactNode } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { LibraryTotals } from "./library-derived.ts"
import type { LibraryState } from "./library-state.ts"
import { LIBRARY_SORTS } from "./model.ts"

const LAYOUTS = [
  { id: "list", name: "List", Icon: ListIcon },
  { id: "gallery", name: "Gallery", Icon: LayoutGridIcon },
] as const

type Props = {
  state: LibraryState
  set: (patch: Partial<LibraryState>) => void
  counts: LibraryTotals
}

function Choices({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenuGroup aria-label={label}>
      <p className="lib-view-head" aria-hidden="true">
        {label}
      </p>
      {children}
    </DropdownMenuGroup>
  )
}

function Choice({
  name,
  Icon,
  on,
  onPick,
}: {
  name: string
  Icon?: LucideIcon
  on: boolean
  onPick: () => void
}) {
  return (
    <DropdownMenuItem role="menuitemradio" aria-checked={on} onClick={onPick}>
      {Icon ? <Icon aria-hidden="true" /> : null}
      <span className="flex-1">{name}</span>
      {on ? <CheckIcon aria-hidden="true" /> : null}
    </DropdownMenuItem>
  )
}

/** A place the menu leads to, with how many artifacts are there. */
function Place({
  name,
  Icon,
  count,
  onOpen,
}: {
  name: string
  Icon: LucideIcon
  count: number
  onOpen: () => void
}) {
  return (
    <DropdownMenuItem onClick={onOpen}>
      <Icon aria-hidden="true" />
      <span className="flex-1">{name}</span>
      <span className="lib-view-count">{count}</span>
    </DropdownMenuItem>
  )
}

export function LibraryViewMenu({ state, set, counts }: Props) {
  const archived = state.view === "archived"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className="q-btn sm lib-view"
            aria-label="View"
            title="Sort, layout and archived"
          />
        }
      >
        <SlidersHorizontalIcon size={14} aria-hidden="true" />
        <span className="lib-fold-last">View</span>
        <ChevronDownIcon size={14} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[270px]" data-testid="library-view-menu">
        <Choices label="Sort artifacts by">
          {LIBRARY_SORTS.map(([sort, name]) => (
            <Choice key={sort} name={name} on={state.sort === sort} onPick={() => set({ sort })} />
          ))}
        </Choices>
        <DropdownMenuSeparator />
        <Choices label="Show as">
          {LAYOUTS.map(({ id, name, Icon }) => (
            <Choice
              key={id}
              name={name}
              Icon={Icon}
              on={state.layout === id}
              onPick={() => set({ layout: id })}
            />
          ))}
        </Choices>
        <DropdownMenuSeparator />
        {archived ? (
          <Place
            name="Show the active ones"
            Icon={ShapesIcon}
            count={counts.library}
            onOpen={() => set({ view: "library" })}
          />
        ) : (
          <Place
            name="Show archived"
            Icon={ArchiveIcon}
            count={counts.archived}
            onOpen={() => set({ view: "archived" })}
          />
        )}
        {counts.deleted > 0 ? (
          <Place
            name="Recently deleted"
            Icon={Trash2Icon}
            count={counts.deleted}
            onOpen={() => set({ view: "archived", deletedOpen: true, query: "", project: "" })}
          />
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
