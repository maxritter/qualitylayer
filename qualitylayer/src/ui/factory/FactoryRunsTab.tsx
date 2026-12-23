// Runs: a factory's runs with filters, and a strip of figures from three runs on.
import { HistoryIcon, XIcon } from "lucide-react"
import { type ReactElement, useState } from "react"
import type { FactorySpec } from "../../factory-contracts.ts"
import { ReportPage } from "../automations/ReportPage.tsx"
import { FieldSelect } from "../kit/FieldSelect.tsx"
import { PageEmpty, PageNoMatch } from "../kit/PageHead.tsx"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { FactoryRunsTable } from "./FactoryRunsTable.tsx"
import { FactoryStageOverview } from "./FactoryStageOverview.tsx"
import { computeTelemetryStrip, formatRelativeTime } from "./factory-helpers.ts"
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

export function FactoryRunsTab({
  spec,
  runs,
  onOpenTask,
  stageId = null,
  onStage,
}: FactoryRunsTabProps): ReactElement {
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [repoFilter, setRepoFilter] = useState<string>("all")
  const repos = [
    ...new Map(runs.map((r) => [r.projectId, r.projectName ?? r.projectId] as const)).entries(),
  ]
  const strip = computeTelemetryStrip(runs.filter((r) => !r.automationRun))
  const inRepos = runs.filter((r) => repoFilter === "all" || r.projectId === repoFilter)
  const filteredRuns = inRepos.filter(
    (r) => matchesStatus(r, statusFilter) && reachedStage(r, stageId),
  )
  const taskRuns = filteredRuns.filter((r) => !r.automationRun)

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

        {strip ? (
          <div className="fac-tel-strip" data-testid="factory-telemetry-strip">
            <span>
              <b>{strip.runCount}</b> runs
            </span>
            <span>
              <b>{strip.firstPassPct}%</b> right the first time
            </span>
            <span>
              <b>{strip.avgFixRounds}</b> fix rounds each
            </span>
            <span>
              <b>{strip.medianDuration}</b> to finish
            </span>
          </div>
        ) : null}

        <FactoryStageOverview spec={spec} runs={inRepos} stageId={stageId} onStage={onStage} />

        {filteredRuns.map((row) => {
          const run = row.automationRun
          return run ? (
            <section key={run.runId} className="fac-card" data-testid="automation-run">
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
                <div
                  key={`${pr.repository}#${pr.number}`}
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
              ))}
              {run.escalations.length > 0 ? (
                <>
                  <div className="fac-card-head" style={{ color: "var(--ql-amber-ink)" }}>
                    Escalations
                  </div>
                  {run.escalations.map((e) => (
                    <div className="fac-card-row" key={e.question}>
                      <span>
                        {e.repository ? `${e.repository} #${e.number} · ` : ""}
                        <InlineMarkdown text={e.question} />
                      </span>
                    </div>
                  ))}
                </>
              ) : null}
            </section>
          ) : null
        })}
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
