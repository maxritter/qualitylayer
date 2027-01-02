// Row and card list rendering for ArtifactsPage.

import { ArchiveIcon, ChevronRightIcon, FileIcon, FolderIcon, MonitorIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { fullText } from "@/components/ui/cut-text"
import { lastingDoc } from "../../core/artifact/format.ts"
import type { Api } from "../api.ts"
import { DEFAULT_WIDTH } from "../artifact/ArtifactPage.tsx"
import { ArtifactPageFrame } from "../artifact/ArtifactPageFrame.tsx"
import { agoPhrase, type Route } from "../hooks.ts"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import { ArtifactCard, CardComments, CardVersion, Changing } from "./ArtifactCard.tsx"
import { DraftActions } from "./DraftActions.tsx"
import { FavoriteButton } from "./FavoriteButton.tsx"
import { rowFavoriteKey } from "./favorites.ts"
import { LibraryActions, type LibraryProject } from "./LibraryActions.tsx"
import type { LibraryState } from "./library-state.ts"
import { type LibraryGroup, type LibraryRow, lastingTime, pagesWord } from "./model.ts"

const PREVIEW_WIDTH = 280
const PREVIEW_HEIGHT = 175

type ReadableRow = Exclude<LibraryRow, { kind: "broken" }>

/** The artifact's own page, drawn small in the sandboxed frame; read only when the preview opens. */
function LivePreview({
  api,
  owner,
  file,
  title,
}: {
  api: Api
  owner: string
  file: string
  title: string
}) {
  const [html, setHtml] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api
      .artifactPage({ scope: "project", id: owner }, file)
      .then((text) => live && setHtml(text))
      .catch((cause: Error) => live && setError(cause.message))
    return () => {
      live = false
    }
  }, [api, owner, file])
  const scale = PREVIEW_WIDTH / DEFAULT_WIDTH
  return (
    <span className="lib-pv-thumb" data-testid="library-preview-frame">
      {error !== null ? (
        <span className="lib-pv-note" role="status">
          The page could not be drawn: {error}
        </span>
      ) : html === null ? (
        <span className="lib-pv-note" role="status" aria-busy="true">
          Drawing the page…
        </span>
      ) : (
        <ArtifactPageFrame
          html={html}
          title={`${title}, a preview`}
          width={DEFAULT_WIDTH}
          height={Math.ceil(PREVIEW_HEIGHT / scale)}
          scale={scale}
          className="lib-pv-frame"
        />
      )}
    </span>
  )
}

function LastingRowContext({
  row,
  go,
}: {
  row: Extract<LibraryRow, { kind: "lasting" }>
  go: (route: Route) => void
}) {
  if (row.artifact.archivedAt !== undefined)
    return (
      <span className="lib-dim">
        <ArchiveIcon aria-hidden="true" className="size-3" />
        archived
      </span>
    )
  if (row.artifact.changing.length > 0) return <Changing row={row} go={go} />
  if (!row.own) {
    const first = row.alsoIn[0]
    return (
      <span className="lib-dim">
        from{" "}
        <ProjectTile
          letters={first?.letters ?? ""}
          color={first?.color ?? "gray"}
          size="row"
          label={first?.label}
        />
        {first?.label}
      </span>
    )
  }
  if (row.alsoIn.length === 0) return null
  return (
    <span className="lib-dim">
      also in{" "}
      {row.alsoIn.map((p) => (
        <span key={p.id} className="lib-also">
          <ProjectTile letters={p.letters} color={p.color} size="row" />
          {p.label}
        </span>
      ))}
    </span>
  )
}

function RowContext({ row, go }: { row: ReadableRow; go: (route: Route) => void }) {
  if (row.kind === "personal")
    return (
      <span className="lib-dim">
        <MonitorIcon aria-hidden="true" className="size-3" />
        only on this computer
      </span>
    )
  return <LastingRowContext row={row} go={go} />
}

function RowPreview({
  row,
  previewId,
  location,
  api,
  set,
  go,
  open,
}: {
  row: ReadableRow
  previewId: string
  location: string
  api: Api
  set: (patch: Partial<LibraryState>) => void
  go: (route: Route) => void
  open: (row: LibraryRow) => void
}) {
  const pages = row.kind === "lasting" ? row.artifact.pages : []
  const thumbFile =
    row.kind === "lasting"
      ? (row.artifact.pages[0]?.file ?? lastingDoc(row.artifact.name, row.artifact.entry))
      : row.artifact.file
  return (
    <div className="lib-preview" id={previewId}>
      <LivePreview api={api} owner={row.owner} file={thumbFile} title={row.artifact.title} />
      <div className="lib-pv-body">
        {pages.length > 0 ? (
          <div className="lib-pv-pages">
            <FileIcon aria-label="Pages" role="img" className="lib-pv-mark" />
            {pages.map((p) => (
              <button
                key={p.file}
                type="button"
                className="lib-pg"
                onClick={() => {
                  set({ focus: row.key, focusArea: location })
                  go({ view: "artifact", project: row.owner, file: p.file })
                }}
              >
                {p.title}
              </button>
            ))}
          </div>
        ) : null}
        <div className="lib-pv-path" title="Lives in">
          <FolderIcon aria-hidden="true" className="size-[14px]" />
          <code>{row.kind === "lasting" ? row.artifact.folder : row.artifact.file}</code>
        </div>
        <div className="lib-pv-acts">
          <button type="button" className="q-btn sm primary" onClick={() => open(row)}>
            Open artifact
          </button>
          {row.kind === "lasting" && !row.own ? (
            <span className="lib-dim">
              Opens the {row.alsoIn[0]?.label ?? row.owner} artifact; it is only listed here.
            </span>
          ) : null}
        </div>
      </div>
    </div>
  )
}

const rowWhen = (row: ReadableRow, view: LibraryState["view"], now: number): string => {
  if (row.kind !== "lasting") return agoPhrase(row.artifact.updated, now)
  if (row.artifact.archivedAt !== undefined && view === "archived")
    return `archived ${agoPhrase(row.artifact.archivedAt, now)}`
  return agoPhrase(lastingTime(row.artifact), now)
}

function cardProjectLabel(
  row: LibraryRow,
  group: LibraryGroup,
  choices: LibraryProject[],
  favorite: boolean,
): string {
  if (favorite) return choices.find((p) => p.id === row.owner)?.label ?? group.facts.label
  if (row.kind === "lasting" && !row.own) return row.alsoIn[0]?.label ?? row.owner
  return group.facts.label
}

function BrokenRowItem({ row }: { row: Extract<LibraryRow, { kind: "broken" }> }) {
  return (
    <li className="lib-row" data-testid="broken-artifact">
      <div className="lib-grid lib-broken">
        <span />
        <span className="lib-main">
          <b>{row.artifact.name}</b>
          <span className="lib-purpose">It cannot be read: {row.artifact.reason}</span>
        </span>
      </div>
    </li>
  )
}

function LibraryRowItem({
  row,
  group,
  state,
  set,
  now,
  api,
  choices,
  reload,
  go,
  open,
  favorite = false,
}: {
  row: LibraryRow
  group: LibraryGroup
  state: LibraryState
  set: (patch: Partial<LibraryState>) => void
  now: number
  api: Api
  choices: LibraryProject[]
  reload: () => void
  go: (route: Route) => void
  open: (row: LibraryRow) => void
  favorite?: boolean
}) {
  if (row.kind === "broken") return <BrokenRowItem row={row} />

  const location = favorite ? "favorites" : group.facts.id
  const previewKey = `${row.key}@${location}`
  const previewing = state.preview === previewKey
  const previewId = `lib-preview-${previewKey.replace(/[^a-z0-9]/gi, "-")}`
  const title = row.artifact.title
  const ownerPrefix = favorite
    ? `${choices.find((p) => p.id === row.owner)?.label ?? row.owner} · `
    : ""
  const purposeLine = `${ownerPrefix}${row.artifact.purpose || "No description yet."}`
  const pinRow = () =>
    set({ pinned: state.pinned.includes(row.key) ? state.pinned : [...state.pinned, row.key] })
  const listedIn =
    row.kind === "lasting" && !row.own && !favorite ? { listedIn: group.facts.id } : {}

  return (
    <li
      className="lib-row"
      data-open={previewing ? "true" : undefined}
      data-testid="library-row"
      data-library-location={location}
      data-favorite-shortcut={favorite ? "true" : undefined}
    >
      <div className="lib-grid">
        <button
          type="button"
          className="lib-prev"
          aria-expanded={previewing}
          aria-controls={previewId}
          aria-label={`${previewing ? "Hide the preview of" : "Preview"} ${title}`}
          onClick={() => set({ preview: previewing ? null : previewKey })}
        >
          <ChevronRightIcon aria-hidden="true" className="size-[14px]" />
        </button>
        <span className="lib-main">
          <button
            type="button"
            className="lib-title"
            data-lib={row.key}
            {...fullText(title)}
            onClick={() => open(row)}
          >
            {title}
          </button>
          <span className="lib-purpose" {...fullText(purposeLine)}>
            {purposeLine}
          </span>
          {group.kept.includes(row.key) ? (
            <span className="lib-kept" data-testid="library-row-kept">
              Renamed: it no longer matches your search, and stays here until you change it.
            </span>
          ) : null}
        </span>
        <span className="lib-pages">
          <CardVersion version={row.artifact.version} />
          <CardComments row={row} />
          {row.kind === "lasting" ? pagesWord(row.artifact.pages.length) : ""}
        </span>
        <span className="lib-when">{rowWhen(row, state.view, now)}</span>
        <span className="lib-ctx">
          <RowContext row={row} go={go} />
        </span>
        <FavoriteButton id={rowFavoriteKey(row)} title={title} />
        <span className="lib-act">
          {row.kind === "lasting" ? (
            <LibraryActions
              api={api}
              artifact={row.artifact}
              owner={row.owner}
              projects={choices}
              reload={reload}
              go={go}
              {...listedIn}
              onRenamed={pinRow}
            />
          ) : (
            <DraftActions
              api={api}
              artifact={row.artifact}
              owner={row.owner}
              reload={reload}
              go={go}
              onRenamed={pinRow}
            />
          )}
        </span>
      </div>
      {previewing ? (
        <RowPreview
          row={row}
          previewId={previewId}
          location={location}
          api={api}
          set={set}
          go={go}
          open={open}
        />
      ) : null}
    </li>
  )
}

export function LibraryList({
  items,
  location,
  favorite = false,
  state,
  set,
  now,
  api,
  choices,
  reload,
  go,
  open,
}: {
  items: { row: LibraryRow; group: LibraryGroup }[]
  location: string
  favorite?: boolean
  state: LibraryState
  set: (patch: Partial<LibraryState>) => void
  now: number
  api: Api
  choices: LibraryProject[]
  reload: () => void
  go: (route: Route) => void
  open: (row: LibraryRow, location: string) => void
}) {
  if (state.layout === "gallery")
    return (
      <ul className="lib-cards" aria-label={favorite ? "Favorites as cards" : "Artifacts as cards"}>
        {items.map(({ row, group }) => (
          <ArtifactCard
            key={`${row.key}@${location}`}
            row={row}
            projectLabel={cardProjectLabel(row, group, choices, favorite)}
            listed={row.kind === "lasting" && !row.own && !favorite}
            listedIn={group.facts.id}
            favorite={favorite}
            location={location}
            archivedView={state.view === "archived"}
            kept={group.kept.includes(row.key)}
            now={now}
            api={api}
            choices={choices}
            reload={reload}
            go={go}
            open={(r) => open(r, location)}
            onRenamed={() =>
              set({
                pinned: state.pinned.includes(row.key) ? state.pinned : [...state.pinned, row.key],
              })
            }
          />
        ))}
      </ul>
    )
  return (
    <ul className="lib-rows">
      {items.map(({ row, group }) => (
        <LibraryRowItem
          key={`${row.key}@${location}`}
          row={row}
          group={group}
          state={state}
          set={set}
          now={now}
          api={api}
          choices={choices}
          reload={reload}
          go={go}
          open={(r) => open(r, location)}
          favorite={favorite}
        />
      ))}
    </ul>
  )
}
