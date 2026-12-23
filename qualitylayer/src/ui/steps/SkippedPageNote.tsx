// The page file a factory would use for this stage, left aside for the error in it.

import { InfoIcon } from "lucide-react"
import { sharedPageFile, skippedPageText } from "../../core/factory/page-files.ts"
import type { TaskDetail } from "../api.ts"
import "./no-step-note.css"

export function SkippedPageNote({
  task,
  surface,
}: {
  task: Pick<TaskDetail, "factoryRun">
  surface: Parameters<typeof sharedPageFile>[1]
}) {
  const files = [sharedPageFile("repository", surface), sharedPageFile("person", surface)]
  return (task.factoryRun?.skippedPages ?? [])
    .filter(({ file }) => files.includes(file))
    .map((page) => (
      <p key={page.file} className="no-step-note" data-testid="skipped-page">
        <InfoIcon aria-hidden="true" />
        {skippedPageText(page)}
      </p>
    ))
}
