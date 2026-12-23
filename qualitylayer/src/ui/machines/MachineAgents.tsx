import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { AGENT_NAMES, type NativeAgent } from "../../core/agents/ids.ts"
import {
  type AgentSetupState,
  setupAgentRows,
  setupReadyAgent,
  usableSetupAgent,
} from "../../core/agents/setup.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { Mark, Problem } from "../setup-parts.tsx"
import { machineFrame } from "./framed.ts"
import { AgentRow } from "./MachineAgentRow.tsx"
import { MachineSetupTerminal } from "./MachineSetupTerminal.tsx"
import {
  type MachineHealthApi,
  pickedHere,
  setupRunning,
  useMachineSetup,
} from "./useMachineSetup.ts"
import "./machine-setup.css"

/** What the Agents step tells Setup: the agent New task gets, and whether any agent is installed. */
export type AgentsReadiness = { agent: NativeAgent | null; installed: boolean }

/** The terminal steps aside once the agent it set up is ready: the row now says so. */
function useHideWhenReady(
  { selected, hide }: ReturnType<typeof useMachineSetup>,
  usable: (agent: NativeAgent) => boolean,
) {
  const done = selected && !setupRunning(selected) ? selected : null
  const context = done?.purpose.kind === "terminal" ? done.purpose.context : undefined
  const settled = context?.kind === "agent-setup" && usable(context.agent)
  useEffect(() => {
    if (settled) hide()
  }, [settled, hide])
}

/** "7 more agents", or "4 more agents · 3 signed in" when some of them are ready too. */
const foldedWords = (count: number, ready: number) =>
  `${count} more ${count === 1 ? "agent" : "agents"}${ready > 0 ? ` · ${ready} signed in` : ""}`

export function MachineAgents({
  state,
  api,
  onReady,
  onReadiness,
  terminalRoot,
  locked = false,
}: {
  state: AgentSetupState
  api: MachineHealthApi
  onReady: (agent: NativeAgent | null) => void
  /** Whether any agent is installed, so Setup can say "sign in later" or "install later". */
  onReadiness?: (readiness: AgentsReadiness) => void
  terminalRoot: HTMLElement | null
  /** No licence yet: the rows say where each agent stands; signing in or installing one needs it. */
  locked?: boolean
}) {
  const setup = useMachineSetup(api)
  const { selected, runs, hide } = setup
  const healthOf = (agent: NativeAgent) => setup.agents.find((row) => row.agent === agent)
  const capabilities = new Map(state.agents.map((capability) => [capability.agent, capability]))
  const running = (agent: NativeAgent) => {
    const run = setup.latest.get(agent)
    return Boolean(run && setupRunning(run))
  }
  // A sign-in the person cancelled is no pick, even though it ends without an error.
  const [cancelled, setCancelled] = useState<ReadonlySet<string>>(() => new Set())
  const picked = (agent: NativeAgent) => {
    const run = setup.latest.get(agent)
    return run !== undefined && pickedHere(run) && !cancelled.has(run.id)
  }
  const usable = (agent: NativeAgent) =>
    capabilities.get(agent)?.enabled === true &&
    !running(agent) &&
    usableSetupAgent(healthOf(agent), picked(agent))
  const agents = state.agents.map((capability) => capability.agent)
  const ready = setupReadyAgent(agents, usable)
  const { visible, folded } = setupAgentRows(agents, usable, running)
  // Any installed agent, folded or not, makes the move "sign in", never "install".
  const installed = agents.some((agent) => healthOf(agent)?.status === "available")
  useEffect(() => onReady(ready), [onReady, ready])
  useEffect(() => onReadiness?.({ agent: ready, installed }), [onReadiness, ready, installed])
  useHideWhenReady(setup, usable)
  const row = (agent: NativeAgent) => {
    const capability = capabilities.get(agent)
    return capability ? (
      <AgentRow
        key={agent}
        capability={capability}
        setup={setup}
        ready={usable(agent)}
        locked={locked}
      />
    ) : null
  }
  return (
    <>
      <div className="q-onb-st" data-testid="agents-step">
        <Mark state={ready ? "ok" : "you"} />
        <span className="t">Agents</span>
        <span className="r">
          {ready ? (
            <span data-testid="agents-ready">
              {AGENT_NAMES[ready]} ready<span className="q-onb-act"> · </span>
            </span>
          ) : null}
          <button
            type="button"
            className="q-link"
            disabled={setup.checking}
            onClick={() => void setup.check()}
          >
            {setup.checking ? "Checking…" : "Check again"}
          </button>
        </span>
        <div className="d q-machine-agent-list">
          {visible.map(row)}
          {folded.length ? (
            <Disclosure
              className="q-machine-more"
              head={foldedWords(folded.length, folded.filter(usable).length)}
            >
              {folded.map(row)}
            </Disclosure>
          ) : null}
        </div>
        {setup.problem ? (
          <div className="d">
            <Problem problem={setup.problem} />
          </div>
        ) : null}
        {!locked && !setup.runs?.support?.canStart && setup.runs?.support?.reason ? (
          <p className="d q-onb-small">{setup.runs.support.reason}</p>
        ) : null}
      </div>
      {selected && runs && terminalRoot
        ? createPortal(
            <MachineSetupTerminal
              run={selected}
              adapter={runs.adapter}
              machine={machineFrame() === null ? "This computer" : state.machine}
              onClose={hide}
              onStop={() => {
                setCancelled((held) => new Set(held).add(selected.id))
                return runs.control(selected.id, {
                  action: "stop",
                  generation: selected.generation,
                })
              }}
            />,
            terminalRoot,
          )
        : null}
    </>
  )
}
