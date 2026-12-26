// The Screen map: the whole page beside its parts (sections, states) and the variations made from
// them, each a picture that opens in Preview. Links lists what a click on a control leads to.

import {
  ArrowRightIcon,
  CopyPlusIcon,
  FileIcon,
  LinkIcon,
  type LucideIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SearchXIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import type { CanvasScreen } from "../../../core/artifact/canvas-source.ts"
import type {
  CanvasDocument,
  CanvasOperation,
  Placement,
} from "../../../core/artifact/canvas-types.ts"
import type { ArtifactPageInfo } from "../../../core/artifact/format.ts"
import { thumbSrc } from "../../artifacts/thumb-src.ts"
import { Disclosure } from "../../kit/Fold.tsx"
import type { ArtifactManager } from "../ArtifactManage.tsx"
import { IconTool } from "./BarTools.tsx"
import { CanvasPicture } from "./CanvasPicture.tsx"
import { viewLabel } from "./canvas-view.ts"
import type { PictureCache } from "./picture-cache.ts"

type Entry = { screen: CanvasScreen; base: Placement }
type Open = (screen: CanvasScreen, frame: Placement) => void
type Send = (op: CanvasOperation) => void

type Props = {
  pages: readonly ArtifactPageInfo[]
  openSourcePage: (file: string) => void
  refresh: () => void
  attempt: number
  manager: ArtifactManager
  doc: CanvasDocument
  screens: CanvasScreen[]
  cache: PictureCache
  open: Open
  send: Send
  query: string
  setQuery: (q: string) => void
  links: boolean
  readOnly: boolean
  scroll: { current: number }
}

const holds = (words: readonly (string | undefined)[], query: string) =>
  words.join(" ").toLowerCase().includes(query.toLowerCase())

/** A variation as the map shows it: named by its view and the state or part it holds. */
function variationEntries(doc: CanvasDocument): Entry[] {
  return doc.frames.flatMap((base) => {
    const variation = doc.variations.find((v) => v.id === base.source)
    if (!variation) return []
    const id = base.section ?? ""
    const part = variation.screens?.find((s) => s.id === id && s.state === base.state)
    const title = [base.name, part?.title || base.state].filter(Boolean).join(" · ")
    return [{ base, screen: { id, state: base.state, title, elements: part?.elements ?? [] } }]
  })
}

/** The page itself, then its sections, its states and the variations. */
function mapGroups(entries: readonly Entry[], variations: readonly Entry[]) {
  const whole = entries.filter(({ screen }) => !screen.id && !screen.state)
  return {
    whole,
    parts: [
      { name: "Sections", entries: entries.filter(({ screen }) => screen.id && !screen.state) },
      { name: "States", entries: entries.filter(({ screen }) => screen.state) },
      { name: "Variations", entries: variations },
    ].filter((group) => group.entries.length > 0),
  }
}

function MapHeader({
  title,
  count,
  query,
  onQuery,
  children,
}: {
  title: string
  count?: string
  query: string
  onQuery: (query: string) => void
  children: ReactNode
}) {
  return (
    <header>
      <h2>{title}</h2>
      {count ? <span className="av-count">{count}</span> : null}
      <span className="av-space" />
      <label className="av-search">
        <SearchIcon aria-hidden="true" />
        <input
          aria-label="Find a screen"
          value={query}
          placeholder="Find a screen or control"
          onChange={(e) => onQuery(e.target.value)}
        />
      </label>
      {children}
    </header>
  )
}

function SourcePages({
  pages,
  manager,
  query,
  open,
}: {
  pages: readonly ArtifactPageInfo[]
  manager: ArtifactManager
  query: string
  open: (file: string) => void
}) {
  const shown = pages.filter((p) => holds([p.page, p.title, p.group], query))
  return (
    <Disclosure open className="av-pages" head="Source pages" count={pages.length}>
      <div>
        {shown.map((p) => (
          <button
            type="button"
            key={p.file}
            aria-pressed={p.file === manager.file}
            onClick={() => open(p.file)}
          >
            {p.thumb ? (
              // biome-ignore lint/performance/noImgElement: the App's own thumbnail
              <img loading="lazy" alt="" src={thumbSrc(manager.where, p.file, p.thumb)} />
            ) : (
              <FileIcon aria-hidden="true" />
            )}
            <span>
              {p.group ? `${p.group} / ` : ""}
              {p.title || p.page}
            </span>
          </button>
        ))}
      </div>
    </Disclosure>
  )
}

function CardActions({ entry: { screen, base }, send }: { entry: Entry; send: Send }) {
  const from = { from: base.id, section: screen.id, state: screen.state }
  return (
    <footer>
      <button
        type="button"
        aria-label={`Add ${screen.title} to canvas`}
        onClick={() => send({ kind: "place", ...from })}
      >
        <PlusIcon aria-hidden="true" />
        Add to canvas
      </button>
      <button
        type="button"
        aria-label={`Create variation of ${screen.title}`}
        onClick={() => send({ kind: "fork", ...from })}
      >
        <CopyPlusIcon aria-hidden="true" />
        Variation
      </button>
    </footer>
  )
}

type CardProps = {
  manager: ArtifactManager
  doc: CanvasDocument
  screens: CanvasScreen[]
  cache: PictureCache
  attempt: number
  paused: boolean
  links: boolean
  open: Open
  send?: Send
}

function MapCard({ entry, ...props }: CardProps & { entry: Entry }) {
  const { screen, base } = entry
  const frame = { ...base, section: screen.id, state: screen.state, name: screen.title }
  const source = props.doc.variations.find((v) => v.id === base.source)
  const revision = source?.revision ?? props.doc.sourceRevision
  const leads = props.links ? screen.elements.filter((e) => e.to) : []
  return (
    <article>
      <button
        type="button"
        className="av-card"
        aria-label={`Open ${screen.title}`}
        onClick={() => props.open(screen, frame)}
      >
        {props.paused ? (
          <span className="av-picture">
            <span className="av-picture-note">Paused</span>
          </span>
        ) : (
          <CanvasPicture
            key={`${props.attempt}${revision}`}
            settle
            frame={frame}
            manager={props.manager}
            revision={revision}
            cache={props.cache}
          />
        )}
        <b>{viewLabel({ name: screen.title, state: screen.state })}</b>
      </button>
      {leads.map((e) => (
        <div key={e.id} className="av-lead">
          <span>{e.text}</span>
          <ArrowRightIcon aria-hidden="true" />
          <span>{props.screens.find((s) => s.id === e.to)?.title ?? e.to}</span>
        </div>
      ))}
      {props.send ? <CardActions entry={entry} send={props.send} /> : null}
    </article>
  )
}

const entryKey = ({ screen, base }: Entry) =>
  JSON.stringify([base.source, base.id, screen.id, screen.state])

function MapBody({
  groups: { whole, parts },
  ...card
}: CardProps & { groups: ReturnType<typeof mapGroups> }) {
  return (
    <div className="av-mapped" data-whole={whole.length && parts.length ? "" : undefined}>
      {whole.length ? (
        <section className="av-whole">
          {whole.map((entry) => (
            <MapCard key={entryKey(entry)} entry={entry} {...card} />
          ))}
        </section>
      ) : null}
      {parts.length ? (
        <div className="av-parts">
          {parts.map((group) => (
            <section key={group.name}>
              <h3>
                {group.name}
                <span className="av-count">{group.entries.length}</span>
              </h3>
              <div className="av-grid">
                {group.entries.map((entry) => (
                  <MapCard key={entryKey(entry)} entry={entry} {...card} />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function MapNote({
  Icon,
  title,
  children,
}: {
  Icon: LucideIcon
  title: string
  children: ReactNode
}) {
  return (
    <div className="av-empty">
      <Icon aria-hidden="true" />
      <b>{title}</b>
      {children}
    </div>
  )
}

function LinkList({
  doc,
  screens,
  open,
}: {
  doc: CanvasDocument
  screens: CanvasScreen[]
  open: Open
}) {
  const frames = doc.frames.filter((f) => !f.note)
  const rows = doc.links.flatMap((link) => {
    const from = frames.find((f) => f.id === link.frame)
    const to = frames.find((f) => f.id === link.target)
    if (!from || !to) return []
    const inside = doc.variations.find((v) => v.id === from.source)?.screens ?? screens
    const element = inside.flatMap((s) => s.elements).find((e) => e.id === link.element)
    return [{ key: link.frame + link.element, from, to, text: element?.text ?? "Linked control" }]
  })
  if (!rows.length)
    return (
      <MapNote Icon={LinkIcon} title="No links yet">
        <p>Select a control in Design to connect two views.</p>
      </MapNote>
    )
  return (
    <section className="av-links" aria-label="Links between views">
      {rows.map(({ key, from, to, text }) => (
        <div key={key}>
          <b>{viewLabel(from)}</b>
          <span>{text}</span>
          <ArrowRightIcon aria-hidden="true" />
          <button
            type="button"
            onClick={() =>
              open({ id: to.section ?? "", title: to.name, state: to.state, elements: [] }, to)
            }
          >
            {to.name}
          </button>
        </div>
      ))}
    </section>
  )
}

export function ScreenMap(props: Props) {
  const { doc, screens, query, links, manager, scroll } = props
  const [paused, pause] = useState(false)
  const base = doc.frames.find((f) => f.source === "original")
  const entries = base ? screens.map((screen) => ({ screen, base })) : []
  const variations = variationEntries(doc)
  const matches = ({ screen: s }: Entry) =>
    holds([s.title, s.state, s.id, ...s.elements.map((e) => e.text)], query)
  const groups = mapGroups(entries.filter(matches), variations.filter(matches))
  const total = entries.length + variations.length
  const shown = groups.whole.length + groups.parts.reduce((n, g) => n + g.entries.length, 0)
  return (
    <section
      className="av-map"
      ref={(el) => {
        if (el) el.scrollTop = scroll.current
      }}
      onScroll={(e) => {
        scroll.current = e.currentTarget.scrollTop
      }}
    >
      <MapHeader
        title={links ? "Link map" : "Screen map"}
        count={query ? `${shown} of ${total}` : String(total)}
        query={query}
        onQuery={(next) => {
          scroll.current = 0
          props.setQuery(next)
        }}
      >
        <IconTool
          label={paused ? "Resume previews" : "Pause previews"}
          Icon={paused ? PlayIcon : PauseIcon}
          onClick={() => pause(!paused)}
        />
        <IconTool
          label="Refresh"
          Icon={RefreshCwIcon}
          onClick={() => {
            pause(false)
            props.refresh()
          }}
        />
      </MapHeader>
      {props.pages.length > 1 ? (
        <SourcePages
          pages={props.pages}
          manager={manager}
          query={query}
          open={props.openSourcePage}
        />
      ) : null}
      {links ? <LinkList doc={doc} screens={screens} open={props.open} /> : null}
      <MapBody
        groups={groups}
        manager={manager}
        doc={doc}
        screens={screens}
        cache={props.cache}
        attempt={props.attempt}
        paused={paused}
        links={links}
        open={props.open}
        send={props.readOnly ? undefined : props.send}
      />
      {!shown ? (
        <MapNote Icon={SearchXIcon} title={`Nothing matches “${query}”`}>
          <button type="button" className="q-btn sm" onClick={() => props.setQuery("")}>
            Clear search
          </button>
        </MapNote>
      ) : null}
    </section>
  )
}
