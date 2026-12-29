// A long document's sections, to see its shape and jump to a part: a column beside the
// page where the window is wide enough, and where it is not, a slim mark of them at the page's edge.
// A jump goes through the reader's own jump links, so a section inside a fold opens.

import { cn } from "cn"
import { BotIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { sharedValue } from "../hooks.ts"
import { PageEdge } from "../shell/bar-slots.tsx"
import { useMeasured } from "../shell/use-measured.ts"
import {
  OUTLINE_MIN,
  type OutlineEntry,
  outlineOf,
  useActiveSection,
  withAgentsEntry,
  withSectionShow,
} from "./outline-model.ts"

export {
  OUTLINE_MIN,
  type OutlineEntry,
  outlineOf,
  useActiveSection,
  withAgentsEntry,
  withSectionShow,
}

type ListProps = {
  entries: OutlineEntry[]
  active: string | null
  /** `false` says the section is gone, so the list's button keeps the focus. */
  onJump: (slug: string) => unknown
}

function entryTitle(entry: OutlineEntry): string {
  if (entry.tag !== undefined) return `${entry.text} · ${entry.tag}`
  return entry.show === "detail" ? `${entry.text} · working section` : entry.text
}

function OutlineItem({
  entry,
  isActive,
  onJump,
}: {
  entry: OutlineEntry
  isActive: boolean
  onJump: (slug: string) => void
}) {
  return (
    <li className="min-w-0">
      <button
        type="button"
        className={cn(
          "block w-full cursor-pointer truncate rounded-md px-2 py-1 text-left text-[13px] leading-snug text-muted-foreground hover:bg-surface-2 hover:text-foreground",
          entry.level === 3 && "pl-5 text-[12.5px]",
          (entry.show === "detail" || entry.tag !== undefined) && "text-dim",
          isActive && "bg-surface-2 font-medium text-foreground",
        )}
        title={entryTitle(entry)}
        data-show={entry.show}
        aria-current={isActive ? "location" : undefined}
        onClick={() => onJump(entry.slug)}
      >
        {entry.agents === true ? (
          <BotIcon aria-hidden="true" className="mr-1.5 inline size-3.5 align-[-2px]" />
        ) : null}
        {entry.text}
        {entry.show === "detail" && entry.level === 2 ? (
          <span className="ml-1.5 text-[11px] font-normal text-dim" data-testid="detail-tag">
            detail
          </span>
        ) : null}
        {entry.tag !== undefined && entry.level === 2 ? (
          <span
            className="ml-1.5 text-[11px] font-normal text-dim"
            data-testid={entry.agents === true ? "agents-tag" : "generated-tag"}
          >
            {entry.tag}
          </span>
        ) : null}
      </button>
    </li>
  )
}

function OutlineList({ entries, active, onJump }: ListProps) {
  return (
    <ol className="m-0 grid min-w-0 list-none gap-px p-0">
      {entries.map((entry) => (
        <OutlineItem
          key={entry.key}
          entry={entry}
          isActive={active === entry.slug}
          onJump={onJump}
        />
      ))}
    </ol>
  )
}

/** Whether the sections stand beside the page now: then no button has to open them. */
const besideNow = sharedValue(false)

/** Beside the page in a wide window, staying in view while the page scrolls. */
export function OutlineColumn(props: ListProps) {
  const column = useRef<HTMLElement | null>(null)
  useMeasured(column, null, () => besideNow.set((column.current?.offsetWidth ?? 0) > 0))
  useEffect(() => () => besideNow.set(false), [])
  return (
    <nav
      ref={column}
      className="doc-outline"
      aria-label="Sections of this document"
      data-testid="doc-outline"
    >
      <p className="m-0 mb-1.5 px-2 text-[11.5px] font-medium tracking-wide text-muted-foreground uppercase">
        On this page
      </p>
      <OutlineList {...props} />
    </nav>
  )
}

/** The sections as short lines at the page's edge, the one in view darker; a click lists them by name. */
function SectionMarks({ entries, active }: Pick<ListProps, "entries" | "active">) {
  return (
    <span className="doc-marks" aria-hidden="true">
      {entries.slice(0, 16).map(({ key, slug, level }) => (
        <i key={key} data-level={level} data-active={slug === active || undefined} />
      ))}
    </span>
  )
}

/** Where the sections are not beside the page; it also names the file the page shows. */
export function OutlineButton({
  path,
  ...props
}: ListProps & {
  path: string
}) {
  const [open, setOpen] = useState(false)
  const jumped = useRef(false)
  if (besideNow.use()) return null
  return (
    <PageEdge>
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) jumped.current = false
          setOpen(next)
        }}
      >
        <PopoverTrigger
          render={
            <button
              type="button"
              className="doc-edge"
              aria-label="On this page"
              title="On this page: the sections of this document"
              data-testid="outline-button"
            />
          }
        >
          <SectionMarks entries={props.entries} active={props.active} />
        </PopoverTrigger>
        <PopoverContent
          align="end"
          collisionPadding={8}
          finalFocus={() => {
            // The reader owns a chosen heading's jump. Refocusing Sections would scroll it back.
            const keepFocus = !jumped.current
            jumped.current = false
            return keepFocus
          }}
          className="max-h-[min(70dvh,var(--available-height))] w-[min(320px,calc(100vw-16px))] min-w-0 overflow-hidden p-2"
        >
          <p
            className="m-0 mb-1.5 shrink-0 truncate px-2 font-mono text-[11.5px] text-muted-foreground"
            title={path}
            data-testid="doc-path"
          >
            {path}
          </p>
          <div className="min-h-0 overflow-y-auto" data-testid="outline-scroll">
            <OutlineList
              {...props}
              onJump={(slug) => {
                jumped.current = props.onJump(slug) !== false
                setOpen(false)
              }}
            />
          </div>
        </PopoverContent>
      </Popover>
    </PageEdge>
  )
}
