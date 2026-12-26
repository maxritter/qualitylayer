// An artifact's text and its versions: the source to change, and what it was before.

import { Columns2Icon, RotateCcwIcon } from "lucide-react"
import type {
  ArtifactHistory,
  ArtifactMutation,
  ArtifactSource,
} from "../../core/artifact/workspace.ts"
import { actionWord, Recorder } from "../artifacts/ArtifactProvenance.tsx"

export function SourceTab({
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

type Revision = ArtifactHistory["revisions"][number]

/** A version whose text is the page's own now. */
const SameText = ({ newest }: { newest: boolean }) => (
  <small data-current={newest || undefined}>{newest ? "Current" : "Same as current"}</small>
)

/** What an earlier version is there for: to look at beside the page, and to bring back. */
function EarlierActions({
  busy,
  onCompare,
  onRestore,
}: {
  busy: boolean
  onCompare: (() => void) | undefined
  onRestore: (() => void) | undefined
}) {
  return (
    <div className="dm-actions">
      {onCompare ? (
        <button type="button" className="q-btn quiet sm" onClick={onCompare}>
          <Columns2Icon size={13} aria-hidden="true" />
          Open and compare
        </button>
      ) : null}
      {onRestore ? (
        <button
          type="button"
          className="q-btn quiet sm"
          data-testid="artifact-restore"
          disabled={busy}
          onClick={onRestore}
        >
          <RotateCcwIcon size={13} aria-hidden="true" />
          Restore
        </button>
      ) : null}
    </div>
  )
}

export function HistoryTab({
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
  onCompare?: (revision: Revision) => void
}) {
  // Newest first: an undone or restored text can be the current one several times over.
  const newest = history.find(({ revision }) => revision === currentRevision)
  const restore = (id: string) => () => onChange({ action: "restore", expected, id })
  const end = (revision: Revision) =>
    revision.revision === currentRevision ? (
      <SameText newest={revision === newest} />
    ) : (
      <EarlierActions
        busy={busy}
        onCompare={onCompare && (() => onCompare(revision))}
        onRestore={readOnly ? undefined : restore(revision.id)}
      />
    )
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
              {end(revision)}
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
