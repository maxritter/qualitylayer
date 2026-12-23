// Settings in the sidebar's place: Back to where the person was, a search for a section or a single
// setting, the sections with their icons, and the version at the foot. The page beside it is
// Settings.tsx; the sections and what a search finds are in sections.ts.

import { ChevronLeftIcon, CornerDownRightIcon, SearchIcon } from "lucide-react"
import { Fragment, type KeyboardEvent, useRef, useState } from "react"
import type { UpdateChannel } from "../../core/config-values.ts"
import { releaseOf } from "../../core/update/versions.ts"
import type { UpdateInfo } from "../api.ts"
import { askReveal } from "./reveal.ts"
import { findSettings, RUN_ENDS } from "./sections.ts"

/**
 * The line at the foot of the sidebar: an update that is ready, else the release with its channel
 * (Beta) or that it is up to date. Before the version is known, the server's version or nothing.
 */
export function versionLine(
  info: UpdateInfo | null,
  channel: UpdateChannel,
  fallback: string | undefined,
): string {
  if (info === null) return fallback ?? ""
  if (info.available !== null) return `${info.available} is ready`
  const release = releaseOf(info.current)
  if (info.withheld !== undefined) return `${release} · ${info.withheld.version} is out`
  return channel === "beta" ? `${release} · Beta` : `${release} · up to date`
}

/** The arrow keys, Home and End move between the buttons of the list. */
function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const target = { ArrowDown: 1, ArrowUp: -1 }[event.key]
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button"))
  const at = buttons.indexOf(document.activeElement as HTMLElement)
  if (at === -1) return
  let to: number | undefined
  if (event.key === "Home") to = 0
  else if (event.key === "End") to = buttons.length - 1
  else if (target !== undefined) to = Math.min(Math.max(at + target, 0), buttons.length - 1)
  if (to === undefined) return
  event.preventDefault()
  buttons[to]?.focus()
}

export function SettingsNav({
  tab,
  onGo,
  onBack,
  status,
}: {
  /** The section on show. */
  tab: string
  onGo: (tab: string) => void
  onBack: () => void
  /** The version line at the foot; empty hides it. */
  status: string
}) {
  const [query, setQuery] = useState("")
  const list = useRef<HTMLElement>(null)
  const hits = findSettings(query)
  const first = hits[0]

  const pickRow = (section: string, row: string) => {
    askReveal(section, row)
    onGo(section)
  }
  const onFind = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && query !== "") {
      event.preventDefault()
      event.stopPropagation()
      setQuery("")
    } else if (event.key === "ArrowDown") {
      event.preventDefault()
      list.current?.querySelector("button")?.focus()
    } else if (event.key === "Enter" && first !== undefined && !event.nativeEvent.isComposing) {
      const row = first.rows[0]
      if (row !== undefined) pickRow(first.section.id, row)
      else onGo(first.section.id)
    }
  }

  return (
    <aside
      className="q-side q-set-nav @container/side min-w-0"
      aria-label="Settings"
      data-testid="settings-nav"
    >
      <button type="button" className="q-set-back" onClick={onBack}>
        <ChevronLeftIcon className="size-4" aria-hidden="true" />
        Back
      </button>
      <label className="pj-find">
        <SearchIcon className="size-[13px] shrink-0" aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder="Find a setting"
          aria-label="Find a setting"
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onFind}
        />
      </label>
      <nav ref={list} className="q-set-list" aria-label="Settings sections" onKeyDown={moveFocus}>
        {hits.map(({ section, rows }) => (
          <Fragment key={section.id}>
            <button
              type="button"
              className="q-sitem"
              aria-current={tab === section.id ? "page" : undefined}
              onClick={() => onGo(section.id)}
            >
              <section.icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="title">{section.label}</span>
            </button>
            {rows.map((row) => (
              <button
                key={row}
                type="button"
                className="q-sitem q-set-hit"
                onClick={() => pickRow(section.id, row)}
              >
                <CornerDownRightIcon className="size-[13px] shrink-0" aria-hidden="true" />
                <span className="title">{row}</span>
              </button>
            ))}
            {query.trim() === "" && RUN_ENDS.includes(section.id) ? (
              <hr className="q-set-sep" />
            ) : null}
          </Fragment>
        ))}
        {hits.length === 0 ? (
          <p className="q-set-none">No setting matches “{query.trim()}”.</p>
        ) : null}
      </nav>
      {tab !== "about" && status !== "" ? (
        <div className="q-foot">
          <button type="button" className="q-set-ver" title={status} onClick={() => onGo("about")}>
            {status}
          </button>
        </div>
      ) : null}
    </aside>
  )
}
