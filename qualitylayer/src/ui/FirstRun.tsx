// Home before the first task (App Model: first-run-home): the mark, a welcome, one sentence, one
// main action and a quiet tour, then the three steps of a task. The main action is the next move:
// Start your first task once an agent is signed in, else Sign in to that agent, else Set up an agent.
// While the agents' check still runs, the main action waits in its place: Checking your agents….
// The tour starts only from Show me around. The shell's sidebar stays as it is; the licence stays in its foot.

import {
  CodeXmlIcon,
  DownloadIcon,
  ExternalLinkIcon,
  LoaderCircleIcon,
  LogInIcon,
  NetworkIcon,
  PackageIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SquareTerminalIcon,
  UserRoundIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import { AGENT_NAMES, isNativeAgent } from "../core/agents/ids.ts"
import type { DefaultsAgent } from "../core/config-values.ts"
import { FLOW_STEPS } from "../core/flow.ts"
import type { SubagentModels } from "./api.ts"
import { type FirstAgent, UNKNOWN_AGENT } from "./first-run-agent.ts"
import { routeHash } from "./hooks-route-hash.ts"
import { Logo } from "./Logo.tsx"
import { agentTabs } from "./settings/Defaults.tsx"
import { enteredBefore, type PausedTour } from "./tour/session.ts"
import "./first-run.css"

/** The docs guide for working without the App. */
export const WORK_IN_AGENT_DOCS = "https://qualitylayer.dev/docs/work-in-your-agent"

/** What each step adds to its flow line: who has it and its mark, the task header's step icon. The name and caption are the flow's own. */
const PART_LOOK = {
  plan: { who: "You answer and approve", icon: NetworkIcon, you: true },
  implement: { who: "Agents build", icon: CodeXmlIcon, you: false },
  verify: { who: "Agents check, you approve", icon: ShieldCheckIcon, you: true },
} as const

/** How a task runs, in the three steps. Plan and Verify end in the person's two approvals. */
const PARTS = FLOW_STEPS.map((step) => ({
  id: step.id,
  label: step.label,
  steps: step.caption,
  ...PART_LOOK[step.id],
}))

const FIRST_DRAFT_PREF = "qualitylayer-first-task-draft-v1"
function parseFirstDraft(value: unknown): { request: string; agent: DefaultsAgent } | null {
  if (typeof value !== "object" || value === null) return null
  const record = value as { request?: unknown; agent?: unknown }
  if (typeof record.request !== "string") return null
  const agent = record.agent
  if (!isNativeAgent(agent) && agent !== "other") return null
  return { request: record.request, agent }
}

function readFirstDraft(): {
  request: string
  agent: DefaultsAgent
} | null {
  try {
    const raw = localStorage.getItem(FIRST_DRAFT_PREF)
    if (raw === null || raw.length > 256_000) return null
    return parseFirstDraft(JSON.parse(raw))
  } catch {
    return null
  }
}

/** The three steps, played once in sequence on first landing (onboarding.css). */
function FlowRow() {
  return (
    <ol className="q-fr-flow" aria-label="How a task runs" data-testid="flow-strip">
      <i className="q-fr-line" aria-hidden="true">
        <i className="q-fr-fill" />
      </i>
      {PARTS.map((part, i) => (
        <li
          key={part.id}
          className="q-fr-part"
          data-part={part.id}
          data-who={part.you ? "you" : "agent"}
          style={{ "--i": i } as React.CSSProperties}
          title={part.steps}
        >
          <span className="q-fr-ic" aria-hidden="true">
            <part.icon className="size-[18px]" />
            {part.you ? (
              <span className="q-fr-you">
                <UserRoundIcon className="size-2.5" />
              </span>
            ) : null}
          </span>
          <b>{part.label}</b>
          <small>{part.who}</small>
          <span className="sr-only">: {part.steps}</span>
        </li>
      ))}
    </ol>
  )
}

/**
 * The quiet hint under the flow that the App is optional: the phrase to say in an agent, where the
 * questions and approvals go (Settings › Workflow), and the guide.
 */
function StayInAgent() {
  return (
    <section className="q-fr-sia" data-testid="stay-in-agent" aria-labelledby="q-fr-sia-h">
      <h2 id="q-fr-sia-h" className="q-fr-sia-h">
        <SquareTerminalIcon className="q-fr-sia-ic size-[15px]" aria-hidden="true" />
        Or stay in your agent
      </h2>
      <p className="q-fr-sia-l">
        Say “Using QualityLayer, plan …” in Claude Code, Antigravity, Codex or another agent.
      </p>
      <p className="q-fr-sia-links">
        <a className="q-link q-fr-sia-go" href={routeHash({ view: "settings", tab: "workflow" })}>
          <SettingsIcon className="size-3" aria-hidden="true" />
          Where you answer and approve · Settings
        </a>
        <a
          className="q-link q-fr-sia-go"
          href={WORK_IN_AGENT_DOCS}
          target="_blank"
          rel="noopener noreferrer"
        >
          Work only in your agent
          <ExternalLinkIcon className="size-3" aria-hidden="true" />
        </a>
      </p>
    </section>
  )
}

/** Where the sign-in that first-run Home started stands. */
export type FirstSignIn = {
  /** Starts the agent's sign-in, as Setup's Sign in does; without it the button opens Setup. */
  start?: () => void
  /** Brings back a sign-in terminal the person closed while it still runs. */
  show?: () => void
  phase: "idle" | "starting" | "open" | "hidden" | "checking"
  /** What went wrong: the sign-in terminal could not start here, or the agents' check could not finish. */
  problem: "start" | "check" | null
  /** Checks the agents again, after a check that could not finish. */
  recheck?: () => void
}

const SIGN_IN_WORDS: Record<FirstSignIn["phase"], string | null> = {
  idle: null,
  starting: "Opening sign-in…",
  open: "Signing in…",
  hidden: "Continue signing in",
  checking: "Checking sign-in…",
}

function SignInButton({
  agent,
  signIn,
  onSetup,
}: {
  agent: Extract<FirstAgent, { kind: "sign-in" }>["agent"]
  signIn: FirstSignIn
  onSetup?: () => void
}) {
  const phase = signIn.phase
  const act = phase === "hidden" ? signIn.show : phase === "idle" ? (signIn.start ?? onSetup) : null
  return (
    <button
      type="button"
      className="q-btn primary"
      data-testid="first-sign-in"
      disabled={!act}
      aria-busy={phase === "starting" || phase === "checking" || undefined}
      onClick={act ?? undefined}
    >
      <LogInIcon className="size-4" aria-hidden="true" />
      {SIGN_IN_WORDS[phase] ?? `Sign in to ${AGENT_NAMES[agent]}`}
    </button>
  )
}

const IDLE: FirstSignIn = { phase: "idle", problem: null }

/** The main action's place while the agents' check runs: same size, nothing to press yet. */
function CheckingButton() {
  return (
    <button
      type="button"
      className="q-btn primary"
      data-testid="first-checking"
      disabled
      aria-busy="true"
    >
      <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
      Checking your agents…
    </button>
  )
}

/** One plain sentence for what went wrong, and the move. */
function SignInNote({ signIn, onSetup }: { signIn: FirstSignIn; onSetup?: () => void }) {
  if (signIn.problem === "start")
    return (
      <p className="q-fr-note" role="alert">
        The sign-in terminal couldn’t open here.
        {onSetup !== undefined ? (
          <button type="button" className="q-link" onClick={onSetup}>
            Sign in from Setup
          </button>
        ) : (
          " Try again."
        )}
      </p>
    )
  if (signIn.problem === "check")
    return (
      <p className="q-fr-note" role="alert">
        Your agents couldn’t be checked.
        {signIn.recheck !== undefined ? (
          <button type="button" className="q-link" onClick={signIn.recheck}>
            Check again
          </button>
        ) : onSetup !== undefined ? (
          <button type="button" className="q-link" onClick={onSetup}>
            Check them in Setup
          </button>
        ) : null}
      </p>
    )
  return null
}

/** The lead the page shows: what was read, or, before that, what the installed list says. */
function leadOf(agent: FirstAgent, installed: SubagentModels[] | null | undefined): FirstAgent {
  if (agent.kind !== "unknown") return agent
  return installed != null && installed.length === 0 ? { kind: "set-up" } : agent
}

export function FirstRun({
  draft,
  name = "",
  onTour,
  onStart,
  onSetup,
  installed,
  agent = UNKNOWN_AGENT,
  signIn = IDLE,
  terminal,
  paused = null,
  children,
}: {
  /** The request kept by the shared launch card while it is closed. */
  draft?: string
  /** What Setup was told to call the person; the welcome uses its first word. */
  name?: string
  /** Starts the tour on an example task, at the stop given; without it the tour action is not drawn. */
  onTour?: (at: number) => void
  onStart?: (request: string, agent: DefaultsAgent, button: HTMLButtonElement) => void
  /** Opens Setup, where an agent is found, installed or signed in. */
  onSetup?: () => void
  /** The installed agents supply the shared card's initial agent; null while unknown. */
  installed?: SubagentModels[] | null
  /** What the agents' sign-in reading says leads the page. */
  agent?: FirstAgent
  /** The sign-in the page started for `agent`. */
  signIn?: FirstSignIn
  /** The sign-in terminal while it is open. */
  terminal?: ReactNode
  /** A tour the person left with Escape: the stop it can continue from. */
  paused?: PausedTour | null
  children?: ReactNode
}) {
  const tabs = agentTabs(installed)
  const [savedDraft] = useState(readFirstDraft)
  const [enter] = useState(() => !enteredBefore())
  const lead = leadOf(agent, installed)
  const asked = savedDraft?.agent ?? null
  const ready = lead.kind === "start" ? lead.agent : null
  const startAgent: DefaultsAgent =
    asked !== null && tabs.includes(asked) ? asked : (ready ?? tabs[0] ?? "other")
  // New task opens empty: its own placeholder shows the example. Only a request the person wrote is kept.
  const request = draft ?? savedDraft?.request ?? ""
  const [draftError, setDraftError] = useState(false)
  const first = name.trim().split(/\s+/)[0] ?? ""
  const startTour = () => {
    const kept = JSON.stringify({ request, agent: startAgent })
    try {
      if (kept.length > 256_000) throw new Error("Draft exceeds the local recovery limit")
      localStorage.setItem(FIRST_DRAFT_PREF, kept)
    } catch {
      setDraftError(true)
      return
    }
    setDraftError(false)
    onTour?.(paused?.at ?? 0)
  }
  const main =
    lead.kind === "checking" ? (
      <CheckingButton />
    ) : lead.kind === "sign-in" && (signIn.start || signIn.show || onSetup) ? (
      <SignInButton agent={lead.agent} signIn={signIn} onSetup={onSetup} />
    ) : lead.kind === "set-up" && onSetup !== undefined ? (
      <button type="button" className="q-btn primary" data-testid="first-set-up" onClick={onSetup}>
        <DownloadIcon className="size-4" aria-hidden="true" />
        Set up an agent
      </button>
    ) : onStart !== undefined ? (
      <button
        type="button"
        className="q-btn primary"
        data-testid="first-start"
        onClick={(event) => onStart(request, startAgent, event.currentTarget)}
      >
        Start your first task
      </button>
    ) : null
  return (
    <div className="@container q-motion-own min-h-0 flex-1 overflow-auto" data-testid="first-run">
      <main className="q-fr" aria-labelledby="q-fr-h">
        <div className="q-fr-in" data-enter={enter ? "" : undefined}>
          <Logo className="q-fr-mark" />
          <h1 id="q-fr-h">{first ? `Welcome, ${first}` : "Welcome to QualityLayer"}</h1>
          <p className="q-fr-lead">Chat with your agent, or plan a change before it builds.</p>
          {children}
          <div className="q-fr-acts">
            {main}
            {onTour !== undefined ? (
              <button type="button" className="q-btn quiet" onClick={startTour}>
                {paused !== null
                  ? `Continue the tour · ${paused.at + 1} of ${paused.total}`
                  : "Show me around"}
              </button>
            ) : null}
          </div>
          {lead.kind === "checking" ? null : <SignInNote signIn={signIn} onSetup={onSetup} />}
          {draftError ? (
            <p className="q-fr-note" role="alert">
              Could not keep your request for the tour. Start a task to keep it, or try again.
            </p>
          ) : null}
          {terminal ? <div className="q-fr-term">{terminal}</div> : null}
          <FlowRow />
          <p className="q-fr-factory" data-testid="first-factory">
            <PackageIcon className="q-fr-factory-ic size-[14px]" aria-hidden="true" />
            <span>
              <b>Standard</b> runs your first task. Choose another factory when your project needs
              it.
            </span>
          </p>
          <StayInAgent />
        </div>
      </main>
    </div>
  )
}
