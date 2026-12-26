// The row under the quick message's words: attach, where it goes, and Send.

import { ArrowUpIcon, PaperclipIcon, RotateCcwIcon } from "lucide-react"
import type { RefObject } from "react"
import type { ArtifactStart } from "./agent-start.ts"
import { Destination, sendLabel } from "./QuickAskDestination.tsx"
import type { Failed } from "./QuickAskParts.tsx"

export function FieldTools({
  picker,
  field,
  where,
  agentName,
  start,
  busy,
  failed,
  canSend,
  keeps,
  asksWhen,
  onAdd,
  onSend,
}: {
  picker: RefObject<HTMLInputElement | null>
  field: RefObject<HTMLTextAreaElement | null>
  where: "conversation" | "terminal"
  agentName: string
  start: ArtifactStart | null
  busy: boolean
  failed: Failed | null
  canSend: boolean
  keeps: boolean
  /** The field asks when the words go: what it says there is not said twice. */
  asksWhen: boolean
  onAdd: (files: readonly File[]) => void
  onSend: () => void
}) {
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
      {keeps ? null : (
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
    </div>
  )
}
