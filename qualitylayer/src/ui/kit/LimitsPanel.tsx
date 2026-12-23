// The plan limits as each agent reports them: a bar per window showing what is left, a marker where
// an even pace would leave it now, an amber tag on a window running ahead of that pace, and when it
// resets. An agent with no windows keeps its row with what stands where the bars would: no plan limits
// on an API key, or a read that failed with Retry. The agents that report nothing are one quiet row
// of marks (App Model: Plan limits, Settings › Usage).

import { cn } from "cn"
import {
  ChevronRightIcon,
  KeyRoundIcon,
  RotateCwIcon,
  TrendingUpIcon,
  WalletIcon,
} from "lucide-react"
import type { AgentLimits, LimitWindow } from "../../core/limits/index.ts"
import { percentage } from "../../core/usage-display.ts"
import { LOW_LEFT, leftIn, resetIn } from "../agent-window/conversation/limit-values.ts"
import { agoText } from "../settings/usage-model.ts"
import { useUsageDisplay } from "../usage/display-context.tsx"
import { creditsLine } from "./credits-note.ts"
import { AgentMark } from "./marks/index.ts"
import "./limits.css"

/** "Pi and Cursor", "Pi, Cursor and Grok": names in a sentence. */
export function joinNames(names: readonly string[]): string {
  if (names.length < 2) return names.join("")
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}

type Facts = {
  /** What is left, 0 to 100; null when the window has reset and no reading has seen the new one. */
  left: number | null
  /** What an even pace would leave now; null when the reset time is not known. */
  even: number | null
  resets: string | undefined
  ahead: boolean
  words: string
}

function factsOf(window: LimitWindow, now: number): Facts {
  const known = window.reached || window.usedPercent !== null
  const left = known ? leftIn(window) : null
  const even = window.pacePercent === null ? null : 100 - window.pacePercent
  const reset = window.resetsAt !== null && window.resetsAt <= now
  const resets = reset ? "Reset" : resetIn(window.resetsAt, now)
  const ahead = left !== null && left > 0 && even !== null && left < even
  const head = left === null ? "Reset, not read since" : `${left} % left`
  const tail = [
    resets !== undefined && !reset ? `resets in ${resets}` : undefined,
    ahead ? "ahead of an even pace" : undefined,
  ].filter((part) => part !== undefined)
  return { left, even, resets, ahead, words: [head, ...tail].join(", ") }
}

function LimitBar({ window, now }: { window: LimitWindow; now: number }) {
  const { percent } = useUsageDisplay()
  const { left, even, resets, ahead, words } = factsOf(window, now)
  const amount = left === null ? null : percentage(100 - left, percent)
  const marker = even === null ? null : percentage(100 - even, percent)
  const description =
    left === null ? words : words.replace(`${left} % left`, `${amount} % ${percent}`)
  const low = left !== null && left < LOW_LEFT
  const used = left === null ? 0 : 100 - left
  const showAhead = ahead && used >= 70
  return (
    <div className={cn("q-lim-w", low && "low")} data-testid="limit-window">
      <span className="q-lim-l" title={window.label}>
        {window.label}
      </span>
      <span className="q-lim-track" role="img" aria-label={description}>
        {amount !== null ? <i style={{ width: `${amount}%` }} /> : null}
        {marker !== null ? (
          <b style={{ left: `${marker}%` }} title="Where an even pace would be now" />
        ) : null}
      </span>
      <span className="q-lim-n">{amount === null ? "—" : `${amount} %`}</span>
      <span className="q-lim-r">{resets ?? "—"}</span>
      {showAhead ? (
        <span className="q-lim-ahead">
          <TrendingUpIcon className="size-3" aria-hidden="true" />
          ahead of pace
        </span>
      ) : null}
    </div>
  )
}

/** What stands where an agent's bars would: its reason for having none, with Retry when asking again can help. */
function LimitState({
  agent,
  onRetry,
  retrying,
}: {
  agent: AgentLimits
  onRetry: (() => void) | undefined
  retrying: boolean
}) {
  const noPlan = agent.cause === "no-plan"
  return (
    <span className="q-lim-st" title={agent.reason ?? undefined}>
      {noPlan ? <KeyRoundIcon className="size-3" aria-hidden="true" /> : null}
      {noPlan
        ? "API key · no plan limits"
        : agent.cause === "not-read"
          ? "Not read yet"
          : "Couldn't read limits"}
      {!noPlan && onRetry !== undefined ? (
        <button
          type="button"
          className="q-lim-retry"
          aria-label="Retry reading limits"
          title="Read again"
          disabled={retrying}
          onClick={onRetry}
        >
          <RotateCwIcon className={cn("size-3", retrying && "q-lim-spin")} aria-hidden="true" />
        </button>
      ) : null}
    </span>
  )
}

/** One agent with a row: its name and plan, then its windows or what stands in their place. */
function AgentLimitsBlock({
  agent,
  now,
  onRetry,
  retrying,
  own,
  columns,
}: {
  agent: AgentLimits
  now: number
  onRetry: (() => void) | undefined
  retrying: boolean
  /** The agent says when it was read itself, because the page cannot say one time for all. */
  own: boolean
  columns: boolean
}) {
  const reported = agent.state === "reported"
  const { percent } = useUsageDisplay()
  return (
    <section className="q-lim-agent" data-testid="agent-limits" data-agent={agent.agent}>
      <div className={columns ? "q-lim-w q-lim-head" : undefined}>
        <div className="q-lim-h">
          <AgentMark agent={agent.agent} size={14} />
          <b>{agent.name}</b>
          {reported && agent.plan !== null ? <span>{agent.plan}</span> : null}
          {reported && own && agent.at !== null ? (
            <span className="q-lim-st">checked {agoText(agent.at, now)}</span>
          ) : null}
          {reported ? null : <LimitState agent={agent} onRetry={onRetry} retrying={retrying} />}
        </div>
        {columns ? (
          <>
            <span className="q-lim-n">{percent === "used" ? "Used" : "Remaining"}</span>
            <span className="q-lim-r">Resets in</span>
          </>
        ) : null}
      </div>
      {agent.windows.map((window) => (
        <LimitBar key={window.label} window={window} now={now} />
      ))}
      {creditsLine(agent) !== null ? (
        <p className="q-lim-credit" role="note" data-testid="limit-credits">
          <WalletIcon className="size-3" aria-hidden="true" />
          {creditsLine(agent)}
        </p>
      ) : null}
    </section>
  )
}

/** An agent with a row in the panel: one that reports, or one that has something to say in place of windows. */
const hasRow = (agent: AgentLimits): boolean =>
  agent.state === "reported" || (agent.cause !== "unreported" && agent.cause !== "not-installed")

/**
 * Whether an agent's read failed or never happened. The time of the readings is then not said once for
 * all, as if every agent had been read then: each agent that was read says its own.
 */
export const anyUnread = (limits: readonly AgentLimits[]): boolean =>
  limits.some((agent) => agent.cause === "failed" || agent.cause === "not-read")

/** Whether any agent has a row in the panel. */
export const hasLimitRows = (limits: readonly AgentLimits[]): boolean => limits.some(hasRow)

/** The agents with a row and every window they report; nothing when none has one. */
export function LimitsPanel({
  limits,
  now,
  onRetry,
  retrying = false,
}: {
  limits: readonly AgentLimits[]
  now: number
  /** Asks the agents' limits again; without it a failed row has no Retry. */
  onRetry?: () => void
  retrying?: boolean
}) {
  const rows = limits.filter(hasRow)
  const first = rows.find((agent) => agent.state === "reported")
  const unread = anyUnread(limits)
  if (rows.length === 0) return null
  return (
    <div className="q-lim-panel" data-testid="limits-panel">
      {rows.map((agent) => (
        <AgentLimitsBlock
          key={agent.agent}
          agent={agent}
          now={now}
          onRetry={onRetry}
          retrying={retrying}
          own={unread}
          columns={agent === first}
        />
      ))}
    </div>
  )
}

const UNREPORTED_WORDS = "These agents don't report plan limits"
/** Up to this many silent agents stand in the row; more fold into "Not reporting · N", which opens to their marks. */
const SILENT_INLINE = 5

/** One silent agent's dimmed mark: its own tooltip and name say which agent reports nothing. */
function SilentMark({ agent }: { agent: AgentLimits }) {
  return (
    <span
      className="q-lim-silent"
      role="img"
      aria-label={`${agent.name} reports no plan limits`}
      title={`${agent.name} reports no plan limits`}
    >
      <AgentMark agent={agent.agent} size={13} />
    </span>
  )
}

/**
 * The agents that have no limits to report: their dimmed marks and two quiet words, "report no limits",
 * each mark naming its own agent. Past five the marks fold into one "Not reporting · N" row. One tooltip
 * says what the row is, and the accessible name lists the agents.
 */
export function UnreportedLimits({ limits }: { limits: readonly AgentLimits[] }) {
  const silent = limits.filter((agent) => agent.cause === "unreported")
  if (silent.length === 0) return null
  const names = `${UNREPORTED_WORDS}: ${joinNames(silent.map((agent) => agent.name))}`
  const marks = silent.map((agent) => <SilentMark key={agent.agent} agent={agent} />)
  if (silent.length > SILENT_INLINE)
    return (
      <details className="q-lim-unreported q-lim-fold" data-testid="limits-unreported">
        <summary title={UNREPORTED_WORDS} aria-label={names}>
          <ChevronRightIcon className="size-3.5" aria-hidden="true" />
          Not reporting · {silent.length}
        </summary>
        <div className="q-lim-silent-row">{marks}</div>
      </details>
    )
  return (
    <div className="q-lim-unreported" data-testid="limits-unreported" title={UNREPORTED_WORDS}>
      <span className="q-lim-silent-row">{marks}</span>
      <span className="q-lim-silent-words">
        {joinNames(silent.map((agent) => agent.name))} report no limits
      </span>
    </div>
  )
}
