// The rows under the canvas toolbar: an edit the design no longer takes, an error and a note being
// written.

import { CopyPlusIcon, RotateCwIcon, StickyNoteIcon, TriangleAlertIcon, XIcon } from "lucide-react"

export function CanvasNotices(props: {
  /** The text that could not be saved into the changed design. */
  conflict?: string
  busy: boolean
  recover: () => void
  discard: () => void
  error: string
  /** Reads the canvas again; absent when that would change nothing. */
  reload?: () => void
  dismiss: () => void
  noting: boolean
  addNote: (text: string) => void
  closeNote: () => void
}) {
  return (
    <>
      {props.conflict !== undefined ? (
        <div className="av-tools av-notice">
          <TriangleAlertIcon aria-hidden="true" className="warn" />
          <input aria-label="Unapplied text" readOnly value={props.conflict} />
          <button type="button" className="q-btn sm" disabled={props.busy} onClick={props.recover}>
            <CopyPlusIcon aria-hidden="true" />
            Save as variation
          </button>
          <button type="button" className="q-btn sm quiet" onClick={props.discard}>
            Discard edit
          </button>
        </div>
      ) : null}
      {props.error ? (
        <div className="av-tools av-notice" role="alert">
          <TriangleAlertIcon aria-hidden="true" className="warn" />
          <span>{props.error}</span>
          {props.reload ? (
            <button type="button" className="q-btn sm" onClick={props.reload}>
              <RotateCwIcon aria-hidden="true" />
              Reload
            </button>
          ) : null}
          <button
            type="button"
            className="q-btn sm quiet icon"
            aria-label="Dismiss error"
            title="Dismiss"
            onClick={props.dismiss}
          >
            <XIcon aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {props.noting ? (
        <form
          className="av-tools av-notice"
          onSubmit={(e) => {
            e.preventDefault()
            props.addNote(String(new FormData(e.currentTarget).get("note")))
          }}
        >
          <StickyNoteIcon aria-hidden="true" />
          <input
            required
            // biome-ignore lint/a11y/noAutofocus: the person pressed Add note to write it
            autoFocus
            name="note"
            aria-label="Note"
            placeholder="Add a note to this page"
          />
          <button type="submit" className="q-btn sm primary">
            Add note
          </button>
          <button type="button" className="q-btn sm quiet" onClick={props.closeNote}>
            Cancel
          </button>
        </form>
      ) : null}
    </>
  )
}
