import {
  ChevronDownIcon,
  ImageIcon,
  LayersIcon,
  MoreHorizontalIcon,
  ShapesIcon,
} from "lucide-react"
import type { Artifact } from "../../core/artifact/format.ts"
import type { ArtifactWhere, LastingArtifact, TaskDetail } from "../api.ts"
import type { useArtifactMenus } from "./ArtifactMenus.tsx"
import type { DraftLine, TaskLasting } from "./task-lasting.ts"

type Menus = ReturnType<typeof useArtifactMenus>

const displayNameOf = (artifact: Artifact) =>
  artifact.pages !== undefined
    ? artifact.title || artifact.name
    : artifact.file.replace(/^.*\//, "").replace(/\.html$/, "")

function DraftBaseLine({ line }: { line: DraftLine }) {
  if (line.state === "deleted") {
    return (
      <span className="ir-draft-line" data-testid="draft-line">
        Its base, <b>{line.title}</b>, was deleted from the Library
      </span>
    )
  }
  if (line.state === "missing") {
    return (
      <span className="ir-draft-line" data-testid="draft-line">
        Builds on <b>{line.title}</b>, which is not in the Library
      </span>
    )
  }
  return (
    <span className="ir-draft-line" data-testid="draft-line">
      {line.title}
      {line.state === "archived" ? " (archived)" : ""}
      {line.pages.length > 0 ? ` › ${line.pages.join(", ")}` : ""}
    </span>
  )
}

export function DraftArtifactRow({
  where,
  artifact,
  thumb,
  line,
  lines,
  isCurrent,
  menus,
  onOpen,
}: {
  where: ArtifactWhere
  artifact: Artifact
  /** Its small picture, once one is drawn. */
  thumb: string | undefined
  line: DraftLine | null
  lines: boolean
  isCurrent: boolean
  menus: Menus
  onOpen: (where: ArtifactWhere, artifact: Artifact) => void
}) {
  const name = displayNameOf(artifact)
  const comments = artifact.comments
    ? `${artifact.comments} ${artifact.comments === 1 ? "comment" : "comments"}`
    : ""
  return (
    <div className="ir-file-entry" data-draft={artifact.name}>
      <button
        type="button"
        className="ir-file-row ir-draft-row"
        title={`${artifact.title} · ${artifact.file}`}
        data-testid="artifact-row"
        data-file={artifact.file}
        aria-current={isCurrent ? "page" : undefined}
        onClick={() => onOpen(where, artifact)}
        onContextMenu={(event) => menus.draftMenu(event, artifact)}
      >
        <span className="ir-thumb" aria-hidden="true">
          {thumb !== undefined ? (
            <img src={thumb} alt="" loading="lazy" decoding="async" />
          ) : (
            <ImageIcon size={13} />
          )}
        </span>
        {lines ? (
          <span className="ir-draft-text">
            <span className="ir-draft-name">
              {name}
              {line === null ? (
                <i
                  className="dg-dot ir-new-dot"
                  title="New · not in the Library"
                  data-testid="artifact-new"
                />
              ) : null}
            </span>
            {line !== null ? <DraftBaseLine line={line} /> : null}
          </span>
        ) : (
          <span>{name}</span>
        )}
        <small>{comments}</small>
      </button>
      {menus.enabled ? (
        <button
          type="button"
          className="ir-file-menu"
          aria-label={`Actions for ${name}`}
          onClick={(event) => menus.draftMenu(event, artifact)}
        >
          <MoreHorizontalIcon size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}

function LastingArtifactRow({
  artifact,
  owner,
  subtitle,
  dataKey,
  menus,
}: {
  artifact: LastingArtifact
  owner: string
  subtitle: string | null
  dataKey: string
  menus: Menus
}) {
  return (
    <div className="ir-file-entry" data-lasting={dataKey}>
      <button
        type="button"
        className="ir-file-row ir-draft-row"
        title={`${artifact.title} · ${artifact.folder}`}
        data-testid="lasting-row"
        onClick={() => menus.openInLibrary(owner, artifact)}
        onContextMenu={(event) => menus.lastingMenu(event, artifact, owner)}
      >
        <LayersIcon size={13} aria-hidden="true" />
        <span className="ir-draft-text">
          <span className="ir-draft-name ir-lasting-name">{artifact.title}</span>
          {subtitle !== null ? <span className="ir-draft-line">{subtitle}</span> : null}
        </span>
        <small>
          {artifact.pages.length} {artifact.pages.length === 1 ? "page" : "pages"}
        </small>
      </button>
      {menus.enabled ? (
        <button
          type="button"
          className="ir-file-menu"
          aria-label={`Actions for ${artifact.title}`}
          onClick={(event) => menus.lastingMenu(event, artifact, owner)}
        >
          <MoreHorizontalIcon size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}

export function LastingArtifactsSection({
  task,
  lasting,
  lastingShown,
  named,
  menus,
  onShowAll,
}: {
  task: TaskDetail
  lasting: TaskLasting
  lastingShown: readonly LastingArtifact[]
  named: ReadonlySet<string>
  menus: Menus
  onShowAll: () => void
}) {
  const listed = lasting.artifacts
  const empty = listed.length === 0 && lasting.broken.length === 0 && lasting.also.length === 0
  return (
    <section data-testid="lasting-artifacts" aria-label="Lasting artifacts">
      <h3>
        <span>Library · {task.projectName}</span>
        <a className="q-link ir-all-artifacts" href="#/artifacts">
          All artifacts
        </a>
      </h3>
      {lastingShown.map((artifact) => (
        <LastingArtifactRow
          key={artifact.name}
          artifact={artifact}
          owner={task.project}
          subtitle={named.has(artifact.name) ? "This task drafts on it" : null}
          dataKey={artifact.name}
          menus={menus}
        />
      ))}
      {lasting.broken.map((artifact) => (
        <div
          className="ir-file-row"
          key={artifact.name}
          aria-disabled="true"
          data-testid="lasting-broken"
        >
          <LayersIcon size={13} aria-hidden="true" />
          <span className="ir-draft-text">
            <span className="ir-draft-name">{artifact.name}</span>
            <span className="ir-draft-line">Cannot be read: {artifact.reason}</span>
          </span>
        </div>
      ))}
      {lasting.also.map(({ project, artifact }) => {
        const name = lasting.query.data?.projects.find((p) => p.id === project)?.name ?? project
        return (
          <LastingArtifactRow
            key={`${project}:${artifact.name}`}
            artifact={artifact}
            owner={project}
            subtitle={`From ${name}`}
            dataKey={`${project}:${artifact.name}`}
            menus={menus}
          />
        )
      })}
      {lastingShown.length < listed.length ? (
        <button type="button" className="ir-file-row" onClick={onShowAll}>
          <ChevronDownIcon size={13} aria-hidden="true" />
          <span>{listed.length - lastingShown.length} more</span>
        </button>
      ) : null}
      {empty ? (
        <p className="ir-doc-note ir-library-empty" data-testid="lasting-empty">
          <ShapesIcon size={13} aria-hidden="true" />
          None saved yet
        </p>
      ) : null}
    </section>
  )
}
