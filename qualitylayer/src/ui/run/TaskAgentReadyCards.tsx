import { CopyIcon, FolderIcon, HammerIcon, PlayIcon } from "lucide-react"
import type { ReactNode } from "react"
import { agentIdOf } from "../../core/interaction-shell/status.ts"
import { agentName } from "../../core/live/liveness.ts"
import type { TaskDetail } from "../api.ts"
import { WhoMark } from "../kit/WhoMark.tsx"
import { ExistingPlanContext } from "./ExistingPlanContext.tsx"

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

export function checkoutContext(path: string) {
  const parts = path.split(/[\\/]/).filter(Boolean)
  const name = parts.at(-1) ?? path
  if (path.length <= 46 || parts.length <= 3) return { name, shown: path }
  const separator = path.includes("\\") ? "\\" : "/"
  const prefix = path.startsWith("\\\\")
    ? `\\\\${parts[0]}`
    : path.startsWith("/")
      ? `/${parts.slice(0, 2).join("/")}`
      : parts[0]
  return { name, shown: [prefix, "…", ...parts.slice(-2)].join(separator) }
}

export function launchHeadingText(
  task: TaskDetail,
  earlier: boolean,
  planning: boolean,
  awaitsPullRequest: boolean,
) {
  if (earlier) return "Earlier workflow"
  if (task.type === "review") return "Continue this review"
  if (task.stage === "verify") return "Continue verification"
  if (planning) return "Continue planning"
  return awaitsPullRequest ? "Continue review" : "Continue this task"
}

export function TaskApprovalReadyCard({
  task,
  approval,
  contextRequest,
}: {
  task: TaskDetail
  approval: "Plan" | "Verify"
  contextRequest: ReactNode
}) {
  return (
    <div className="q-agent-empty-message" data-testid="task-agent-ready">
      {contextRequest}
      <h2>Ready for your {approval}</h2>
      <p>The recorded work is ready for your decision here or in your own agent.</p>
      <p>
        No outside session has reported its presence here. Approval does not start or move an agent.
      </p>
      <ExistingPlanContext task={task} />
    </div>
  )
}

function TaskBuildsNextCard({
  route,
  onBuildOptions,
}: {
  route: NonNullable<TaskDetail["start"]>
  onBuildOptions?: () => void
}) {
  const name =
    route.agent === undefined || route.agent === "other" ? "your agent" : agentName(route.agent)
  const compact = route.compact === true
  return (
    <div className="q-agent-empty-message q-agent-ready" data-testid="task-agent-builds-next">
      <section className="q-agent-ready-card" aria-label="Builds next">
        <h2 className="q-agent-ready-head">
          <WhoMark who={compact ? "you" : "agent"} />
          {compact
            ? "Approved · build here, from the Plan"
            : "Approved · keeping this conversation"}
        </h2>
        <p className="q-agent-ready-size">
          <HammerIcon size={13} aria-hidden="true" />
          {compact ? `Building directly in ${name}.` : "The same conversation builds it next."}
        </p>
        {onBuildOptions ? (
          <div className="q-agent-ready-actions">
            <button type="button" className="q-btn sm" onClick={onBuildOptions}>
              <PlayIcon size={13} aria-hidden="true" />
              Start building here instead
            </button>
          </div>
        ) : null}
      </section>
    </div>
  )
}

export function TaskBuildReadyCard({
  task,
  contextRequest,
  onBuildOptions,
  onCopy,
}: {
  task: TaskDetail
  contextRequest: ReactNode
  onBuildOptions?: () => void
  onCopy: (text: string, note: string) => unknown
}) {
  const route = task.start?.route === true && task.start.where === "here" ? task.start : null
  if (route !== null) return <TaskBuildsNextCard route={route} onBuildOptions={onBuildOptions} />
  const start = task.implementStart
  const prompt =
    start?.agents.find((option) => option.agent === agentIdOf(task))?.prompt ??
    start?.agents[0]?.prompt ??
    null
  const sizeLine =
    start && start.slices > 0
      ? `Plan approved · ${plural(start.slices, "step")}${start.tasks > 0 ? ` · ${plural(start.tasks, "task")}` : ""}`
      : "Plan approved"
  return (
    <div className="q-agent-empty-message q-agent-ready" data-testid="task-agent-build-ready">
      {contextRequest}
      <section className="q-agent-ready-card" aria-label="Ready to build">
        <h2 className="q-agent-ready-head">
          <WhoMark who="you" />
          Ready to build
        </h2>
        <p className="q-agent-ready-size">
          <HammerIcon size={13} aria-hidden="true" />
          {sizeLine}
        </p>
        <div className="q-agent-ready-actions">
          {onBuildOptions ? (
            <button type="button" className="q-btn sm primary" onClick={onBuildOptions}>
              <PlayIcon size={13} aria-hidden="true" />
              Start the build
            </button>
          ) : null}
          {prompt ? (
            <button
              type="button"
              className="q-btn sm"
              onClick={() => void onCopy(prompt, "Copied the build prompt")}
            >
              <CopyIcon size={13} aria-hidden="true" />
              Copy prompt
            </button>
          ) : null}
        </div>
      </section>
    </div>
  )
}

export function TaskCheckoutFolder({ checkout }: { checkout: string | undefined }) {
  if (!checkout) return null
  const folder = checkoutContext(checkout)
  return (
    <fieldset className="q-task-launch-folder" aria-label={`Project folder: ${checkout}`}>
      <span aria-hidden="true">
        <FolderIcon size={14} aria-hidden="true" />
        <b title={checkout}>{folder.name}</b>
      </span>
      <code title={checkout} aria-hidden="true">
        {folder.shown}
      </code>
    </fieldset>
  )
}
