// The row a step page ends its sections with: the whole file's name, one quiet line, and Read, which
// opens the Reader on the whole file (Workflow model: `.fullplan`). The page slices wire `onRead`.

import { BookOpenIcon, FileTextIcon } from "lucide-react"

export function FileRow({
  file,
  text,
  onRead,
  label = "Read",
}: {
  /** The file's name, drawn in mono: `01-plan.md`. */
  file: string
  /** Optional quiet line about what the file holds. */
  text?: string
  onRead: () => void
  /** The button's words; `Read` unless the step names the file's content. */
  label?: string
}) {
  return (
    <div className="fullplan" data-testid="file-row">
      <FileTextIcon className="size-3.5" aria-hidden="true" />
      <code>{file}</code>
      {text ? <span className="what">{text}</span> : null}
      <button type="button" className="q-btn sm" aria-label={`${label} ${file}`} onClick={onRead}>
        <BookOpenIcon className="size-3.5" aria-hidden="true" />
        {label}
      </button>
    </div>
  )
}
