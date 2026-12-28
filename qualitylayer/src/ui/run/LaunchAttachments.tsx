import { PaperclipIcon } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { ATTACHMENT_ACCEPT, pickProblem } from "../../core/interaction-docs/attachment-rules.ts"
import { Attachments, usePendingFiles } from "../docs/Attachments.tsx"
import { Hint } from "../sidebar/Hint.tsx"
import "../docs/docs.css"
import "./launch-attachments.css"

const LIMITS = "Images, PDFs or text · up to 6 files, 10 MB each"

/** One file selection serves both native starts and a copied external request. The limits are the button's tooltip. */
export function LaunchAttachments({
  files,
  onChange,
  disabled = false,
  scope,
  lead,
  onPick,
}: {
  files: readonly File[]
  onChange: (files: File[]) => void
  disabled?: boolean
  scope: string
  /** Choices that share the button's row, before it. */
  lead?: ReactNode
  /** Takes the picked files instead, web pages among them, and says itself what is wrong with them. */
  onPick?: (files: File[]) => void
}) {
  const id = useId()
  const shown = usePendingFiles(files)
  const [issue, setIssue] = useState<{ files: readonly File[]; message: string } | null>(null)
  const add = (picked: FileList | null) => {
    if (disabled || !picked?.length) return
    if (onPick) return onPick([...picked])
    const next = [...files, ...Array.from(picked)]
    const problem = pickProblem(next)?.replace("to a comment", "to this launch") ?? null
    setIssue(problem ? { files, message: problem } : null)
    if (!problem) onChange(next)
  }
  return (
    <fieldset
      className="q-launch-attachments"
      aria-label={`${scope}: attachments`}
      onDragOver={(event) => {
        if (!disabled && event.dataTransfer.types.includes("Files")) event.preventDefault()
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        add(event.dataTransfer.files)
      }}
      onPaste={(event) => {
        if (!event.clipboardData.files.length) return
        event.preventDefault()
        add(event.clipboardData.files)
      }}
    >
      <div className="q-launch-file-actions">
        {lead}
        <Hint label={LIMITS} side="bottom">
          <label className="q-btn sm" htmlFor={id} aria-disabled={disabled}>
            <PaperclipIcon size={13} aria-hidden="true" />
            Attach files
            <input
              id={id}
              type="file"
              multiple
              accept={onPick ? `${ATTACHMENT_ACCEPT},.html,.markdown` : ATTACHMENT_ACCEPT}
              aria-label="Attach files"
              aria-describedby={`${id}-limits`}
              disabled={disabled}
              onChange={(event) => {
                add(event.target.files)
                event.target.value = ""
              }}
            />
          </label>
        </Hint>
        <span id={`${id}-limits`} hidden>
          {LIMITS}
        </span>
      </div>
      <Attachments
        files={shown}
        {...(!disabled
          ? {
              onRemove: (index: number) => {
                setIssue(null)
                onChange(files.filter((_, i) => i !== index))
              },
            }
          : {})}
      />
      {issue?.files === files ? (
        <p role="alert" className="q-run-error">
          {issue.message}
        </p>
      ) : null}
    </fieldset>
  )
}
