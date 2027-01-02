// Runs: a factory's runs with filters, and a strip of figures from three runs on.
import { HistoryIcon, XIcon } from "lucide-react"
import { type ReactElement, useState } from "react"
import type { FactorySpec } from "../../factory-contracts.ts"
import { ReportPage } from "../automations/ReportPage.tsx"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { PageEmpty, PageNoMatch } from "../kit/PageHead.tsx"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { projectLabel } from "../sidebar/project-model.ts"
import { FactoryRunsTable } from "./FactoryRunsTable.tsx"
import { FactoryStageOverview } from "./FactoryStageOverview.tsx"
import {
  computeFigures,
  type Figures,
  formatDuration,
  formatRelativeTime,
} from "./factory-helpers.ts"
import { roleName } from "./factory-words.ts"
import { type ShownRun, shownWord } from "./run-status.ts"

export type FactoryRunsTabProps = {
  spec: FactorySpec
  /** Runs of this factory across every registered repository. */
  runs: readonly ShownRun[]
  /** Opens the run's task, at its waiting or active stage (P1-22). */
  onOpenTask?: (taskId: string) => void
  /** Show only runs that reached this stage; null shows all. */
  stageId?: string | null
  onStage: (stageId: string | null) => void
}

function matchesStatus(run: ShownRun, filter: string): boolean {
  return filter === "all" || run.shown === filter
}

function reachedStage(run: ShownRun, stageId: string | null | undefined): boolean {
  if (!stageId) return true
  return (run.attempts ?? []).some((a) => a.stageId === stageId) || run.stage === stageId
}

const STATUS_FILTERS = [
  { value: "all", label: "All statuses" },
  { value: "waiting-human", label: "Needs you" },
  { value: "running", label: "Running" },
  { value: "no-agent", label: "No agent" },
  { value: "completed", label: "Done" },
  { value: "failed", label: "Failed" },
  { value: "blocked-recovery", label: "Blocked" },
]

/** The figures of the runs the table shows, from three on. */
function TelemetryStrip({ figures }: { figures: Figures }) {
  return (
    <div className="fac-tel-strip" data-testid="factory-telemetry-strip">
      <span>
        <b>{figures.runs}</b> runs
      </span>
      <span>
        <b>{figures.firstTimeRight === null ? "—" : `${figures.firstTimeRight}%`}</b> right the
        first time
      </span>
      <span>
        <b>{figures.rounds?.toFixed(1) ?? "—"}</b> fix rounds each
      </span>
      <span>
        <b>{figures.medianMs === null ? "—" : formatDuration(figures.medianMs)}</b> to finish
      </span>
    </div>
  )
}

type AutomationRun = NonNullable<ShownRun["automationRun"]>

/** What a schedule's run did: its page, the pull requests it touched and what it asks. */
function AutomationRunCard({ row, run }: { row: ShownRun; run: AutomationRun }) {
  return (
    <section className="fac-card" data-testid="automation-run">
      <div className="fac-card-head">
        <strong>
          {roleName(run.automationId)} · {formatRelativeTime(run.updatedAt)}
        </strong>
        <span
          style={{
            color: row.shown === "waiting-human" ? "var(--ql-amber-ink)" : undefined,
          }}
        >
          {shownWord(row)}
        </span>
      </div>
      <div className="fac-card-row">
        <InlineMarkdown text={run.title} />
      </div>
      {run.hasPage ? <ReportPage run={run} /> : null}
      {run.prs.map((pr) => (
        <PullRequestRow key={`${pr.repository}#${pr.number}`} pr={pr} />
      ))}
      <Escalations escalations={run.escalations} />
    </section>
  )
}

function PullRequestRow({ pr }: { pr: AutomationRun["prs"][number] }) {
  return (
    <div
      className="fac-card-row"
      style={{ display: "grid", gridTemplateColumns: "minmax(160px,1fr) 2fr 130px" }}
    >
      <strong>
        {pr.repository} #{pr.number}
      </strong>
      <span>
        {pr.changes.includes("comments") ? "Review activity · " : ""}
        {pr.approval.replaceAll("_", " ").toLowerCase()}
      </span>
      <span
        style={{
          textAlign: "right",
          color: pr.build === "failed" ? "var(--ql-danger)" : undefined,
        }}
      >
        Build {pr.build}
      </span>
    </div>
  )
}

function Escalations({ escalations }: Pick<AutomationRun, "escalations">) {
  if (escalations.length === 0) return null
  return (
    <>
      <div className="fac-card-head" style={{ color: "var(--ql-amber-ink)" }}>
        Escalations
      </div>
      {escalations.map((e) => (
        <div className="fac-card-row" key={e.question}>
          <span>
            {e.repository ? `${e.repository} #${e.number} · ` : ""}
            <InlineMarkdown text={e.question} />
          </span>
        </div>
      ))}
    </>
  )
}

export function FactoryRunsTab({
  spec,
  runs: read,
  onOpenTask,
  stageId = null,
  onStage,
}: FactoryRunsTabProps): ReactElement {
  const looks = useProjectLooks()
  const runs = read.map((run) => {
    const name = run.projectName ?? run.projectId
    return { ...run, projectName: projectLabel({ id: run.projectId, name }, looks) }
  })
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [repoFilter, setRepoFilter] = useState<string>("all")
  const repos = [...new Map(runs.map((r) => [r.projectId, r.projectName] as const)).entries()]
  const inRepos = runs.filter((r) => repoFilter === "all" || r.projectId === repoFilter)
  const filteredRuns = inRepos.filter(
    (r) => matchesStatus(r, statusFilter) && reachedStage(r, stageId),
  )
  const taskRuns = filteredRuns.filter((r) => !r.automationRun)
  const figures = taskRuns.length < 3 ? null : computeFigures(taskRuns)

  return (
    <div className="fac-scroll-pane" data-testid="factory-runs-tab">
      <div className="fac-pane">
        <div className="fac-pane-head">
          <h2 className="sr-only">Runs</h2>
          <FieldSelect
            label="Filter runs by status"
            value={statusFilter}
            options={STATUS_FILTERS}
            onChange={setStatusFilter}
          />
          {repos.length > 1 ? (
            <FieldSelect
              label="Filter runs by repository"
              value={repoFilter}
              options={[
                { value: "all", label: "All repositories" },
                ...repos.map(([value, label]) => ({ value, label })),
              ]}
              onChange={setRepoFilter}
            />
          ) : null}
          {stageId ? (
            <button type="button" className="fac-src-chip" onClick={() => onStage(null)}>
              <span>{spec.blueprint.stages[stageId]?.displayName ?? stageId}</span>
              <XIcon size={12} aria-hidden="true" />
              <span className="sr-only">Show all stages</span>
            </button>
          ) : null}
        </div>

        {figures ? <TelemetryStrip figures={figures} /> : null}

        <FactoryStageOverview spec={spec} runs={inRepos} stageId={stageId} onStage={onStage} />

        {filteredRuns.map((row) =>
          row.automationRun ? (
            <AutomationRunCard key={row.automationRun.runId} row={row} run={row.automationRun} />
          ) : null,
        )}
        {taskRuns.length > 0 ? (
          <FactoryRunsTable spec={spec} runs={taskRuns} {...(onOpenTask ? { onOpenTask } : {})} />
        ) : null}
        {runs.length === 0 ? (
          <PageEmpty
            icon={HistoryIcon}
            title="No runs yet"
            text={`A task on ${spec.name} shows here with its stage and what it needs from you.`}
          />
        ) : filteredRuns.length === 0 ? (
          <PageNoMatch title="No runs match" />
        ) : null}
      </div>
    </div>
  )
}
