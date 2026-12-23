import type { TaskSurfaceProps } from "../interaction/props.ts"
import { useDocumentFullSize } from "./mode.ts"

/** The complete Plan as its step page draws it; a task handed back shows its ready prompt instead. */
export function PlanWork(props: TaskSurfaceProps) {
  const full = useDocumentFullSize()
  const { task } = props
  if (task.handedBack && !full)
    return (
      <div className="ir-handback-work" data-testid="handback-work">
        <h2>Ready prompt</h2>
        <p>This change was handed back without a Plan.</p>
        <pre className="whitespace-pre-wrap break-words text-sm">
          <code>{task.handedBack.prompt || task.handedBack.words}</code>
        </pre>
      </div>
    )
  return props.documentReader ?? props.children
}
