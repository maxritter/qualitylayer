// One automation of a factory: whether it runs on this computer, when, what it did last, and what a
// try without changes would start.
import {
  AlertTriangleIcon,
  BotIcon,
  CalendarClockIcon,
  FolderOpenIcon,
  FolderTreeIcon,
  GitPullRequestIcon,
  HistoryIcon,
  HourglassIcon,
  type LucideIcon,
  PlayIcon,
  ShieldCheckIcon,
  ShieldIcon,
  SquareTerminalIcon,
  ZapIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import {
  boundsOf,
  frozenNote,
  frozenWords,
  runsWords,
} from "../../core/factory-runtime/round-contract.ts"
import type { AutomationState, RoundTerms } from "../../core/factory-runtime/round-terms.ts"
import { timeWords } from "../../core/factory-runtime/schedule-words.ts"
import { triggerRows, waitWords } from "../../core/factory-runtime/trigger-rows.ts"
import type {
  FactoryAutomationDef,
  FactorySpec,
  RunNowResult,
  TriggerRow,
} from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import { Switch } from "../components/ui/switch.tsx"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import {
  automationStatusText,
  automationTone,
  formatDateTimeLocal,
  humanAgentName,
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
  runtime: AutomationState | undefined
}

type CardProps = AutomationProps & {
  spec: FactorySpec
  busy: boolean
  /** Its switch belongs to one repository; `pick` chooses it where the factory runs in any. */
  repository: { chosen: boolean; pick?: ReactNode }
  onToggle: (enabled: boolean) => void
  onTest: () => void
  onRunNow: () => void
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

function switchWords(on: boolean, round?: RoundTerms): string {
  if (on) return "On"
  return round && !round.refusal ? "Off · turning it on allows all of this" : "Off"
}

function CardHead({
  def,
  runtime,
  busy,
  repository,
  onToggle,
}: Pick<CardProps, "def" | "runtime" | "busy" | "repository" | "onToggle">) {
  const enabled = Boolean(runtime?.enabledLocally)
  // A changed factory waits for a new yes: its switch stands off, and turning it on gives that.
  const on = enabled && !runtime?.consentStale
  const refused = Boolean(runtime?.round?.refusal) && !on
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
        {repository.pick}
        {repository.chosen ? (
          <span style={{ fontSize: 12, color: "var(--ql-text-dim)" }}>
            {switchWords(on, runtime?.round)}
          </span>
        ) : null}
        <Switch
          checked={on}
          disabled={busy || !repository.chosen || refused}
          aria-label={`Turn ${roleName(def.id)} on here`}
          onCheckedChange={onToggle}
        />
      </div>
    </div>
  )
}

/** Its runs are kept in a log of their own instead of a task each. */
function keepsRunLog(def: FactoryAutomationDef, spec: FactorySpec): boolean {
  if (spec.background) return false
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

/** When a schedule comes next, and what becomes of one that was missed. */
function NextNote({ row, runtime, def }: AutomationProps & { row: TriggerRow }) {
  if (row.who !== undefined) return <>{row.who}. Looked for every minute.</>
  const { nextRunAt } = row
  const next = nextRunAt && runtime ? timeWords(nextRunAt, runtime.timezone) : null
  return (
    <>
      {next ? `Next ${next}. ` : ""}
      {runtime && runtime.missedTicksCoalesced > 0
        ? `Last wake combined ${plural(runtime.missedTicksCoalesced, "missed run")}`
        : humanMissedPolicy(def.missed)}
      .
    </>
  )
}

/** One row for each schedule and event, also where no repository is chosen yet. */
function TriggerRows({ def, runtime, timezone }: AutomationProps & { timezone: string }) {
  const rows = runtime?.triggers ?? triggerRows(def, { timezone, now: 0, enabled: false })
  return (
    <>
      {rows.map((row, at) => (
        <FactRow
          // biome-ignore lint/suspicious/noArrayIndexKey: two rows may say the same, and none ever moves
          key={at}
          Icon={row.who === undefined ? CalendarClockIcon : ZapIcon}
          title={row.words}
          note={<NextNote row={row} def={def} runtime={runtime} />}
        />
      ))}
    </>
  )
}

/** What its schedule waits for, before anything else the card says. */
function WaitRow({ runtime }: Pick<AutomationProps, "runtime">) {
  const words = runtime && waitWords(runtime)
  if (!words || !runtime.waitsFor) return null
  const { task, pullRequest } = runtime.waitsFor
  const id = encodeURIComponent(`${runtime.ref.projectId}~${task}`)
  return (
    <FactRow
      Icon={HourglassIcon}
      title={
        pullRequest === null ? "Waits for its last task" : `Waits for pull request #${pullRequest}`
      }
      warns
      note={`${words}.`}
    >
      <a className="fac-inline-link" style={{ fontSize: 12 }} href={`#/task/${id}`}>
        Open task
      </a>
    </FactRow>
  )
}

/** Starting it by hand: without changes, or one round for real. */
function NowRow({
  runtime,
  busy,
  repository,
  onTest,
  onRunNow,
}: Pick<CardProps, "busy" | "onRunNow" | "onTest" | "repository" | "runtime">) {
  const on = runtime?.enabledLocally && !runtime.consentStale
  const all = runtime?.round ? "does all of this once, without asking" : "starts it once"
  return (
    <FactRow
      Icon={PlayIcon}
      title="Start it yourself"
      note={on ? `Run now ${all}.` : `Run now ${all}. It stays off.`}
    >
      <div className="fac-card-actions">
        <Button size="sm" variant="outline" disabled={busy} onClick={onTest}>
          <span>Try without changes</span>
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !repository.chosen || Boolean(runtime?.round?.refusal)}
          onClick={onRunNow}
        >
          <PlayIcon size={13} aria-hidden="true" />
          <span>Run now</span>
        </Button>
      </div>
    </FactRow>
  )
}

function Lines({ lines }: { lines: readonly string[] }) {
  return (
    <ul className="fac-round-lines">
      {lines.map((line) => (
        <li key={line}>
          <code>{line}</code>
        </li>
      ))}
    </ul>
  )
}

/** What a round does alone, all of it, for the person to read before they turn it on. */
function RoundRows({ round }: { round: RoundTerms }) {
  const { own, others, moves, repositories, commands, runs, frozen, read, agents, refusal } = round
  return (
    <>
      <FactRow
        Icon={GitPullRequestIcon}
        title="Without asking"
        note={
          <>
            <div>In {repositories.join(", ") || "this repository"}</div>
            {own.length > 0 ? <div>Your pull requests: {own.join(", ")}</div> : null}
            {others.length > 0 ? <div>Other people’s: {others.join(", ")}</div> : null}
            {own.length + others.length === 0 ? (
              <div>It changes no pull request</div>
            ) : (
              boundsOf(moves).map((line) => <div key={line}>{line}</div>)
            )}
          </>
        }
      />
      {commands.length > 0 ? (
        <FactRow
          Icon={SquareTerminalIcon}
          title="Commands with your sign-ins"
          note={
            <>
              <Lines lines={commands} />
              {runs > 0 ? <div>{runsWords(runs)}</div> : null}
              <div>
                {frozenNote(frozen ? frozenWords(frozen, formatDateTimeLocal(frozen.at)) : null)}
              </div>
            </>
          }
        />
      ) : null}
      {read.length > 0 ? (
        <FactRow
          Icon={FolderOpenIcon}
          title="Reads in your home folder"
          note={<Lines lines={read} />}
        />
      ) : null}
      <FactRow
        Icon={BotIcon}
        title="Agent"
        warns={refusal !== undefined}
        note={refusal ?? "No network and no sign-ins of its own"}
      >
        <span className="fac-cell-inline" style={{ fontSize: 13 }}>
          {agents.map((agent) => (
            <span key={agent} className="fac-cell-inline">
              <AgentMark agent={agent} size={14} title={humanAgentName(agent)} />
              {humanAgentName(agent)}
            </span>
          ))}
        </span>
      </FactRow>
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
  repository,
  onToggle,
  onTest,
  onRunNow,
  onOpenFile,
}: CardProps) {
  return (
    <section className="fac-card" data-automation-id={def.id}>
      <CardHead
        def={def}
        runtime={runtime}
        busy={busy}
        repository={repository}
        onToggle={onToggle}
      />
      <WaitRow runtime={runtime} />
      {keepsRunLog(def, spec) ? (
        <FactRow Icon={HistoryIcon} title="Last run" note={<LastRunNote runtime={runtime} />} />
      ) : null}
      <TriggerRows def={def} runtime={runtime} timezone={spec.timezone ?? "UTC"} />
      {runtime?.round ? <RoundRows round={runtime.round} /> : null}
      <NowRow
        runtime={runtime}
        busy={busy}
        repository={repository}
        onTest={onTest}
        onRunNow={onRunNow}
      />
      <FactRow
        Icon={ShieldIcon}
        title="Text from others"
        note={
          runtime?.round
            ? "Pull request and issue text reaches the agent as quoted data. It cannot add to what is allowed here."
            : "Pull request and issue text reaches the agent as quoted data. It cannot approve or push anything."
        }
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

const STARTED = "Started. It shows under Runs."

/** What became of Run now. */
export function RunNowAnswer({
  automationId,
  result: { started, why },
}: {
  automationId: string
  result: RunNowResult
}) {
  return (
    <div className="fac-dry-result" role="status" data-testid={`run-now-${automationId}`}>
      {started ? (
        <ShieldCheckIcon
          size={15}
          aria-hidden="true"
          style={{ color: "var(--ql-pass)", flexShrink: 0, marginTop: 2 }}
        />
      ) : (
        <AlertTriangleIcon size={15} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
      )}
      <strong>{started ? STARTED : `Nothing started. ${why ?? ""}`}</strong>
    </div>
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
