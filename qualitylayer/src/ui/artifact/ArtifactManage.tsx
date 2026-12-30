import { CodeXmlIcon, HistoryIcon, InfoIcon } from "lucide-react"
import { useState } from "react"
import { lastingDocOf } from "../../core/artifact/format.ts"
import type { ArtifactHistory, ArtifactMutation } from "../../core/artifact/workspace.ts"
import type { Api, ArtifactWhere } from "../api.ts"
import { Segmented } from "../Segmented.tsx"
import { DetailsTab } from "./ArtifactDetailsTab.tsx"
import { HistoryTab, SourceTab } from "./ArtifactTextTabs.tsx"
import { CompareDialog, type CompareSides } from "./CompareArtifacts.tsx"
import { useArtifactManageData } from "./use-artifact-manage.ts"
import "./manage.css"

export type ArtifactManager = {
  api: Api
  where: ArtifactWhere
  file: string
  readOnly: boolean
  /** A lasting artifact that is archived or whose pages are the project's own source: nothing here writes it. */
  fixed?: boolean
  archived?: boolean
  /** The old path can disappear from the live list before Rename returns its new path. */
  onRenaming?: (pending: boolean) => void
  onChanged: (file: string, deleted?: boolean) => void
  onOpenTask?: (id: string) => void
}

/** An earlier revision beside the page as it is now, in the dialog that compares a draft. */
function revisionSides(
  { api, where, file }: ArtifactManager,
  revision: ArtifactHistory["revisions"][number],
): CompareSides {
  const page = file.split("/").at(-1) ?? file
  const side = (title: string, id: string) => ({
    name: id,
    title,
    pages: [{ page, title: revision.title || page, file: id }],
  })
  return {
    api: {
      artifactPage: (_where, id) =>
        id === file || !api.artifactRevision
          ? api.artifactPage(where, file)
          : api.artifactRevision(where, file, id),
    },
    task: { id: where.id },
    project: where.id,
    artifact: side(new Date(revision.at).toLocaleString(), revision.id),
    draft: side("Now", file),
    pinning: false,
  }
}

const TABS = {
  details: { label: "Details", icon: <InfoIcon aria-hidden="true" /> },
  source: { label: "Source", icon: <CodeXmlIcon aria-hidden="true" /> },
  history: { label: "History", icon: <HistoryIcon aria-hidden="true" /> },
} as const
type Tab = keyof typeof TABS
const ALL_TABS: readonly Tab[] = ["details", "source", "history"]
/** A stop's page keeps its name and place: only its text and its versions are there to change. */
const TEXT_TABS: readonly Tab[] = ["source", "history"]

function ManageStatusBanners({
  error,
  notice,
  loading,
  onReload,
}: {
  error: string | null
  notice: string
  loading: boolean
  onReload: () => void
}) {
  return (
    <>
      {error ? (
        <div role="alert">
          <p>
            {error} Your edits are kept here. Reload replaces them with the saved artifact; copy any
            changes you want to keep first.
          </p>
          <button type="button" className="q-btn quiet sm" onClick={onReload}>
            Reload saved artifact
          </button>
        </div>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {loading ? <p role="status">Reading artifact…</p> : null}
    </>
  )
}

export function ArtifactManage({
  manager,
  parts = "all",
  onClose,
}: {
  manager: ArtifactManager
  parts?: "all" | "text"
  onClose: () => void
}) {
  const tabs = parts === "text" ? TEXT_TABS : ALL_TABS
  const [tab, setTab] = useState<Tab>(tabs[0] ?? "source")
  const [compared, setCompared] = useState<CompareSides | null>(null)
  const lasting = lastingDocOf(manager.file) !== null
  const readOnly = manager.readOnly || manager.fixed === true
  const data = useArtifactManageData({ ...manager, readOnly }, onClose)
  const expected = data.source?.revision ?? "0"
  const onChange = (m: ArtifactMutation) => void data.change(m)

  return (
    <aside
      className="dm-panel"
      data-parts={parts}
      aria-label="Manage artifact"
      data-testid="artifact-manager"
    >
      {parts === "all" ? (
        <div className="dm-head">
          <h2>Artifact details</h2>
          <button type="button" className="q-btn quiet sm" onClick={onClose}>
            Close
          </button>
        </div>
      ) : null}
      <Segmented
        size="md"
        label="Artifact details view"
        value={tab}
        options={tabs.map((id) => ({ id, ...TABS[id] }))}
        onChange={setTab}
      />
      {readOnly ? (
        <p>
          {lasting
            ? "Read-only: its pages are the project’s own source, or it is archived. Draft changes in a task."
            : "This task’s artifacts are read-only."}
        </p>
      ) : lasting && tab === "details" ? (
        <p>Rename, duplicate or delete it from the Library.</p>
      ) : null}
      <ManageStatusBanners
        error={data.error}
        notice={data.notice}
        loading={data.source === null && !data.error}
        onReload={data.reload}
      />
      {data.source && tab === "details" ? (
        <DetailsTab
          file={manager.file}
          provenance={data.provenance}
          error={data.error}
          onOpenTask={manager.onOpenTask}
          title={data.title}
          setTitle={data.setTitle}
          purpose={data.purpose}
          setPurpose={data.setPurpose}
          name={data.name}
          setName={data.setName}
          sure={data.sure}
          setSure={data.setSure}
          busy={data.busy}
          readOnly={readOnly || lasting}
          expected={expected}
          onChange={onChange}
        />
      ) : null}
      {data.source && tab === "source" ? (
        <SourceTab
          source={data.source}
          html={data.html}
          setHtml={data.setHtml}
          busy={data.busy}
          readOnly={readOnly}
          expected={expected}
          onChange={onChange}
        />
      ) : null}
      {tab === "history" ? (
        <HistoryTab
          history={data.provenance?.revisions ?? []}
          currentRevision={data.source?.revision}
          busy={data.busy}
          readOnly={readOnly}
          expected={expected}
          onOpenTask={manager.onOpenTask}
          onChange={onChange}
          onCompare={
            manager.api.artifactRevision
              ? (revision) => setCompared(revisionSides(manager, revision))
              : undefined
          }
        />
      ) : null}
      <CompareDialog sides={compared} onClose={() => setCompared(null)} />
    </aside>
  )
}
