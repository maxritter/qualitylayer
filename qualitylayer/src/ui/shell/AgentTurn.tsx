import { resolveTaskAttention } from "../../core/interaction-shell/attention.ts"
import { shellStatus } from "../../core/interaction-shell/status.ts"
import { agentName } from "../../core/live/liveness.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"

/**
 * Only actionable recovery belongs in the body; activity, check progress included, lives in the header.
 * The banner over the page says that the agent stopped and continues it: this line stands only while
 * the banner says something else, such as a question that waits.
 */
export function AgentTurn({
  task,
  onOpenAgent,
}: Pick<TaskSurfaceProps, "task" | "onCopy" | "view" | "onOpenAgent">) {
  const status = shellStatus(task)
  if (status.state !== "stopped") return null
  if (resolveTaskAttention(task)?.kind === "session-stalled") return null
  // One status line with the stop mark the agent chip uses; the Agent sidebar owns Continue and
  // the terminal prompt. With that sidebar closed the line carries one quiet link that opens it.
  return (
    <section
      className="ir-agent-turn ir-agent-stopped ir-agent-line"
      data-testid="interaction-agent-turn"
    >
      <i className="ir-agent-stop" aria-hidden="true" />
      <h2>{`${agentName(status.agent)} stopped`}</h2>
      <span className="ir-agent-line-sub">work kept</span>
      {onOpenAgent ? (
        <button
          type="button"
          className="q-btn sm quiet ir-agent-continue"
          data-testid="agent-continue"
          onClick={onOpenAgent}
        >
          Continue
        </button>
      ) : null}
    </section>
  )
}
