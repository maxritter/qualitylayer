// An artifact's own details: where it comes from, its title and purpose, its name, and Delete.

import { folderArtifactOf } from "../../core/artifact/format.ts"
import type { ArtifactHistory, ArtifactMutation } from "../../core/artifact/workspace.ts"
import { ArtifactProvenance } from "../artifacts/ArtifactProvenance.tsx"

type Asked = {
  /** Delete was pressed: it asks once more. */
  sure: boolean
  setSure: (yes: boolean) => void
}

/** Delete, and the words that say what comes of it before it is done. */
function DeleteArtifact({
  file,
  busy,
  expected,
  onChange,
  sure,
  setSure,
}: Asked & {
  file: string
  busy: boolean
  expected: string
  onChange: (mutation: ArtifactMutation) => void
}) {
  const onePage = folderArtifactOf(file) !== null
  if (!sure)
    return (
      <button type="button" className="q-btn quiet sm" onClick={() => setSure(true)}>
        Delete…
      </button>
    )
  return (
    <fieldset aria-label={onePage ? "Delete this page" : "Delete this artifact"}>
      <p>
        Delete {file.split("/").at(-1)}?{" "}
        {onePage
          ? "Only this page moves to version history."
          : "Restore this draft from Artifacts › Archived › Recently deleted."}
      </p>
      <button
        type="button"
        className="q-btn q-delete-confirm sm"
        disabled={busy}
        onClick={() => onChange({ action: onePage ? "delete" : "deleteDraft", expected })}
      >
        Delete
      </button>
      <button type="button" className="q-btn quiet sm" onClick={() => setSure(false)}>
        Keep artifact
      </button>
    </fieldset>
  )
}

export function DetailsTab({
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
  sure,
  setSure,
  busy,
  readOnly,
  expected,
  onChange,
}: Asked & {
  file: string
  provenance: ArtifactHistory | null
  error: string | null
  onOpenTask?: (id: string) => void
  title: string
  setTitle: (v: string) => void
  purpose: string
  setPurpose: (v: string) => void
  /** The new name typed for a copy or a rename. */
  name: string
  setName: (v: string) => void
  busy: boolean
  readOnly: boolean
  expected: string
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
          <DeleteArtifact {...{ file, busy, expected, onChange, sure, setSure }} />
        </>
      )}
    </>
  )
}
