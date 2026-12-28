// The last row of the build's page: its file, which opens in the Reader.

import { BookOpenIcon, FileTextIcon } from "lucide-react"
import { setDocumentFullSize, setDocumentReturn } from "../../docs/mode.ts"
import { routeHash } from "../../hooks.ts"

function read(taskId: string, file: string, view: string): void {
  setDocumentReturn({ taskId, view })
  setDocumentFullSize(true)
  window.location.hash = routeHash({ view: "task", id: taskId, doc: file })
}

export function BuildRecord({
  taskId,
  file,
  view,
}: {
  taskId: string
  file: string
  /** Where Back leads. */
  view: string
}) {
  return (
    <div className="fullplan" data-testid="file-row">
      <FileTextIcon className="size-3.5" aria-hidden="true" />
      <code>{file}</code>
      <span className="what">Raw record</span>
      <button
        type="button"
        className="q-btn sm"
        aria-label={`Build log, ${file}`}
        onClick={() => read(taskId, file, view)}
      >
        <BookOpenIcon className="size-3.5" aria-hidden="true" />
        Build log
      </button>
    </div>
  )
}
