// What should change, in the person's words; the comments they made on the page go along. The same
// button at every stop, with or without comments that wait.

import { MessageSquareIcon } from "lucide-react"
import { useId, useState } from "react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export function RequestChanges({
  stage,
  comments,
  busy,
  disabled,
  onSend,
}: {
  stage: string
  comments: number
  busy: boolean
  disabled: boolean
  /** False when it did not go: the words stay. */
  onSend: (note: string) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState("")
  const id = useId()
  const counted = comments === 1 ? "1 comment" : `${comments} comments`
  const send = async () => {
    if (!(await onSend(note.trim()))) return
    setNote("")
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            disabled={disabled}
            aria-label={comments > 0 ? `Request changes, ${counted}` : "Request changes"}
            title="Request changes"
            data-testid="stage-gate-changes"
          />
        }
      >
        <MessageSquareIcon size={14} aria-hidden="true" />
        <span className="tb-w3">Request changes</span>
        {comments > 0 ? <b className="tb-count">{comments}</b> : null}
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="stop-note">
        <label htmlFor={id}>What should change in {stage}?</label>
        <textarea
          id={id}
          className="cpr-textarea"
          value={note}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
        />
        {comments > 0 ? (
          <p>
            {comments === 1
              ? "Your comment goes with it."
              : `Your ${comments} comments go with it.`}
          </p>
        ) : null}
        <Button
          type="button"
          size="sm"
          data-testid="stage-gate-send"
          disabled={busy || (note.trim() === "" && comments === 0)}
          onClick={() => void send()}
        >
          {busy ? "Sending…" : "Send"}
        </Button>
      </PopoverContent>
    </Popover>
  )
}
