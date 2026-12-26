// First start and the selected machine's setup. Native installers and sign-in use its managed
// terminal; Open puts the command line and skills in place, shown as three milestones in the foot.

import { InfoIcon, ServerIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Input } from "@/components/ui/input"
import type { NativeAgent } from "../core/agents/ids.ts"
import { api as appApi, type Identity, type SetupApi, type SetupState, setupApi } from "./api.ts"
import { Logo } from "./Logo.tsx"
import { machineFrame } from "./machines/framed.ts"
import { type AgentsReadiness, MachineAgents } from "./machines/MachineAgents.tsx"
import { MachineProject } from "./machines/MachineProject.tsx"
import { CornerSwitch } from "./machines/MachineSwitch.tsx"
import type { MachineHealthApi } from "./machines/useMachineSetup.ts"
import type { ProjectTarget } from "./ProjectPicker.tsx"
import { SetupFooter } from "./SetupFooter.tsx"
import { ProjectsStep } from "./SetupProjects.tsx"
import { PromptsStep } from "./SetupPrompts.tsx"
import { Agents } from "./setup-agents.tsx"
import { type SetupPrompts, useSetupFlow } from "./setup-flow.ts"
import { DoneStrip, Licence, UNREAD_LICENCE } from "./setup-licence.tsx"
import { CopyButton, Problem, type ProblemView } from "./setup-parts.tsx"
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
