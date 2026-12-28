// While a page is edited: how much changed, Undo and Redo, Cancel, and the one button that finishes. The
// same in an artifact's bar and in a task's second row; what belongs to one text stands beside that text
// (SpotTools.tsx).

import { CheckIcon, Redo2Icon, SendIcon, Undo2Icon } from "lucide-react"
import { type ReactNode, useState } from "react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { type EditSends, editCount, finishWords } from "./edit-notes.ts"
import type { PageEditor } from "./use-page-editor.ts"
import "./edit-actions.css"

function Tool(props: {
  label: string
  disabled: boolean
  onClick: () => void
  children: ReactNode
}) {
  const { label, children, ...button } = props
  return (
    <button type="button" className="tb-ic" aria-label={label} title={label} {...button}>
      {children}
    </button>
  )
}

/** Leaves without keeping anything; asks once where there is something to lose. */
function Cancel({ count, busy, onCancel }: { count: string; busy: boolean; onCancel: () => void }) {
  const [asking, setAsking] = useState(false)
  if (count === "")
    return (
      <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    )
  return (
    <Popover open={asking} onOpenChange={setAsking}>
      <PopoverTrigger
        render={
          <Button size="sm" variant="ghost" disabled={busy} title="Leave without keeping this" />
        }
      >
        Cancel
      </PopoverTrigger>
      <PopoverContent align="end" className="edit-discard" aria-label="Discard your changes">
        <b>Discard {count.replace(" · ", " and ")}?</b>
        <span>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => {
              setAsking(false)
              onCancel()
            }}
          >
            Discard
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
            Keep editing
          </Button>
        </span>
      </PopoverContent>
    </Popover>
  )
}

export function EditActions({
  editor,
  comments,
  kept = 0,
  sends,
}: {
  editor: PageEditor
  /** The comments that were not sent. */
  comments: number
  /** Those among them that are safe already, whatever happens to the edits. */
  kept?: number
  sends: EditSends
}) {
  const { canUndo, canRedo, undo, redo, changes, before, finishing } = editor
  const count = editCount(changes, comments)
  const finish = finishWords(changes, comments, sends)
  const Mark = finish.label === "Done" ? CheckIcon : SendIcon
  return (
    <span className="tb-edit" role="toolbar" aria-label="Edit the page" data-testid="edit-actions">
      <output data-testid="edit-count">{count}</output>
      {finish.note ? <span className="edit-note">{finish.note}</span> : null}
      <Tool label="Undo" disabled={!canUndo || finishing} onClick={undo}>
        <Undo2Icon size={15} aria-hidden="true" />
      </Tool>
      <Tool label="Redo" disabled={!canRedo || finishing} onClick={redo}>
        <Redo2Icon size={15} aria-hidden="true" />
      </Tool>
      <Cancel
        count={editCount(changes - before, comments - kept)}
        busy={finishing}
        onCancel={editor.cancel}
      />
      <Button
        size="sm"
        disabled={finishing}
        title={finish.title}
        data-testid="edit-done"
        onClick={() => void editor.done()}
      >
        <Mark size={14} aria-hidden="true" />
        {finish.label}
      </Button>
    </span>
  )
}
