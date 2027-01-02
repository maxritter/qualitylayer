// The version beside an artifact's title: the number is the menu of all of them, and says when a newer one
// came since the person looked.

import { ChevronDownIcon, Columns2Icon } from "lucide-react"
import { useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { AGENT_NAMES, isNativeAgent, type NativeAgent } from "../../core/agents/ids.ts"
import { artifactThumbUrl } from "../api-artifacts.ts"
import { agoPhrase } from "../hooks.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import type { Versions } from "./use-versions.ts"
import "./versions.css"

type Row = Versions["list"][number]

function Who({ row }: { row: Row }) {
  const agent = row.recordedBy?.session?.agent
  const native = agent !== undefined && isNativeAgent(agent) ? (agent as NativeAgent) : undefined
  const who = row.byYou ? "You" : native ? AGENT_NAMES[native] : agent ? "Agent" : undefined
  return (
    <span className="av-who">
      {native && !row.byYou ? <AgentMark agent={native} size={12} /> : null}
      <time dateTime={new Date(row.at).toISOString()} title={new Date(row.at).toLocaleString()}>
        {[agoPhrase(row.at), who].filter(Boolean).join(" · ")}
      </time>
    </span>
  )
}

export function VersionShot({ src }: { src: string | null }) {
  return src ? (
    <img className="av-thumb" src={src} alt="" loading="lazy" />
  ) : (
    <span className="av-thumb" aria-hidden="true" />
  )
}

function VersionRow({
  row,
  viewer,
  onDone,
}: {
  row: Row
  viewer: ArtifactViewer
  onDone: () => void
}) {
  const { versions, folder } = viewer
  const manager = folder.pageManager
  const other = versions.besides(row.version)
  const src = row.thumb && manager ? artifactThumbUrl(manager.where, manager.file, row.thumb) : null
  const [from, to] = [Math.min(row.version, other ?? 0), Math.max(row.version, other ?? 0)]
  return (
    <div className="av-row" data-shown={row.version === versions.shown || undefined}>
      <button
        type="button"
        className="av-pick"
        aria-current={row.version === versions.shown ? "true" : undefined}
        onClick={() => {
          onDone()
          viewer.showVersion(row.version)
        }}
      >
        <VersionShot src={src} />
        <span>
          <span className="av-top">
            v{row.version}
            {row.version === versions.newest ? <span className="av-tag">Current</span> : null}
          </span>
          <span className="av-said" title={row.note ?? row.title}>
            {row.note ?? row.title}
          </span>
          <Who row={row} />
        </span>
      </button>
      {other === undefined ? null : (
        <button
          type="button"
          className="q-btn sm"
          aria-label={`Compare version ${from || "before"} with version ${to}`}
          onClick={() => {
            onDone()
            viewer.compareVersions(from, to)
          }}
        >
          <Columns2Icon size={14} aria-hidden="true" />
          Compare
        </button>
      )}
    </div>
  )
}

export function VersionMenu({ viewer }: { viewer: ArtifactViewer }) {
  const [open, setOpen] = useState(false)
  const { versions } = viewer
  const { list, news, shown } = versions
  const fresh = news !== undefined || viewer.page.waiting !== null
  if (shown === undefined) return null
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className="av-switch"
        data-testid="artifact-versions"
        aria-label={`Version ${shown} of ${list.length}${fresh ? ", a new one since you looked" : ""}. Choose a version`}
        title="Versions"
      >
        {fresh ? <span className="av-dot" /> : null}
        <span>v{shown}</span>
        <ChevronDownIcon size={14} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="av-versions" aria-label="Versions">
        {list.map((row) => (
          <VersionRow key={row.id} row={row} viewer={viewer} onDone={() => setOpen(false)} />
        ))}
      </PopoverContent>
    </Popover>
  )
}

/** A newer version, in words beside the number. */
export function VersionNews({ viewer }: { viewer: ArtifactViewer }) {
  const { versions, page } = viewer
  const { news, newest, drawn } = versions
  if (page.waiting !== null && newest !== undefined)
    return (
      <span className="av-new" role="status">
        <span>{newest === drawn ? "A newer page is here" : `Version ${newest} is here`}</span>
        <button type="button" className="av-link" onClick={viewer.showWaiting}>
          Show it
        </button>
      </span>
    )
  if (!news || versions.comparing || newest === undefined) return null
  return (
    <span className="av-new" role="status">
      <span>New since you looked</span>
      <button
        type="button"
        className="av-link"
        onClick={() => {
          viewer.review.close()
          versions.compareDefault()
        }}
      >
        See what changed
      </button>
    </span>
  )
}
