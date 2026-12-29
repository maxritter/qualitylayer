import type { RefObject } from "react"
import { type AnswerKind, answerLabel, type Item } from "../../core/items.ts"
import { OutsideDecide } from "../OutsideDecide.tsx"
import { QuestionComposer } from "../turn/QuestionComposer.tsx"

/** What the note box asks for, by the answer that opened it. */
const NOTE_HINT: Partial<Record<AnswerKind, string>> = {
  record: "What you saw, or what the agent should check itself",
  change: "What should change",
  fix: "What to fix, or what to check again",
}

const OPENS_NOTE = new Set<AnswerKind>(["change", "fix", "record"])

export function StepItemButtons({
  item,
  outside,
  busy,
  onOpenNote,
  onSend,
}: {
  item: Item
  outside: boolean
  busy: boolean
  onOpenNote: (kind: AnswerKind) => void
  onSend: (kind: AnswerKind) => void
}) {
  const allKinds = [
    ...item.answers.options,
    ...(item.answers.link !== undefined ? [item.answers.link] : []),
  ]
  if (outside) {
    return (
      <div className="ir-step-buttons">
        <OutsideDecide
          labels={allKinds.map((kind) => answerLabel(kind, item.family, item.answers.labels))}
        />
      </div>
    )
  }
  return (
    <div className="ir-step-buttons">
      {allKinds.map((kind, index) => (
        <button
          key={kind}
          type="button"
          className={index === 0 ? "q-btn primary sm" : "q-btn sm"}
          disabled={busy}
          onClick={() => (OPENS_NOTE.has(kind) ? onOpenNote(kind) : onSend(kind))}
        >
          {answerLabel(kind, item.family, item.answers.labels)}
        </button>
      ))}
    </div>
  )
}

export function ItemNote({
  id,
  chosen,
  confirm,
  busy,
  note,
  files,
  error,
  field,
  onNote,
  onFiles,
  send,
  cancel,
}: {
  id: string
  chosen: AnswerKind
  confirm: boolean
  busy: boolean
  note: string
  files: File[]
  error: string | null
  field: RefObject<HTMLTextAreaElement | null>
  onNote(note: string): void
  onFiles(files: File[]): void
  send(): void
  cancel(): void
}) {
  const placeholder = NOTE_HINT[chosen] ?? "What the agent should know"
  if (confirm) {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <label>
          Your note
          <textarea
            ref={field}
            value={note}
            onChange={(event) => onNote(event.target.value)}
            maxLength={4000}
            placeholder={placeholder}
          />
        </label>
        <button type="submit" className="q-btn primary sm" disabled={busy || note.trim() === ""}>
          Send
        </button>
        <button type="button" className="q-link" onClick={cancel}>
          Cancel
        </button>
      </form>
    )
  }
  return (
    <QuestionComposer
      id={id}
      label="Your note"
      words={note}
      files={files}
      onWords={onNote}
      onFiles={onFiles}
      field={field}
      busy={busy}
      error={error}
      placeholder={placeholder}
      submit={send}
      onCancel={cancel}
    />
  )
}
