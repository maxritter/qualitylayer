// One automation of a factory: whether it runs on this computer, when, what it did last, and what a
// try without changes would start.
import {
  AlertTriangleIcon,
  CalendarClockIcon,
  FolderTreeIcon,
  HistoryIcon,
  type LucideIcon,
  PlayIcon,
  ShieldCheckIcon,
  ShieldIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import type {
  FactoryAutomationDef,
  FactorySpec,
  LocalAutomationRuntimeState,
} from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import { Switch } from "../components/ui/switch.tsx"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import {
  automationStatusText,
  automationTone,
  formatDateTimeLocal,
  humanCronSchedule,
  humanMissedPolicy,
  humanOverlapResolution,
  plural,
} from "./factory-helpers.ts"
import { roleName } from "./factory-words.ts"

export type TestTriggerResult = {
  matched: boolean
  targetStage: string | null
  path: readonly string[]
  wouldDispatch: boolean
  summary: string
}

type AutomationProps = {
  def: FactoryAutomationDef
  runtime: LocalAutomationRuntimeState | undefined
}

type CardProps = AutomationProps & {
  spec: FactorySpec
  busy: boolean
  repositoryChosen: boolean
  onToggle: (enabled: boolean) => void
  onTest: () => void
  onOpenFile: () => void
}

/** A named fact of the automation, with its action at the end. */
function FactRow({
  Icon,
  title,
  warns,
  note,
  children,
}: {
  Icon: LucideIcon
  title: string
  warns?: boolean
  note: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="fac-card-row">
      <div style={{ display: "grid", gap: 3 }}>
        <span
          className="fac-cell-inline"
          style={{
            fontWeight: 500,
            fontSize: 13,
            ...(warns ? { color: "var(--ql-amber-ink)" } : {}),
          }}
        >
          <Icon size={14} aria-hidden="true" />
          <span>{title}</span>
        </span>
        <span className="fac-note">{note}</span>
      </div>
      {children}
    </div>
  )
}

function switchWords(enabled: boolean, repositoryChosen: boolean): string {
  if (enabled) return "On"
  return repositoryChosen ? "Off" : "Choose a repository to turn on"
}

function CardHead({
  def,
  runtime,
  busy,
  repositoryChosen,
  onToggle,
}: Pick<CardProps, "def" | "runtime" | "busy" | "repositoryChosen" | "onToggle">) {
  const enabled = Boolean(runtime?.enabledLocally)
  return (
    <div className="fac-card-head">
      <h3>{roleName(def.id)}</h3>
      {enabled ? (
        <span
          className="fac-src-chip"
          data-tone={automationTone(runtime)}
          title={runtime?.lastError}
        >
          {automationStatusText(runtime)}
        </span>
      ) : null}
      <div className="fac-card-end">
        <span style={{ fontSize: 12, color: "var(--ql-text-dim)" }}>
          {switchWords(enabled, repositoryChosen)}
        </span>
        <Switch
          checked={enabled}
          disabled={busy || !repositoryChosen}
          aria-label={`Turn ${roleName(def.id)} on here`}
          onCheckedChange={onToggle}
        />
      </div>
    </div>
  )
}

/** Its runs are kept in a log of their own instead of a task each. */
function keepsRunLog(def: FactoryAutomationDef, spec: FactorySpec): boolean {
  const kindMode = spec.kind === "automation" ? "run-log" : "task"
  return (def.dispatchMode ?? spec.dispatchMode ?? kindMode) === "run-log"
}

function LastRunNote({ runtime }: Pick<AutomationProps, "runtime">) {
  const run = runtime?.latestRun
  if (!run) return "Not run yet. Its results show under Runs."
  return (
    <>
      <InlineMarkdown text={run.title} /> · {plural(run.prs.length, "pull request")} ·{" "}
      {plural(run.escalations.length, "escalation")}
    </>
  )
}

function WhenItStarts({ def, runtime }: AutomationProps) {
  const cron = def.triggers.find((t) => t.schedule?.cronUtc)?.schedule?.cronUtc
  if (!cron) return "Starts when something happens."
  return (
    <>
      <span title={cron}>{humanCronSchedule(cron)}</span>
      {runtime?.enabledLocally && runtime.nextRunAt ? (
        <>
          {" "}
          · next {formatDateTimeLocal(runtime.nextRunAt, runtime.timezone)} {runtime.timezone}
        </>
      ) : null}
      .
    </>
  )
}

function ScheduleNote({ def, runtime }: AutomationProps) {
  return (
    <>
      <WhenItStarts def={def} runtime={runtime} />{" "}
      {runtime && runtime.missedTicksCoalesced > 0
        ? `Last wake combined ${plural(runtime.missedTicksCoalesced, "missed run")}.`
        : humanMissedPolicy(def.missed)}
      .
    </>
  )
}

function OverlapRow({ runtime }: Pick<AutomationProps, "runtime">) {
  const warning = runtime?.overlapWarning
  if (!warning) return null
  return (
    <FactRow
      Icon={AlertTriangleIcon}
      title="Something else already does this"
      warns
      note={warning.detail}
    >
      <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        <span className="fac-src-chip" data-tone="warn">
          {humanOverlapResolution(warning.resolution)}
        </span>
        <a className="fac-inline-link" style={{ fontSize: 12 }} href="#/settings/source">
          Settings
        </a>
      </div>
    </FactRow>
  )
}

export function FactoryAutomationCard({
  def,
  runtime,
  spec,
  busy,
  repositoryChosen,
  onToggle,
  onTest,
  onOpenFile,
}: CardProps) {
  return (
    <section className="fac-card" data-automation-id={def.id}>
      <CardHead
        def={def}
        runtime={runtime}
        busy={busy}
        repositoryChosen={repositoryChosen}
        onToggle={onToggle}
      />
      {keepsRunLog(def, spec) ? (
        <FactRow Icon={HistoryIcon} title="Last run" note={<LastRunNote runtime={runtime} />} />
      ) : null}
      <FactRow
        Icon={CalendarClockIcon}
        title="Schedule"
        note={<ScheduleNote def={def} runtime={runtime} />}
      >
        <Button size="sm" variant="outline" disabled={busy} onClick={onTest}>
          <PlayIcon size={13} aria-hidden="true" />
          <span>Try without changes</span>
        </Button>
      </FactRow>
      <FactRow
        Icon={ShieldIcon}
        title="Text from others"
        note="Pull request and issue text reaches the agent as quoted data. It cannot approve or push anything."
      >
        <span className="fac-cell-inline fac-note">
          <ShieldCheckIcon size={13} aria-hidden="true" />
          Always on
        </span>
      </FactRow>
      <OverlapRow runtime={runtime} />
      <FactRow
        Icon={FolderTreeIcon}
        title="File"
        note={
          <>
            <code>{def.automationFile}</code>
            {runtime && runtime.noOpCountSinceLastDispatch > 0
              ? ` · ${plural(runtime.noOpCountSinceLastDispatch, "check")} found nothing new since`
              : ""}
          </>
        }
      >
        <Button size="sm" variant="outline" onClick={onOpenFile}>
          Open file
        </Button>
      </FactRow>
    </section>
  )
}

/** What a try without changes found, and the stage it would start at. */
export function DryRunResult({
  automationId,
  result,
  spec,
}: {
  automationId: string
  result: TestTriggerResult
  spec: FactorySpec
}) {
  return (
    <div className="fac-dry-result" role="status" data-testid={`dry-run-${automationId}`}>
      <ShieldCheckIcon
        size={15}
        aria-hidden="true"
        style={{ color: "var(--ql-pass)", flexShrink: 0, marginTop: 2 }}
      />
      <div style={{ display: "grid", gap: 3 }}>
        <strong>
          {result.matched
            ? "It would start now. Nothing was changed."
            : "It would do nothing now. Nothing was changed."}
        </strong>
        <span>{result.summary}</span>
        {result.targetStage && !result.summary.includes(result.targetStage) ? (
          <span className="fac-note">
            Blueprint marks where it starts:{" "}
            {spec.blueprint.stages[result.targetStage]?.displayName ?? result.targetStage}.
          </span>
        ) : null}
      </div>
    </div>
  )
}
