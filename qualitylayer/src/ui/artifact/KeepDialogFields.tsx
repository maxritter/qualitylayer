import { GitBranchIcon, MonitorIcon, PlusIcon, ShapesIcon } from "lucide-react"
import type { RefObject } from "react"
import type { Artifact } from "../../core/artifact/format.ts"
import type { Api, KeepResult, Project, ProjectArtifacts, TaskDetail } from "../api.ts"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { InfoHint } from "../kit/InfoHint.tsx"
import { Segmented } from "../Segmented.tsx"
import type { DraftLine } from "./task-lasting.ts"

export type KeepApi = Pick<Api, "keepArtifact"> &
  Partial<Pick<Api, "projects" | "draftOnArtifact" | "alsoShowArtifact">>

/** The draft is one page (a folder has several); a one-page draft is kept as `index.html`. */
const isSinglePage = (draft: Artifact) => draft.pages === undefined

export async function runKeepSubmit(args: {
  api: KeepApi
  task: Pick<TaskDetail, "id" | "project" | "projectName">
  draft: Artifact
  destination: string
  slug: string
  title: string
  purpose: string
  where: "repository" | "mac"
  link: string
  folder: boolean
  pages: string[]
  also: string[]
  others: Project[] | null
  /** The draft goes on as a draft of what it became; a page the person decides on does not. */
  linked: boolean
}): Promise<{ result: KeepResult; notShown: string[] }> {
  const {
    api,
    task,
    draft,
    destination,
    slug,
    title,
    purpose,
    where,
    link,
    folder,
    pages,
    also,
    others,
    linked,
  } = args
  const result = await api.keepArtifact(destination, {
    name: slug,
    title: title.trim(),
    purpose: purpose.trim(),
    where,
    ...(where === "repository" && link.trim() !== "" ? { claudeDesign: link.trim() } : {}),
    ...(folder ? { pages } : {}),
    from: { task: task.id, draft: draft.name },
  })
  const notShown: string[] = []
  if (result.where !== "repository") return { result, notShown }
  if (
    linked &&
    destination === task.project &&
    draft.draftOn === undefined &&
    api.draftOnArtifact !== undefined
  ) {
    await api
      .draftOnArtifact(task.id, {
        draft: draft.name,
        artifact: result.name,
        ...(isSinglePage(draft) ? { page: "index.html" } : {}),
      })
      .catch(() => undefined)
  }
  for (const id of also.filter((each) => each !== destination)) {
    await api
      .alsoShowArtifact?.(id, `${destination}:${result.name}`)
      .catch(() => notShown.push(others?.find((each) => each.id === id)?.name ?? id))
  }
  return { result, notShown }
}

export function KeepBaseNotice({
  base,
  crossBase,
  ownerName,
}: {
  base: DraftLine
  crossBase: boolean
  ownerName: string
}) {
  if (base.state === "deleted" || base.state === "missing") {
    return (
      <p className="kd-base" data-testid="keep-base">
        It built on <b>{base.title}</b>, which is no longer in the Library. Saving makes a new,
        separate artifact.
      </p>
    )
  }
  if (crossBase) {
    return (
      <p className="kd-base" data-testid="keep-base">
        It builds on <b>{base.title}</b> from {ownerName}. Review cannot change another project's
        artifact, so its changes stay in this task. Save a separate copy here, or copy {base.title}{" "}
        into this project from its Library menu first.
      </p>
    )
  }
  return (
    <p className="kd-base" data-testid="keep-base">
      It builds on <b>{base.title}</b>. Its changes go into {base.title} at Verify, where you
      compare them and settle conflicts. Saving here makes a separate artifact; {base.title} is not
      changed.
    </p>
  )
}

export function KeepPagesField({
  draftPages,
  pages,
  noPages,
  onTogglePage,
}: {
  draftPages: NonNullable<Artifact["pages"]>
  pages: readonly string[]
  noPages: boolean
  onTogglePage: (page: string, checked: boolean) => void
}) {
  return (
    <fieldset className="kd-field kd-pages" data-testid="keep-pages">
      <legend>Pages</legend>
      {draftPages.map((each) => (
        <label key={each.page} className="kd-check">
          <input
            type="checkbox"
            checked={pages.includes(each.page)}
            onChange={(event) => onTogglePage(each.page, event.target.checked)}
          />
          {each.title}
        </label>
      ))}
      {noPages ? (
        <span className="kd-bad" role="alert">
          Choose at least one page.
        </span>
      ) : (
        <span className="kd-note">
          The pages take what they use with them: styles, scripts and pictures.
        </span>
      )}
    </fieldset>
  )
}

function AlsoProjectsList({
  others,
  destination,
  also,
  onToggleAlso,
}: {
  others: Project[] | null
  destination: string
  also: readonly string[]
  onToggleAlso: (id: string, checked: boolean) => void
}) {
  if (others === null) {
    return (
      <p className="kd-note" role="status">
        Reading your projects…
      </p>
    )
  }
  const choices = others.filter((each) => each.id !== destination)
  if (choices.length === 0) {
    return <p className="kd-note">There is no other project on this computer.</p>
  }
  return (
    <fieldset className="kd-also" aria-label="Also show in these projects">
      {choices.map((each) => (
        <label key={each.id} className="kd-check">
          <input
            type="checkbox"
            checked={also.includes(each.id)}
            onChange={(event) => onToggleAlso(each.id, event.target.checked)}
          />
          {each.name}
        </label>
      ))}
    </fieldset>
  )
}

export function KeepProjectField({
  projects,
  destination,
  destinationName,
  nameOf,
  onDestination,
  canAlsoShow,
  where,
  asking,
  onToggleAsking,
  others,
  also,
  onToggleAlso,
}: {
  projects: readonly ProjectArtifacts[]
  destination: string
  destinationName: string
  nameOf: (id: string) => string
  onDestination: (next: string) => void
  canAlsoShow: boolean
  where: "repository" | "mac"
  asking: boolean
  onToggleAsking: () => void
  others: Project[] | null
  also: readonly string[]
  onToggleAlso: (id: string, checked: boolean) => void
}) {
  return (
    <div className="kd-field">
      <span>Project</span>
      {projects.length > 1 ? (
        <FieldSelect
          label="Project"
          icon={<ShapesIcon aria-hidden="true" />}
          testId="keep-destination"
          value={destination}
          options={projects.map((each) => ({ value: each.id, label: nameOf(each.id) }))}
          onChange={onDestination}
        />
      ) : (
        <div className="kd-chips">
          <span className="kd-chip" data-testid="keep-project">
            {destinationName}
          </span>
        </div>
      )}
      {canAlsoShow ? (
        <div className="kd-chips">
          <button
            type="button"
            className="q-btn sm"
            aria-expanded={asking}
            disabled={where === "mac"}
            onClick={onToggleAsking}
          >
            Also show in another project
          </button>
        </div>
      ) : null}
      {asking && where === "repository" ? (
        <AlsoProjectsList
          others={others}
          destination={destination}
          also={also}
          onToggleAlso={onToggleAlso}
        />
      ) : null}
    </div>
  )
}

export function KeepWhereField({
  where,
  onWhere,
  savedIn,
  consequenceId,
}: {
  where: "repository" | "mac"
  onWhere: (next: "repository" | "mac") => void
  savedIn: string
  consequenceId: string
}) {
  return (
    <div className="kd-field kd-where">
      <Segmented
        label="Where it lives"
        value={where}
        onChange={onWhere}
        options={[
          {
            id: "repository",
            label: "In the repository",
            icon: <GitBranchIcon aria-hidden="true" />,
          },
          {
            id: "mac",
            label: "Only on this computer",
            icon: <MonitorIcon aria-hidden="true" />,
          },
        ]}
      />
      <p className="kd-consequence" id={consequenceId}>
        {where === "repository"
          ? "Goes into your pull requests; anyone who can read the repository can read it."
          : "Kept out of git, so only you have it."}
        <InfoHint text={`Saved in ${savedIn}`} label="Where" />
      </p>
    </div>
  )
}

export function KeepLinkField({
  linkShown,
  linkId,
  linkNoteId,
  link,
  linkNote,
  linkField,
  where,
  onLink,
  onStartLink,
}: {
  linkShown: boolean
  linkId: string
  linkNoteId: string
  link: string
  linkNote: string | null
  linkField: RefObject<HTMLInputElement | null>
  where: "repository" | "mac"
  onLink: (next: string) => void
  onStartLink: () => void
}) {
  if (!linkShown) {
    return (
      <div className="kd-chips">
        <button
          type="button"
          className="q-btn sm quiet"
          disabled={where === "mac"}
          onClick={onStartLink}
        >
          <PlusIcon aria-hidden="true" size={13} />
          Claude Design link
        </button>
      </div>
    )
  }
  return (
    <label className="kd-field" htmlFor={linkId}>
      Claude Design link
      <input
        id={linkId}
        className="kd-input"
        type="url"
        value={link}
        placeholder="https://claude.ai/design/…"
        autoComplete="off"
        ref={linkField}
        aria-invalid={linkNote !== null}
        aria-describedby={linkNote !== null ? linkNoteId : undefined}
        onChange={(event) => onLink(event.target.value)}
      />
      {linkNote !== null ? (
        <span id={linkNoteId} className="kd-bad" role="alert">
          {linkNote}
        </span>
      ) : null}
    </label>
  )
}
