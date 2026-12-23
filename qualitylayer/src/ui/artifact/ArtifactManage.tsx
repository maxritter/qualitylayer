import { Columns2Icon, RotateCcwIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { folderArtifactOf, lastingDocOf } from "../../core/artifact/format.ts"
import type {
  ArtifactHistory,
  ArtifactMutation,
  ArtifactSource,
} from "../../core/artifact/workspace.ts"
import type { Api, ArtifactWhere } from "../api.ts"
import { ArtifactProvenance, actionWord, Recorder } from "../artifacts/ArtifactProvenance.tsx"
import { CompareDialog, type CompareSides } from "./CompareArtifacts.tsx"
import "./manage.css"

export type ArtifactManager = {
  api: Api
  where: ArtifactWhere
  file: string
  readOnly: boolean
  /** A lasting artifact that is archived or whose pages are the project's own source: nothing here writes it. */
  fixed?: boolean
  onChanged: (file: string, deleted?: boolean) => void
  onOpenTask?: (id: string) => void
}

async function fetchProvenance(
  api: Api,
  where: ArtifactWhere,
  file: string,
): Promise<ArtifactHistory> {
  if (api.artifactProvenance) return api.artifactProvenance(where, file)
  return { revisions: (await api.artifactHistory?.(where, file)) ?? [] }
}

function DetailsTab({
  file,
  provenance,
  error,
  onOpenTask,
  title,
  setTitle,
  purpose,
  setPurpose,
  name,
  setName,
  busy,
  readOnly,
  expected,
  confirmDelete,
  setConfirmDelete,
  onChange,
}: {
  file: string
  provenance: ArtifactHistory | null
  error: string | null
  onOpenTask?: (id: string) => void
  title: string
  setTitle: (v: string) => void
  purpose: string
  setPurpose: (v: string) => void
  name: string
  setName: (v: string) => void
  busy: boolean
  readOnly: boolean
  expected: string
  confirmDelete: boolean
  setConfirmDelete: (v: boolean) => void
  onChange: (mutation: ArtifactMutation) => void
}) {
  return (
    <>
      {error ? null : (
        <dl className="ds-facts">
          <ArtifactProvenance
            history={provenance}
            loading={!provenance && !error}
            onOpenTask={onOpenTask}
          />
        </dl>
      )}
      <label>
        Title
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={300}
          readOnly={readOnly}
        />
      </label>
      <label>
        Purpose
        <textarea
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          maxLength={2000}
          readOnly={readOnly}
        />
      </label>
      {!readOnly && (
        <>
          <button
            type="button"
            className="q-btn sm"
            disabled={busy}
            onClick={() => onChange({ action: "metadata", expected, title, purpose })}
            aria-label="Save artifact details"
          >
            Save details
          </button>
          <label>
            New artifact name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="welcome-alternative"
            />
          </label>
          <div className="dm-actions">
            <button
              type="button"
              className="q-btn quiet sm"
              disabled={busy || !name.trim()}
              onClick={() => onChange({ action: "copy", name, expected })}
            >
              Duplicate
            </button>
            <button
              type="button"
              className="q-btn quiet sm"
              disabled={busy || !name.trim()}
              onClick={() => onChange({ action: "rename", name, expected })}
            >
              Rename
            </button>
          </div>
          {confirmDelete ? (
            <fieldset
              aria-label={folderArtifactOf(file) ? "Delete this page" : "Delete this artifact"}
            >
              <p>
                Delete {file.split("/").at(-1)}?{" "}
                {folderArtifactOf(file)
                  ? "Only this page moves to version history."
                  : "Restore this draft from Artifacts › Archived › Recently deleted."}
              </p>
              <button
                type="button"
                className="q-btn q-delete-confirm sm"
                disabled={busy}
                onClick={() =>
                  onChange({ action: folderArtifactOf(file) ? "delete" : "deleteDraft", expected })
                }
              >
                Delete
              </button>
              <button
                type="button"
                className="q-btn quiet sm"
                onClick={() => setConfirmDelete(false)}
              >
                Keep artifact
              </button>
            </fieldset>
          ) : (
            <button type="button" className="q-btn quiet sm" onClick={() => setConfirmDelete(true)}>
              Delete…
            </button>
          )}
        </>
      )}
    </>
  )
}

function SourceTab({
  source,
  html,
  setHtml,
  busy,
  readOnly,
  expected,
  onChange,
}: {
  source: ArtifactSource
  html: string
  setHtml: (v: string) => void
  busy: boolean
  readOnly: boolean
  expected: string
  onChange: (mutation: ArtifactMutation) => void
}) {
  return (
    <>
      <label>
        HTML source
        <textarea
          className="dm-source"
          spellCheck={false}
          value={html}
          onChange={(e) => setHtml(e.target.value)}
          readOnly={readOnly}
        />
      </label>
      {!readOnly && (
        <button
          type="button"
          className="q-btn sm"
          disabled={busy || html === source.html}
          onClick={() => onChange({ action: "write", html, expected })}
          aria-label="Save artifact source"
        >
          Save source
        </button>
      )}
    </>
  )
}

function HistoryTab({
  history,
  currentRevision,
  busy,
  readOnly,
  expected,
  onOpenTask,
  onChange,
  onCompare,
}: {
  history: ArtifactHistory["revisions"]
  currentRevision: string | undefined
  busy: boolean
  readOnly: boolean
  expected: string
  onOpenTask?: (id: string) => void
  onChange: (mutation: ArtifactMutation) => void
  onCompare?: (revision: ArtifactHistory["revisions"][number]) => void
}) {
  return (
    <>
      {history.length ? (
        <ol className="dm-history">
          {history.map((revision) => (
            <li key={revision.id}>
              <b>{revision.title}</b>
              <small>
                {new Date(revision.at).toLocaleString()} · {actionWord(revision.action)}
              </small>
              <Recorder recordedBy={revision.recordedBy} onOpenTask={onOpenTask} />
              {revision.revision === currentRevision ? (
                <small>The page as it is now</small>
              ) : (
                <div className="dm-actions">
                  {onCompare ? (
                    <button
                      type="button"
                      className="q-btn quiet sm"
                      onClick={() => onCompare(revision)}
                    >
                      <Columns2Icon size={13} aria-hidden="true" />
                      Open and compare
                    </button>
                  ) : null}
                  {readOnly ? null : (
                    <button
                      type="button"
                      className="q-btn quiet sm"
                      data-testid="artifact-restore"
                      disabled={busy}
                      onClick={() => onChange({ action: "restore", expected, id: revision.id })}
                    >
                      <RotateCcwIcon size={13} aria-hidden="true" />
                      Restore
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p>No saved revisions yet.</p>
      )}
      {!readOnly && (
        <p>
          The newest 60 revisions per task or project are kept. Your current artifact is saved
          before restoration.
        </p>
      )}
    </>
  )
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

const TAB_LABELS = { details: "Details", source: "Source", history: "History" } as const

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

async function applyArtifactMutation(args: {
  manager: ArtifactManager
  mutation: ArtifactMutation
  onClose: () => void
  applySource: (read: ArtifactSource) => void
  setProvenance: (next: ArtifactHistory | null) => void
  setNotice: (next: string) => void
}) {
  const { manager, mutation, onClose, applySource, setProvenance, setNotice } = args
  const { api, where, file, onChanged } = manager
  if (!api.artifactMutate) return
  const changed = await api.artifactMutate(where, file, mutation)
  onChanged(changed.file, changed.deleted)
  if (changed.deleted && folderArtifactOf(file)) {
    toast.success(`Deleted ${file.split("/").at(-1)}.`, {
      action: {
        label: "Undo",
        onClick: async () => {
          try {
            const history = await api.artifactHistory?.(where, file)
            const saved = history?.find((entry) => entry.revision === mutation.expected)
            if (!saved || !api.artifactMutate)
              throw new Error("The deleted page is no longer in history.")
            await api.artifactMutate(where, file, {
              action: "restore",
              expected: "0",
              id: saved.id,
            })
            onChanged(file)
          } catch (cause) {
            toast.error(cause instanceof Error ? cause.message : "Could not restore the page.")
          }
        },
      },
    })
  }
  if (changed.deleted || changed.file !== file) {
    onClose()
    return
  }
  const read = await api.artifactSource?.(where, file)
  if (read) applySource(read)
  setProvenance(await fetchProvenance(api, where, file))
  setNotice("Artifact saved")
}

function useArtifactManageData(manager: ArtifactManager, onClose: () => void) {
  const { api, where, file, readOnly } = manager
  const { scope, id: owner } = where
  const [source, setSource] = useState<ArtifactSource | null>(null)
  const [provenance, setProvenance] = useState<ArtifactHistory | null>(null)
  const [title, setTitle] = useState("")
  const [purpose, setPurpose] = useState("")
  const [html, setHtml] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [reload, setReload] = useState(0)

  const applySource = (read: ArtifactSource) => {
    setSource(read)
    setHtml(read.html)
    setTitle(read.meta.title)
    setPurpose(read.meta.purpose)
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the reload counter is an explicit user retry
  useEffect(() => {
    let active = true
    const address = { scope, id: owner }
    Promise.all([api.artifactSource?.(address, file), fetchProvenance(api, address, file)])
      .then(([read, revisions]) => {
        if (!active || !read) return
        applySource(read)
        setProvenance(revisions)
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message)
      })
    return () => {
      active = false
    }
  }, [api, scope, owner, file, reload])

  const change = async (mutation: ArtifactMutation) => {
    if (!api.artifactMutate || busy || readOnly) return
    setBusy(true)
    setError(null)
    setNotice("")
    try {
      await applyArtifactMutation({
        manager,
        mutation,
        onClose,
        applySource,
        setProvenance,
        setNotice,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the artifact")
    } finally {
      setBusy(false)
    }
  }

  return {
    source,
    provenance,
    title,
    setTitle,
    purpose,
    setPurpose,
    html,
    setHtml,
    busy,
    error,
    setError,
    notice,
    reload: () => {
      setError(null)
      setReload((n) => n + 1)
    },
    change,
  }
}

export function ArtifactManage({
  manager,
  onClose,
}: {
  manager: ArtifactManager
  onClose: () => void
}) {
  const [tab, setTab] = useState<"details" | "source" | "history">("details")
  const [name, setName] = useState("")
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [compared, setCompared] = useState<CompareSides | null>(null)
  const lasting = lastingDocOf(manager.file) !== null
  const readOnly = manager.readOnly || manager.fixed === true
  const data = useArtifactManageData({ ...manager, readOnly }, onClose)
  const expected = data.source?.revision ?? "0"
  const onChange = (m: ArtifactMutation) => void data.change(m)

  return (
    <aside className="dm-panel" aria-label="Manage artifact" data-testid="artifact-manager">
      <div className="dm-head">
        <h2>Artifact details</h2>
        <button type="button" className="q-btn quiet sm" onClick={onClose}>
          Close
        </button>
      </div>
      <fieldset className="dm-tabs" aria-label="Artifact details view">
        {(["details", "source", "history"] as const).map((value) => (
          <button
            key={value}
            type="button"
            className="q-btn quiet sm"
            aria-pressed={tab === value}
            aria-label={`Show artifact ${value}`}
            onClick={() => setTab(value)}
          >
            {TAB_LABELS[value]}
          </button>
        ))}
      </fieldset>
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
          name={name}
          setName={setName}
          busy={data.busy}
          readOnly={readOnly || lasting}
          expected={expected}
          confirmDelete={confirmDelete}
          setConfirmDelete={setConfirmDelete}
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
