// First start and the selected machine's setup. Native installers and sign-in use its managed
// terminal; Open puts the command line and skills in place, shown as three milestones in the foot.

import {
  BotIcon,
  CheckIcon,
  CircleXIcon,
  DownloadIcon,
  InfoIcon,
  LoaderCircleIcon,
  RotateCwIcon,
  ServerIcon,
  ShieldCheckIcon,
  SquareTerminalIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { Input } from "@/components/ui/input"
import type { NativeAgent } from "../core/agents/ids.ts"
import { BUY_URL } from "../core/licensing-client/links.ts"
import { api as appApi, type Identity, type SetupApi, type SetupState, setupApi } from "./api.ts"
import { Logo } from "./Logo.tsx"
import { machineFrame } from "./machines/framed.ts"
import { type AgentsReadiness, MachineAgents } from "./machines/MachineAgents.tsx"
import { MachineProject } from "./machines/MachineProject.tsx"
import { CornerSwitch } from "./machines/MachineSwitch.tsx"
import type { MachineHealthApi } from "./machines/useMachineSetup.ts"
import type { ProjectTarget } from "./ProjectPicker.tsx"
import { ProjectsStep } from "./SetupProjects.tsx"
import { PromptsStep } from "./SetupPrompts.tsx"
import {
  MILESTONES,
  progressShare,
  type SetupProgress,
  type SetupPrompts,
  useSetupFlow,
} from "./setup-flow.ts"
import {
  Agents,
  CopyButton,
  DoneStrip,
  Licence,
  Problem,
  type ProblemView,
  UNREAD_LICENCE,
} from "./setup-parts.tsx"
import type { ProjectsApi, useFoundProjects } from "./use-found-projects.ts"

/** The setup routes; `putConfig` is `PUT /api/config`, the App's own when absent. */
export type SetupPageApi = SetupApi &
  ProjectsApi & {
    putConfig?: (patch: { profile?: { name: string }; perm?: SetupPrompts }) => Promise<unknown>
    identity?: () => Promise<Pick<Identity, "name">>
    agentHealth?: typeof appApi.agentHealth
    checkAgents?: typeof appApi.checkAgents
    agentSignIns?: typeof appApi.agentSignIns
    agentIntegration?: typeof appApi.agentIntegration
    repairAgent?: typeof appApi.repairAgent
    agentSetup?: typeof appApi.agentSetup
  }

export const defaultSetupPageApi: SetupPageApi = {
  ...setupApi,
  identity: appApi.identity,
  agentHealth: appApi.agentHealth,
  checkAgents: appApi.checkAgents,
  agentSignIns: appApi.agentSignIns,
  agentIntegration: appApi.agentIntegration,
  repairAgent: appApi.repairAgent,
  agentSetup: appApi.agentSetup,
  foundProjects: appApi.foundProjects,
  chooseProjectFolder: appApi.chooseProjectFolder,
  pickProjectFolder: appApi.pickProjectFolder,
  projectFolder: appApi.projectFolder,
}

/** The command that opens QualityLayer with the App's full authority in a browser (`qualitylayer app`). */
const OPEN_COMMAND = "qualitylayer app"

function SetupNameField({
  name,
  disabled,
  onChange,
}: {
  name: string
  disabled: boolean
  onChange: (next: string) => void
}) {
  return (
    <div className="q-onb-name">
      <label htmlFor="setup-name">
        What should we call you? <span id="setup-name-optional">Optional</span>
      </label>
      <Input
        id="setup-name"
        aria-label="What should we call you?"
        aria-describedby="setup-name-optional"
        autoComplete="name"
        placeholder="Your name"
        maxLength={80}
        value={name}
        disabled={disabled}
        // Locked while Setup runs, it dims with the card instead of turning into a grey well.
        className="border-[var(--ql-border)] disabled:bg-background disabled:opacity-100 dark:disabled:bg-background"
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

/** Only someone with a Pilot Shell install sees this. */
function PilotShellNote() {
  return (
    <p className="q-onb-pilot" data-testid="pilot-shell-note">
      <InfoIcon className="size-3.5" aria-hidden="true" />
      Import Pilot Shell’s project memory in Settings › Memory.
    </p>
  )
}

/** A page opened from a link that may not check agents or read folders: the command that can. */
function LimitedNote() {
  return (
    <div className="q-onb-limited" data-testid="setup-limited">
      <InfoIcon className="size-3.5" aria-hidden="true" />
      <span>To check agents and projects, run</span>
      <span className="q-onb-cmd">
        <code>{OPEN_COMMAND}</code>
        <CopyButton text={OPEN_COMMAND} />
      </span>
    </div>
  )
}

function SetupStepsBody({
  state,
  working,
  busy,
  licenceError,
  onActivate,
  licensed,
  machine,
  machineHealth,
  guided,
  limited,
  api,
  onChecked,
  onReady,
  onReadiness,
  terminalRoot,
  found,
  projectPath,
  onProjectPath,
  settleProject,
  prompts,
}: {
  state: SetupState
  working: "licence" | "open" | null
  busy: boolean
  licenceError: string | null
  onActivate: (key: string) => void
  licensed: boolean
  machine: Awaited<ReturnType<typeof appApi.agentSetup>> | null
  machineHealth: MachineHealthApi | null
  guided: boolean
  limited: boolean
  api: SetupPageApi
  onChecked: () => void
  onReady: (agent: NativeAgent | null) => void
  onReadiness: (readiness: AgentsReadiness) => void
  terminalRoot: HTMLDivElement | null
  found: ReturnType<typeof useFoundProjects>
  projectPath: string
  onProjectPath: (path: string) => void
  settleProject: ReturnType<typeof useSetupFlow>["settleProject"]
  /** Setup's permission question, when it is still to answer. */
  prompts: ReactNode
}) {
  const paid = licensed && state.licence.tier !== "trial"
  return (
    <div className="q-steps" inert={busy || undefined}>
      {paid ? (
        <DoneStrip licence={state.licence} />
      ) : (
        <Licence
          state={state.licence}
          disabled={working !== null}
          error={licenceError}
          onActivate={onActivate}
        />
      )}
      {machine && machineHealth ? (
        <MachineAgents
          state={machine}
          api={machineHealth}
          locked={!licensed}
          onReady={onReady}
          onReadiness={onReadiness}
          terminalRoot={terminalRoot}
        />
      ) : (
        <Agents agents={state.agents} healthApi={api} onChecked={onChecked} />
      )}
      {prompts}
      {guided && machine ? (
        <MachineProject
          found={found}
          value={projectPath}
          onChange={onProjectPath}
          machine={machineFrame() === null ? null : machine.machine}
          api={api}
          settle={settleProject}
        />
      ) : found.available && !limited ? (
        <ProjectsStep found={found} />
      ) : null}
    </div>
  )
}

const MILESTONE_ICONS = [ShieldCheckIcon, SquareTerminalIcon, BotIcon]

/** The milestones where the reason line was: done, at work, stopped, or still to come. */
function Milestones({ progress }: { progress: SetupProgress }) {
  const failed = progress.phase === "failed"
  const opening = progress.phase === "opening"
  return (
    <>
      <span className="q-onb-bar" aria-hidden="true">
        <i style={{ transform: `scaleX(${progressShare(progress)})` }} />
      </span>
      <ol className="q-onb-ms" aria-label="Setting up QualityLayer">
        {MILESTONES.map((milestone, at) => {
          const now =
            opening || at < progress.at
              ? "done"
              : at > progress.at
                ? "next"
                : failed
                  ? "fail"
                  : "work"
          const Icon = MILESTONE_ICONS[at] ?? BotIcon
          return (
            <li key={milestone.id} className={now} data-milestone={milestone.id}>
              {now === "done" ? (
                <CheckIcon className="size-3.5" aria-hidden="true" />
              ) : now === "work" ? (
                <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden="true" />
              ) : now === "fail" ? (
                <CircleXIcon className="size-3.5" aria-hidden="true" />
              ) : (
                <Icon className="size-3.5" aria-hidden="true" />
              )}
              {milestone.label}
              <span className="sr-only">
                {now === "done"
                  ? ", done"
                  : now === "work"
                    ? ", in progress"
                    : now === "fail"
                      ? ", could not finish"
                      : ", next"}
              </span>
            </li>
          )
        })}
      </ol>
      <span className="sr-only" role="status">
        {opening
          ? "QualityLayer is ready"
          : failed
            ? "Setup could not finish"
            : `${MILESTONES[progress.at]?.label ?? ""}, ${Math.round(progressShare(progress) * 100)} percent`}
      </span>
    </>
  )
}

function BusyButton({ label }: { label: string }) {
  return (
    <button type="button" className="q-btn primary end" disabled aria-busy="true">
      <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden="true" />
      {label}
    </button>
  )
}

/** What the foot says beside Open when something waits: one quiet line, never a block. */
function footNote(flow: ReturnType<typeof useSetupFlow>): string | null {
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
function FootLines({ flow }: { flow: ReturnType<typeof useSetupFlow> }) {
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
export function openLabel(chosen: number): string {
  if (chosen === 0) return "Open QualityLayer"
  return `Open with ${chosen} ${chosen === 1 ? "project" : "projects"}`
}

function SetupFooter({
  flow,
  canStartTask,
}: {
  flow: ReturnType<typeof useSetupFlow>
  canStartTask: boolean
}) {
  const progress = flow.progress
  const state = flow.state as SetupState
  const failed = progress?.phase === "failed"
  let lead: React.ReactNode = null
  let action: React.ReactNode
  if (progress !== null) {
    lead = <Milestones progress={progress} />
    action = failed ? (
      <button type="button" className="q-btn primary end" onClick={() => void flow.open()}>
        <RotateCwIcon className="size-3.5" aria-hidden="true" />
        Try again
      </button>
    ) : (
      <BusyButton label={progress.phase === "opening" ? "Opening…" : "Setting up…"} />
    )
  } else if (flow.working === "open") {
    action = <BusyButton label="Opening…" />
  } else if (flow.blocked !== null) {
    action = (
      <button type="button" className="q-btn primary end" onClick={flow.recheck}>
        <RotateCwIcon className="size-3.5" aria-hidden="true" />
        Check again
      </button>
    )
  } else if (state.licence.state === "trial_expired") {
    // Reading stays open without a licence: Open leads to the App, a plan is the way on.
    lead = <FootLines flow={flow} />
    action = (
      <span className="q-onb-actions">
        <button
          type="button"
          className="q-btn"
          disabled={!flow.canOpen}
          onClick={() => void flow.open()}
        >
          Open QualityLayer
        </button>
        <a
          className="q-btn primary"
          href={state.licence.buy || BUY_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Choose a plan
        </a>
      </span>
    )
  } else {
    lead = <FootLines flow={flow} />
    // One filled button: the task once everything for it is there, until then Open.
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
    // Side by side on a guided setup, so the main action never changes its words while typing.
    action =
      flow.guided && canStartTask ? (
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
      ) : (
        open
      )
  }
  return (
    <div className="q-onb-tail">
      {flow.problem !== null ? <Problem problem={flow.problem} /> : null}
      {flow.problem === null && flow.blocked !== null && progress === null ? (
        <Problem problem={flow.blocked} />
      ) : null}
      <div className={`foot${progress === null ? "" : " q-onb-ft-prog"}${failed ? " failed" : ""}`}>
        {lead}
        {action}
      </div>
    </div>
  )
}

/** Setup could not be read: a plain sentence, Try again, and the server's own words in Details. */
function Unread({ flow }: { flow: ReturnType<typeof useSetupFlow> }) {
  const problem: ProblemView = {
    title: "QualityLayer couldn’t read its setup",
    move: "Your licence key still works below.",
    detail: flow.read.error?.message ?? null,
  }
  return (
    <div className="grid gap-3.5" data-testid="setup-unread">
      <Problem problem={problem}>
        <button type="button" className="q-link" onClick={flow.recheck}>
          Try again
        </button>
      </Problem>
      <div className="q-steps">
        <Licence
          state={UNREAD_LICENCE}
          disabled={flow.working !== null}
          error={flow.licenceError}
          onActivate={(key) => void flow.activate(key)}
          retry={false}
        />
      </div>
    </div>
  )
}

export function Setup({
  api = defaultSetupPageApi,
  onDone = () => {
    window.location.hash = "#/"
  },
  onStartTask,
}: {
  api?: SetupPageApi
  onDone?: () => void
  onStartTask?: (target: ProjectTarget, agent: NativeAgent) => void
}) {
  const flow = useSetupFlow(api, onDone, onStartTask)
  // The page is for another computer only inside that computer's frame; here it is always Setup.
  const framed = machineFrame() !== null
  const busy = flow.progress !== null && flow.progress.phase !== "failed"
  return (
    <div
      className="q-onb q-onb-setup"
      data-testid="setup"
      data-ready={flow.state !== null ? "true" : "false"}
    >
      {framed ? <CornerSwitch /> : null}
      <div className="q-machine-layout">
        <div className="q-onb-card" data-busy={busy || undefined}>
          <h1>
            {framed && flow.machine.data ? (
              <>
                <ServerIcon className="size-5" />
                {flow.machine.data.machine}
              </>
            ) : (
              <>
                <Logo className="size-6" />
                Set up QualityLayer
              </>
            )}
          </h1>
          {framed ? null : (
            <SetupNameField
              name={flow.name}
              disabled={flow.working !== null || busy}
              onChange={(next) => {
                flow.nameDirty.current = true
                flow.setName(next)
              }}
            />
          )}
          {flow.state?.pilotShell && !framed ? <PilotShellNote /> : null}
          {flow.limited ? <LimitedNote /> : null}
          {flow.read.error !== null && flow.state === null ? <Unread flow={flow} /> : null}
          {flow.state !== null ? (
            <SetupStepsBody
              state={flow.state}
              working={flow.working}
              busy={busy}
              licenceError={flow.licenceError}
              onActivate={(key) => void flow.activate(key)}
              licensed={flow.licensed}
              machine={flow.machine.data}
              machineHealth={flow.machineHealth}
              guided={flow.guided}
              limited={flow.limited}
              api={flow.pageApi}
              onChecked={flow.read.reload}
              onReady={flow.setReadyAgent}
              onReadiness={flow.onReadiness}
              terminalRoot={flow.terminalRoot}
              found={flow.found}
              projectPath={flow.projectPath}
              onProjectPath={flow.setProjectPath}
              settleProject={flow.settleProject}
              prompts={
                flow.asksPrompts ? (
                  <PromptsStep value={flow.prompts} onChange={flow.setPrompts} />
                ) : null
              }
            />
          ) : null}
          {flow.state !== null ? (
            <SetupFooter flow={flow} canStartTask={onStartTask !== undefined} />
          ) : null}
        </div>
        <div className="q-machine-terminal-slot" ref={flow.setTerminalRoot} />
      </div>
    </div>
  )
}
