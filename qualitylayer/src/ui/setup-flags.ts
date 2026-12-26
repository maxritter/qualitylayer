// What Setup may offer now, from what it has read: the install, Open, and a first task.

import type { NativeAgent } from "../core/agents/ids.ts"
import type { api as appApi } from "./api.ts"
import type { MachineHealthApi } from "./machines/useMachineSetup.ts"
import type { ProjectTarget } from "./ProjectPicker.tsx"
import type { SetupPageApi } from "./Setup.tsx"

export function canStartGuidedTask(opts: {
  onStartTask?: (target: ProjectTarget, agent: NativeAgent) => void
  readyAgent: NativeAgent | null
  licensed: boolean
  projectPath: string
  working: "licence" | "open" | null
  api: SetupPageApi
}): boolean {
  if (!opts.readyAgent || !opts.projectPath.trim() || opts.working !== null) return false
  if (!opts.api.projectFolder || !opts.api.chooseProjectFolder) return false
  return Boolean(opts.onStartTask && opts.licensed)
}

type SetupReadings = {
  state: Awaited<ReturnType<SetupPageApi["state"]>> | null
  machine: Awaited<ReturnType<typeof appApi.agentSetup>> | null
  machineHealth: MachineHealthApi | null
  readyAgent: NativeAgent | null
  shownInstalled: boolean | null
  working: "licence" | "open" | null
}

/**
 * An agent installed (as the Agents step shows it, else as found), or agents that could not be looked
 * for: "sign in later", not "install later".
 */
function seesAnAgent({ state, machine, machineHealth, shownInstalled }: SetupReadings): boolean {
  if (state?.agentsUnread === true) return true
  if (machine && machineHealth && shownInstalled !== null) return shownInstalled
  return state?.agents.some((a) => a.path !== null) === true
}

export function deriveSetupFlags(opts: SetupReadings) {
  const { state, machine, machineHealth, readyAgent, working } = opts
  const licensed = state?.licence.state === "active"
  const anyReady = state?.agents.some((a) => a.path !== null && a.ready) === true
  const canInstall = state != null && (state.app.folder !== null || state.app.cliOnly === true)
  const installed = state?.app.installed === true
  const guided = machine !== null && (installed || state?.app.cliOnly === true)
  const agentReady = machine && machineHealth ? readyAgent !== null : anyReady
  const agentInstalled = seesAnAgent(opts)
  const blocked = !installed && state?.blocked ? state.blocked : null
  // The licence, agents and projects can be set up in the App too: only a blocked install holds it shut.
  const canOpen = state != null && blocked === null && working === null
  return { licensed, installed, canInstall, guided, agentReady, agentInstalled, blocked, canOpen }
}
