// The row under the quick message's words: attach, where it goes, and Send.

import { ArrowUpIcon, PaperclipIcon, RotateCcwIcon, Trash2Icon } from "lucide-react"
import type { RefObject } from "react"
import type { ArtifactStart } from "./agent-start.ts"
import { Destination, sendLabel } from "./QuickAskDestination.tsx"
import type { Failed } from "./QuickAskParts.tsx"
import type { NoteField } from "./store.ts"

/** A comment on an edited page: it goes nowhere yet, so it is only kept, or taken away again. */
function NoteEnd({
  note,
  canSave,
  onSave,
}: {
  note: NoteField
  canSave: boolean
  onSave: () => void
}) {
  return (
    <>
      <span className="qa-dest" />
      {note.remove ? (
        <button
          type="button"
          className="cv-attach"
          aria-label="Remove the comment"
          title="Remove the comment"
          onClick={note.remove}
        >
          <Trash2Icon size={14} aria-hidden="true" />
        </button>
      ) : null}
      <button type="button" className="q-btn primary sm" disabled={!canSave} onClick={onSave}>
        {note.was ? "Save" : "Comment"}
      </button>
    </>
  )
}

type EndProps = {
  where: "conversation" | "terminal"
  agentName: string
  start: ArtifactStart | null
  busy: boolean
  failed: Failed | null
  canSend: boolean
  keeps: boolean
  /** The field asks when the words go: what it says there is not said twice. */
  asksWhen: boolean
  onSend: () => void
}

/** Where the words go, and Send. */
function SendEnd(props: EndProps) {
  const { where, agentName, start, busy, failed, canSend, keeps, asksWhen, onSend } = props
  return (
    <>
      {keeps && asksWhen ? (
        <span className="qa-dest" />
      ) : (
        <Destination where={where} agentName={agentName} start={start} busy={busy} keeps={keeps} />
      )}
      <button
        type="button"
        className="q-btn primary sm qa-send"
        disabled={busy || !canSend}
        aria-label={sendLabel(failed !== null, start !== null, agentName, keeps)}
        title={failed ? "Try again" : "Send · Enter"}
        onClick={onSend}
      >
        {failed ? (
          <>
            <RotateCcwIcon size={13} aria-hidden="true" />
            Try again
          </>
        ) : (
          <ArrowUpIcon size={14} aria-hidden="true" />
        )}
      </button>
    </>
  )
}

export function FieldTools({
  picker,
  field,
  note,
  bare,
  onAdd,
  ...end
}: EndProps & {
  picker: RefObject<HTMLInputElement | null>
  field: RefObject<HTMLTextAreaElement | null>
  note?: NoteField | undefined
  /** What the words become holds no files. */
  bare: boolean
  onAdd: (files: readonly File[]) => void
}) {
  const { busy, canSend, onSend } = end
  return (
    <div className="qa-tools">
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          onAdd(Array.from(event.target.files ?? []))
          event.target.value = ""
          field.current?.focus()
        }}
      />
      {bare ? null : (
        <button
          type="button"
          className="cv-attach qa-attach"
          aria-label="Attach files"
          title="Attach · paste or drop"
          disabled={busy}
          onClick={() => picker.current?.click()}
        >
          <PaperclipIcon size={14} aria-hidden="true" />
        </button>
      )}
      {note ? <NoteEnd note={note} canSave={canSend} onSave={onSend} /> : <SendEnd {...end} />}
    </div>
  )
}
