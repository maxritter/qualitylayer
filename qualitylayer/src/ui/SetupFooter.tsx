// The foot of Setup: what waits, what Setup downloads, and the one main action.

import { DownloadIcon, LoaderCircleIcon, RotateCwIcon } from "lucide-react"
import type { ReactNode } from "react"
import { BUY_URL } from "../core/licensing-client/links.ts"
import type { SetupState } from "./api.ts"
import { Milestones } from "./SetupMilestones.tsx"
import type { SetupProgress, useSetupFlow } from "./setup-flow.ts"
import { Problem } from "./setup-parts.tsx"

type SetupFlow = ReturnType<typeof useSetupFlow>

function BusyButton({ label }: { label: string }) {
  return (
    <button type="button" className="q-btn primary end" disabled aria-busy="true">
      <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden="true" />
      {label}
    </button>
  )
}

/** What the foot says beside Open when something waits: one quiet line, never a block. */
function footNote(flow: SetupFlow): string | null {
  if (flow.guided && !flow.agentReady)
    return flow.agentInstalled
      ? "Sign in to an agent to start a task."
      : "Install an agent to start a task."
  if (flow.guided && !flow.projectPath.trim()) return "Choose a project to start a task."
  if (flow.guided) return null
  if (!flow.agentReady)
    return flow.agentInstalled
      ? "You can sign in to an agent later."
      : "You can install an agent later."
  return null
}

/** Said before Setup starts: what it downloads, and the disk space that takes where it was measured. */
function DownloadNote({ size }: { size: NonNullable<SetupState["download"]> }) {
  return (
    <span className="note q-onb-download" data-testid="setup-download">
      <DownloadIcon className="size-3.5" aria-hidden="true" />
      <span>
        Security checks: <span className="whitespace-nowrap">{size.mb} MB download</span>
        {size.diskMb === undefined ? null : (
          <>
            , <span className="whitespace-nowrap">{size.diskMb} MB on disk</span>
          </>
        )}
      </span>
    </span>
  )
}

/** The foot beside Open at rest: what waits, and what Setup downloads. */
function FootLines({ flow }: { flow: SetupFlow }) {
  const note = footNote(flow)
  const size = !flow.installed && flow.canInstall ? flow.state?.download : undefined
  if (note === null && size === undefined) return null
  return (
    <span className="q-onb-foot-lines">
      {note === null ? null : <span className="note">{note}</span>}
      {size === undefined ? null : <DownloadNote size={size} />}
    </span>
  )
}

/** The main action names how many chosen projects it adds. */
function openLabel(chosen: number): string {
  if (chosen === 0) return "Open QualityLayer"
  return `Open with ${chosen} ${chosen === 1 ? "project" : "projects"}`
}

/** Reading stays open without a licence: Open leads to the App, a plan is the way on. */
function planActions(flow: SetupFlow, buy: string | undefined): ReactNode {
  return (
    <span className="q-onb-actions">
      <button
        type="button"
        className="q-btn"
        disabled={!flow.canOpen}
        onClick={() => void flow.open()}
      >
        Open QualityLayer
      </button>
      <a className="q-btn primary" href={buy || BUY_URL} target="_blank" rel="noopener noreferrer">
        Choose a plan
      </a>
    </span>
  )
}

/** One filled button: the task once everything for it is there, until then Open. */
function openActions(flow: SetupFlow, canStartTask: boolean): ReactNode {
  const startable = canStartTask && flow.guidedStartable
  const open = (
    <button
      type="button"
      className={`q-btn ${startable ? "" : "primary "}end`}
      disabled={!flow.canOpen}
      onClick={() => void flow.open()}
    >
      {openLabel(flow.found.available && !flow.guided ? flow.found.chosen.size : 0)}
    </button>
  )
  if (!flow.guided || !canStartTask) return open
  // Side by side on a guided setup, so the main action never changes its words while typing.
  return (
    <span className="q-onb-actions">
      {open}
      <button
        type="button"
        className={`q-btn${startable ? " primary" : ""}`}
        disabled={!startable}
        onClick={() => void flow.startTask()}
      >
        Start a task
      </button>
    </span>
  )
}

const retryButton = (label: string, onClick: () => void) => (
  <button type="button" className="q-btn primary end" onClick={onClick}>
    <RotateCwIcon className="size-3.5" aria-hidden="true" />
    {label}
  </button>
)

function progressAction(flow: SetupFlow, phase: SetupProgress["phase"]): ReactNode {
  if (phase === "failed") return retryButton("Try again", () => void flow.open())
  return <BusyButton label={phase === "opening" ? "Opening…" : "Setting up…"} />
}

/** The foot's action. A plain function, so a button that stays in its place keeps the focus. */
function footAction(flow: SetupFlow, licence: SetupState["licence"], canStartTask: boolean) {
  if (flow.progress !== null) return progressAction(flow, flow.progress.phase)
  if (flow.working === "open") return <BusyButton label="Opening…" />
  if (flow.blocked !== null) return retryButton("Check again", flow.recheck)
  if (licence.state === "trial_expired") return planActions(flow, licence.buy)
  return openActions(flow, canStartTask)
}

/** What stands beside the action: the milestones while Setup runs, at rest what waits. */
function footLead(flow: SetupFlow): ReactNode {
  if (flow.progress !== null) return <Milestones progress={flow.progress} />
  return flow.working === "open" || flow.blocked !== null ? null : <FootLines flow={flow} />
}

export function SetupFooter({ flow, canStartTask }: { flow: SetupFlow; canStartTask: boolean }) {
  const { progress } = flow
  const state = flow.state as SetupState
  const failed = progress?.phase === "failed"
  return (
    <div className="q-onb-tail">
      {flow.problem !== null ? <Problem problem={flow.problem} /> : null}
      {flow.problem === null && flow.blocked !== null && progress === null ? (
        <Problem problem={flow.blocked} />
      ) : null}
      <div className={`foot${progress === null ? "" : " q-onb-ft-prog"}${failed ? " failed" : ""}`}>
        {footLead(flow)}
        {footAction(flow, state.licence, canStartTask)}
      </div>
    </div>
  )
}
