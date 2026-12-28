// What changed in the Plan's text since its last version, for a stop that shows the plain document. A
// drawn page is compared as it looks (StopCompare).

import { HistoryIcon } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import type { PlanRevisionHistory } from "../../../core/task/plan-revisions.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { StopLine } from "./StopLines.tsx"
import { sectionChangesSince } from "./section-changes.ts"

/** Lines a section shows before it only counts the rest. */
const LINES_SHOWN = 8

function useRevisions(
  api: Api | undefined,
  taskId: string,
  markdown: string,
): PlanRevisionHistory | null {
  const [history, setHistory] = useState<PlanRevisionHistory | null>(null)
  useEffect(() => {
    if (typeof api?.planRevisions !== "function" || markdown.trim() === "") {
      setHistory(null)
      return
    }
    const controller = new AbortController()
    api.planRevisions(taskId, controller.signal).then(
      (found) => !controller.signal.aborted && setHistory(found),
      () => !controller.signal.aborted && setHistory(null),
    )
    return () => controller.abort()
  }, [api, taskId, markdown])
  return history
}

export function DocumentRevisions({
  task,
  markdown,
  api,
}: {
  task: Pick<TaskDetail, "id">
  markdown: string
  api: Api | undefined
}) {
  const previous = useRevisions(api, task.id, markdown)?.previous ?? null
  const groups = useMemo(
    () => (previous === null ? [] : sectionChangesSince(previous.markdown, markdown)),
    [previous, markdown],
  )
  const total = groups.reduce((sum, group) => sum + group.added.length, 0)
  if (previous === null || total === 0) return null
  return (
    <StopLine
      icon={HistoryIcon}
      count={total}
      words={total === 1 ? "new line" : "new lines"}
      title="New since the last version"
      testId="document-revisions"
    >
      {groups.map(({ section, added }) => (
        <div key={section} className="stop-revision">
          <h3>{section}</h3>
          <ul>
            {added.slice(0, LINES_SHOWN).map((line) => (
              <li key={line}>
                <InlineMarkdown text={line} />
              </li>
            ))}
            {added.length > LINES_SHOWN ? <li>+{added.length - LINES_SHOWN} more lines</li> : null}
          </ul>
        </div>
      ))}
    </StopLine>
  )
}
