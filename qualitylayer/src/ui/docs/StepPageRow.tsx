// The page the person reads at a step, listed in the Files tab under the step's file.

import { LayoutTemplateIcon, PinIcon } from "lucide-react"
import type { StopPage } from "../../core/stop/types.ts"
import type { TaskDetail } from "../api.ts"
import { fullPathOf } from "../DocPathChip.tsx"
import { FileActions } from "../sidebar/FileActions.tsx"
import { Hint } from "../sidebar/Hint.tsx"
import type { DocumentRow } from "./document-states.ts"
import type { FilesTabApi } from "./FilesTabSections.tsx"
import { setDocumentFullSize, setDocumentRecord } from "./mode.ts"

export function StepPageRow({
  task,
  row,
  label,
  api,
  onCopy,
  onOpen,
  onSave,
}: {
  task: TaskDetail
  row: DocumentRow
  label: string
  api?: FilesTabApi | undefined
  onCopy?: ((text: string, note: string) => void) | undefined
  onOpen: (view: string) => void
  onSave: ((page: StopPage) => void) | undefined
}) {
  const page = task.stops?.[row.step]?.page
  const document = row.file
  if (!page || !document) return null
  return (
    <li data-file={page.file} className="ir-doc-entry" data-testid="step-page-row">
      <button
        type="button"
        className="ir-doc-step"
        aria-label={`${label} page ${page.file}`}
        title={fullPathOf(task, page.file)}
        onClick={() => {
          setDocumentRecord(null)
          onOpen(document.name)
          setDocumentFullSize(false)
        }}
      >
        <LayoutTemplateIcon size={12} aria-hidden="true" />
        <span className="ir-doc-step-l">
          <b className="ir-doc-step-t">{label} page</b>
          <span>{page.file.replace(/^.*\//, "")}</span>
        </span>
      </button>
      {api && onCopy ? (
        <FileActions
          detail={task}
          file={{ name: page.file, exists: true }}
          api={api}
          onCopy={onCopy}
          compact
        />
      ) : null}
      {onSave ? (
        <Hint label="Save to library…">
          <button
            type="button"
            className="rs-act"
            aria-label="Save to library"
            onClick={() => onSave(page)}
          >
            <PinIcon aria-hidden="true" />
          </button>
        </Hint>
      ) : null}
    </li>
  )
}
