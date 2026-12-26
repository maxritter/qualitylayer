// The Artifacts tab of the right sidebar: saved on this computer, with task sharing explicit, then "This task" and "In
// this project". Each row has its thumbnail (drawn lazily; a striped placeholder until there is one),
// the name with a dot until this viewer has looked, the one-line purpose, when it was updated, its
// open comments, what the agent last changed while it is new, and "Shown in the Plan" on the artifact
// the Plan uses. Home shows the project's group alone, with a picker for the project.

import { AppWindowIcon, LockIcon, MessageSquareIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import type { Artifact } from "../../core/artifact/format.ts"
import type { ArtifactWhere } from "../api.ts"
import { thumbSrc } from "../artifacts/thumb-src.ts"
import { agoPhrase } from "../hooks.ts"
import { isNewArtifact, useSeenArtifacts } from "./seen.ts"

export type ArtifactGroup = {
  key: string
  label: string
  where: ArtifactWhere
  artifacts: Artifact[]
  /** Rows shown before "N more". */
  first?: number
}

/** Any artifact of these groups is new to this viewer: the tab carries a dot. */
export function anyNew(
  seen: ReturnType<typeof useSeenArtifacts>,
  groups: Pick<ArtifactGroup, "where" | "artifacts">[],
): boolean {
  return groups.some((g) => g.artifacts.some((d) => isNewArtifact(seen, g.where, d)))
}

function Thumb({ where, artifact }: { where: ArtifactWhere; artifact: Artifact }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (artifact.thumb === null || failed === artifact.thumb)
    return (
      <span className="tn ph" aria-hidden="true">
        <AppWindowIcon />
      </span>
    )
  const key = artifact.thumb
  return (
    <span className="tn" aria-hidden="true">
      {/* biome-ignore lint/performance/noImgElement: the App's own thumbnail */}
      <img
        src={thumbSrc(where, artifact.file, key)}
        alt=""
        loading="lazy"
        decoding="async"
        width={64}
        height={44}
        onError={() => setFailed(key)}
      />
    </span>
  )
}

function Row({
  where,
  artifact,
  current,
  fresh,
  onOpen,
}: {
  where: ArtifactWhere
  artifact: Artifact
  current: boolean
  fresh: boolean
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      className="dg-row"
      aria-current={current ? "true" : undefined}
      data-testid="artifact-row"
      data-file={artifact.file}
      onClick={onOpen}
    >
      <Thumb where={where} artifact={artifact} />
      <span className="nm">
        <span>{artifact.title}</span>
        {fresh && !current ? (
          <i className="dg-dot" title="New since you looked" data-testid="artifact-new" />
        ) : null}
      </span>
      {artifact.purpose !== "" ? <span className="pu">{artifact.purpose}</span> : null}
      <span className="mt">
        <span>
          {current
            ? "Open now"
            : artifact.updated > 0
              ? `Updated ${agoPhrase(artifact.updated)}`
              : ""}
        </span>
        {artifact.comments > 0 ? (
          <span className="cm" title={`${artifact.comments} open comments`}>
            <MessageSquareIcon aria-hidden="true" />
            {artifact.comments}
          </span>
        ) : null}
      </span>
      {fresh && !current && artifact.changed !== null ? (
        <span className="wc">
          <b>What changed</b> {artifact.changed}
        </span>
      ) : null}
      {artifact.inPlan === true ? <span className="dg-tag">Shown in the Plan</span> : null}
    </button>
  )
}

function Group({
  group,
  current,
  onOpen,
}: {
  group: ArtifactGroup
  current: { where: ArtifactWhere; file: string } | null
  onOpen: (where: ArtifactWhere, artifact: Artifact) => void
}) {
  const seen = useSeenArtifacts()
  const [all, setAll] = useState(false)
  const first = group.first ?? 4
  const shown = all ? group.artifacts : group.artifacts.slice(0, first)
  const rest = group.artifacts.length - shown.length
  return (
    <section className="flex flex-col gap-1" data-testid="artifact-group" aria-label={group.label}>
      <h3 className="dg-grh">
        {group.label}
        <span className="r">{group.artifacts.length}</span>
      </h3>
      {group.artifacts.length === 0 ? (
        <p className="dg-empty">None yet.</p>
      ) : (
        <div className="dg-list">
          {shown.map((artifact) => (
            <Row
              key={artifact.file}
              where={group.where}
              artifact={artifact}
              current={
                current !== null &&
                current.file === artifact.file &&
                current.where.scope === group.where.scope &&
                current.where.id === group.where.id
              }
              fresh={isNewArtifact(seen, group.where, artifact)}
              onOpen={() => onOpen(group.where, artifact)}
            />
          ))}
          {rest > 0 ? (
            <button type="button" className="dg-more" onClick={() => setAll(true)}>
              {rest} more
            </button>
          ) : null}
        </div>
      )}
    </section>
  )
}

export function ArtifactsTab({
  groups,
  current = null,
  onOpen,
  foot,
}: {
  groups: ArtifactGroup[]
  current?: { where: ArtifactWhere; file: string } | null
  onOpen: (where: ArtifactWhere, artifact: Artifact) => void
  /** What to ask the agent for, at the foot. */
  foot: ReactNode
}) {
  const none = groups.every((g) => g.artifacts.length === 0)
  return (
    <div className="dg-tab" data-testid="artifacts-tab">
      <div className="dg-priv">
        <LockIcon aria-hidden="true" />
        <span>
          <b>Saved on this computer.</b> Task artifacts can be included from Share.
        </span>
      </div>
      {none ? (
        <p className="dg-empty" data-testid="artifacts-empty">
          No artifacts yet. An artifact is one page your agent draws for you: a mockup, a board, an
          explanation. You see it here, full size, and give feedback on any spot.
        </p>
      ) : (
        groups.map((group) => (
          <Group key={group.key} group={group} current={current} onOpen={onOpen} />
        ))
      )}
      <div className="dg-foot">{foot}</div>
    </div>
  )
}
