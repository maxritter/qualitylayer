// The one row above a long list: find a link, show some of them, or begin to select.

import {
  CalendarClockIcon,
  GlobeIcon,
  InfinityIcon,
  LinkIcon,
  ListChecksIcon,
  ListFilterIcon,
  LockIcon,
  MonitorIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { LinkShow } from "../../../core/share/link-list.ts"
import { FieldSelect } from "../../kit/FieldSelect.tsx"
import "../list-pages.css"

const SHOWS: { value: LinkShow; label: string; icon: ReactNode }[] = [
  { value: "all", label: "All links", icon: <LinkIcon size={14} /> },
  { value: "tidy", label: "Open to anyone, no end", icon: <GlobeIcon size={14} /> },
  { value: "open", label: "Open to anyone", icon: <GlobeIcon size={14} /> },
  { value: "locked", label: "With password", icon: <LockIcon size={14} /> },
  { value: "none", label: "No end date", icon: <InfinityIcon size={14} /> },
  { value: "week", label: "End within a week", icon: <CalendarClockIcon size={14} /> },
  { value: "far", label: "From other computers", icon: <MonitorIcon size={14} /> },
]

export type Finding = {
  query: string
  show: LinkShow
  setQuery: (next: string) => void
  setShow: (next: LinkShow) => void
}

export function LinkTools({
  query,
  show,
  setQuery,
  setShow,
  onSelect,
}: Finding & { onSelect: () => void }) {
  return (
    <div className="sh-tools">
      <div className="q-md-find">
        <SearchIcon size={14} aria-hidden="true" />
        <Input
          type="text"
          role="searchbox"
          aria-label="Find a link"
          placeholder="Title, project or address"
          value={query}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || query === "") return
            event.preventDefault()
            event.stopPropagation()
            setQuery("")
          }}
        />
        {query === "" ? null : (
          <button
            type="button"
            className="sh-clear"
            aria-label="Clear search"
            onClick={() => setQuery("")}
          >
            <XIcon size={13} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="sh-show">
        <FieldSelect
          label="Show"
          icon={<ListFilterIcon aria-hidden="true" />}
          value={show}
          options={SHOWS}
          onChange={setShow}
        />
      </div>
      <Button variant="outline" onClick={onSelect}>
        <ListChecksIcon aria-hidden="true" />
        Select
      </Button>
    </div>
  )
}
