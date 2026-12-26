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
