// A factory's runs as rows: the task, where it stands now, who works on it and how long it took.
import { CalendarClockIcon, PanelsTopLeftIcon, SquareTerminalIcon } from "lucide-react"
import { Fragment, useState } from "react"
import { tokenWords } from "../../core/cost/labels.ts"
import { frozenWords } from "../../core/factory-runtime/round-contract.ts"
import type { FactoryRunRow, FactorySpec } from "../../factory-contracts.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { FactoryRunsRounds } from "./FactoryRunsRounds.tsx"
import {
  formatDateTimeLocal,
  formatDuration,
  formatRelativeTime,
  humanAgentName,
  runTotalDurationMs,
} from "./factory-helpers.ts"
import { roleName } from "./factory-words.ts"
import { type ShownRun, shownTone, shownWord } from "./run-status.ts"

function runTitle(run: FactoryRunRow): string {
  if (run.title) return run.title
  if (run.taskSlug) return run.taskSlug.replace(/^\d{4}-\d{2}-\d{2}-/, "").replace(/-/g, " ")
  return "Untitled run"
}

function RunTask({
  run,
  onOpenTask,
}: {
  run: FactoryRunRow
  onOpenTask?: (taskId: string) => void
}) {
  const { taskId } = run
  if (!taskId || !onOpenTask)
    return <strong title="This task's record is not on this computer.">{runTitle(run)}</strong>
  return (
    <button
      type="button"
      className="fac-run-link"
      onClick={(event) => {
        event.stopPropagation()
        onOpenTask(taskId)
      }}
    >
      {runTitle(run)}
    </button>
  )
}

/** Where the task was started: the App, a terminal, the Board, an issue or a schedule. */
function StartedFrom({ trigger }: { trigger: FactoryRunRow["trigger"] | undefined }) {
  const scheduled = trigger?.kind === "automation"
  const by = trigger?.kind === "manual" ? trigger.by : "cli"
  const Icon = scheduled ? CalendarClockIcon : by === "cli" ? SquareTerminalIcon : PanelsTopLeftIcon
  const words = scheduled
    ? roleName(trigger.automationId)
    : { app: "App", cli: "Terminal", board: "Board", issue: "Issue" }[by]
  const from = scheduled ? trigger.commandsFrom : undefined
  return (
    <>
      <span className="fac-cell-inline">
        <Icon size={13} aria-hidden="true" />
        <span>{words}</span>
      </span>
      {from ? (
        <div className="fac-note">
          Commands of {frozenWords(from, formatDateTimeLocal(from.at))}
        </div>
      ) : null}
    </>
  )
}

function Agents({ run }: { run: FactoryRunRow }) {
  const agents = new Set((run.attempts ?? []).flatMap((a) => a.resolvedAgent ?? []))
  if (agents.size === 0) return <span className="fac-num">—</span>
  return (
    <span className="fac-cell-inline">
      {[...agents].map((agent) => (
        <AgentMark key={agent} agent={agent} size={14} title={humanAgentName(agent)} />
      ))}
    </span>
  )
}

/** The new tokens are what the agents read for the first time and what they wrote. */
const outputHint = (usage: FactoryRunRow["usage"]) =>
  usage?.output ? `${tokenWords(usage.output)} of the new ones are output` : undefined

function Tokens({ usage }: Pick<FactoryRunRow, "usage">) {
  if (!usage || usage.tokens === 0) return "—"
  return `${tokenWords(usage.tokens - usage.cached)} new, ${tokenWords(usage.cached)} cached`
}

/** One run's row; a click or Enter on it opens its rounds. */
function RunRow({
  run,
  stage,
  counted,
  open,
  onToggle,
  onOpenTask,
}: {
  run: ShownRun
  stage: string
  counted: boolean
  open: boolean
  onToggle: () => void
  onOpenTask: ((taskId: string) => void) | undefined
}) {
  const took = runTotalDurationMs(run)
  return (
    <tr
      tabIndex={0}
      aria-expanded={open}
      style={{ cursor: "pointer" }}
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key !== "Enter" && event.key !== " ") return
        event.preventDefault()
        onToggle()
      }}
    >
      <td>
        <RunTask run={run} {...(onOpenTask ? { onOpenTask } : {})} />
      </td>
      <td>
        <span className="fac-cell-inline">
          <span className="fac-bp-run" data-tone={shownTone(run)} />
          <span>{shownWord(run)}</span>
        </span>
      </td>
      <td>{stage}</td>
      <td>{run.projectName ?? run.projectId}</td>
      <td>
        <StartedFrom trigger={run.trigger} />
      </td>
      <td>
        <Agents run={run} />
      </td>
      <td className="fac-num">{formatRelativeTime(run.updatedAt)}</td>
      <td className="fac-num">{took > 0 ? formatDuration(took) : "—"}</td>
      {counted ? (
        <td className="fac-num" title={outputHint(run.usage)}>
          <Tokens usage={run.usage} />
        </td>
      ) : null}
    </tr>
  )
}

export function FactoryRunsTable({
  spec,
  runs,
  onOpenTask,
}: {
  spec: FactorySpec
  runs: readonly ShownRun[]
  onOpenTask?: (taskId: string) => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const stageName = (id: string | undefined) =>
    id
      ? (spec.blueprint.stages[id]?.displayName ?? (id === "end" ? "Finished" : roleName(id)))
      : "—"
  const counted = runs.some(({ usage }) => usage && usage.tokens > 0)
  return (
    <div className="fac-card">
      <div className="fac-table-wrap">
        <table className="fac-table">
          <thead>
            <tr>
              <th>Task</th>
              <th>Status</th>
              <th>Stage</th>
              <th>Repository</th>
              <th>Started from</th>
              <th>Agents</th>
              <th>Updated</th>
              <th>Took</th>
              {counted ? <th>Tokens</th> : null}
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => {
              const isOpen = open === run.runId
              return (
                <Fragment key={run.runId}>
                  <RunRow
                    run={run}
                    stage={stageName(run.stage)}
                    counted={counted}
                    open={isOpen}
                    onToggle={() => setOpen(isOpen ? null : run.runId)}
                    onOpenTask={onOpenTask}
                  />
                  {isOpen ? (
                    <tr>
                      <td colSpan={counted ? 9 : 8}>
                        <FactoryRunsRounds spec={spec} run={run} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
