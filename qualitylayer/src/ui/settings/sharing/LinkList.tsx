// Every link that still works, by the page it shows. What a long list needs appears once it outgrows
// one page (DESIGN.md › Settings).

import { LinkIcon, SearchXIcon } from "lucide-react"
import { useState } from "react"
import { findLinks, type LinkShow, pagesOfLinks } from "../../../core/share/link-list.ts"
import type { SharedLink } from "../../../core/share/types.ts"
import { ListPages, PAGE_SIZE } from "../ListPages.tsx"
import { SettingRow, SettingsGroup } from "../Rows.tsx"
import { useClosing } from "./closing.ts"
import { LinkPageRows } from "./LinkRow.tsx"
import { LinkSelection } from "./LinkSelection.tsx"
import { LinkTools } from "./LinkTools.tsx"
import { type FarReading, useChanged, type useLinks } from "./use-links.ts"
import { usePick } from "./use-pick.ts"

const ICON = "size-[15px]"

type Links = ReturnType<typeof useLinks>

/** What is on show: the filter, the pages it leaves and the one page of them. */
function useShown(all: readonly SharedLink[]) {
  const [query, setQuery] = useState("")
  const [show, setShow] = useState<LinkShow>("all")
  const [page, setPage] = useState(0)
  const now = Date.now()
  const live = findLinks(all, { now })
  const shown = findLinks(live, { show, query, now })
  const pages = pagesOfLinks(shown)
  const at = Math.max(0, Math.min(page, Math.ceil(pages.length / PAGE_SIZE) - 1))
  return {
    ...{ live, shown, pages, at, query, show, setPage },
    total: pagesOfLinks(live).length,
    rows: pages.slice(at * PAGE_SIZE, (at + 1) * PAGE_SIZE),
    tidy: findLinks(live, { show: "tidy", now }).length,
    filtered: query !== "" || show !== "all",
    setQuery: (next: string) => {
      setQuery(next)
      setPage(0)
    },
    setShow: (next: LinkShow) => {
      setShow(next)
      setPage(0)
    },
  }
}

type Shown = ReturnType<typeof useShown>

/** How many there are, and one click to those worth tidying up; `still` while links are selected. */
function HeadEnd({ list, still }: { list: Shown; still: boolean }) {
  const on = list.show === "tidy"
  return (
    <span>
      {!still && (on || list.tidy > 0) ? (
        <>
          <button
            type="button"
            className="q-link"
            onClick={() => list.setShow(on ? "all" : "tidy")}
          >
            {on ? "Show all links" : `${list.tidy} open to anyone, no end`}
          </button>
          {" · "}
        </>
      ) : null}
      {list.live.length} online
    </span>
  )
}

function Nothing({ list }: { list: Shown }) {
  if (!list.filtered)
    return (
      <SettingRow
        icon={<LinkIcon className={ICON} />}
        label="No link yet"
        hint="Share on a plan, a result or an artifact makes one. It is listed here until it ends."
      />
    )
  return (
    <SettingRow icon={<SearchXIcon className={ICON} />} label="No link matches">
      <button
        type="button"
        className="q-btn"
        onClick={() => {
          list.setQuery("")
          list.setShow("all")
        }}
      >
        Show all links
      </button>
    </SettingRow>
  )
}

/** Links of other computers come from ShipStatic: while they are missing, the list says so. */
function FarNote({ far, again }: { far: FarReading; again: () => void }) {
  if (far !== "failed" && far !== "loading") return null
  return (
    <p className="q-sg-foot sh-far" role="status">
      {far === "loading" ? (
        "Looking for links from other computers…"
      ) : (
        <>
          Links from other computers could not be read.{" "}
          <button type="button" className="q-link" onClick={again}>
            Try again
          </button>
        </>
      )}
    </p>
  )
}

function ReadyList({ hasKey, links }: { hasKey: boolean; links: Links }) {
  const { here, far, readFar, drop, settle } = links
  const list = useShown([...(here.status === "ready" ? here.links : []), ...far.links])
  const picking = usePick(list.live, { drop, settle })
  // Asking again whether one is gone needs the key.
  const going = hasKey ? list.live.filter(({ deleting }) => deleting) : []
  useClosing(
    going.map(({ id }) => id),
    drop,
  )
  const selecting = picking.phase.at !== "off"
  const changed = useChanged(
    list.rows.filter(([newest]) => !newest.far).map(([newest]) => newest.page),
  )
  const tools = selecting || list.filtered || list.live.length > PAGE_SIZE
  const context = { hasKey, changed, live: list.live, picking: selecting ? picking : null }
  return (
    <SettingsGroup
      title="Your links"
      testId="shared-links"
      end={list.live.length > 0 ? <HeadEnd list={list} still={selecting} /> : undefined}
    >
      {selecting ? (
        <LinkSelection
          picking={picking}
          shown={list.shown}
          onScreen={list.rows.flat()}
          hasKey={hasKey}
        />
      ) : null}
      {tools && !selecting ? <LinkTools {...list} onSelect={picking.start} /> : null}
      {list.rows.length === 0 ? <Nothing list={list} /> : null}
      {list.rows.map((page) => (
        <LinkPageRows
          key={page[0].page}
          {...context}
          page={page}
          onGone={(id) => drop([id])}
          onSlow={(id) => settle([id])}
        />
      ))}
      <FarNote far={far.status} again={() => void readFar()} />
      {list.pages.length > PAGE_SIZE ? (
        <ListPages
          page={list.at}
          total={list.total}
          matched={list.pages.length}
          change={list.setPage}
          noun="share"
          plural="shared pages"
        />
      ) : null}
    </SettingsGroup>
  )
}

export function LinkList({ hasKey, links }: { hasKey: boolean; links: Links }) {
  const { status } = links.here
  if (status === "ready") return <ReadyList hasKey={hasKey} links={links} />
  return (
    <SettingsGroup title="Your links" testId="shared-links">
      {status === "loading" ? (
        <p role="status" className="q-sg-foot">
          Looking for your links…
        </p>
      ) : (
        <SettingRow icon={<LinkIcon className={ICON} />} label="Your links could not be read">
          <button type="button" className="q-btn" onClick={() => void links.read()}>
            Try again
          </button>
        </SettingRow>
      )}
    </SettingsGroup>
  )
}
