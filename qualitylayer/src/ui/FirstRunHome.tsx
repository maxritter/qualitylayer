// First-run Home with the agents read: which agent is signed in, and Setup's own sign-in (the same
// terminal and check as Setup's Sign in) when none is. Until the first check (sign-ins included) and
// the sign-in capabilities are read, the main action waits, so it never offers Start a moment before
// Sign in. FirstRun draws the page.

import { type ComponentProps, useEffect, useMemo, useState } from "react"
import type { NativeAgent } from "../core/agents/ids.ts"
import type { AgentSetupCapability } from "../core/agents/setup.ts"
import type { Api } from "./api.ts"
import { FirstRun, type FirstSignIn } from "./FirstRun.tsx"
import { CHECKING_AGENT, type FirstAgent, firstAgent, UNKNOWN_AGENT } from "./first-run-agent.ts"
import { FreshHome } from "./home/FreshHome.tsx"
import { quickTaskState } from "./home/quick-task-state.ts"
import { MachineSetupTerminal } from "./machines/MachineSetupTerminal.tsx"
import {
  type MachineHealthApi,
  pickedHere,
  setupContextOf,
  setupRunning,
  useMachineSetup,
} from "./machines/useMachineSetup.ts"
import type { NewTaskCard } from "./new-task-card.ts"
import { availableLaunchAgents } from "./run/AgentLaunchFields.tsx"
import { agentTabs } from "./settings/Defaults.tsx"
import "./machines/machine-setup.css"

/** A host without agent health (a test, an old server) reads nothing and starts nothing. */
const NO_HEALTH: MachineHealthApi = {
  agentHealth: async () => [],
  checkAgents: async () => [],
}

function healthApiOf(api: Api): MachineHealthApi {
  const { agentHealth, checkAgents, agentSignIns } = api
  if (!agentHealth || !checkAgents) return NO_HEALTH
  return {
    agentHealth: () => agentHealth.call(api),
    checkAgents: (agent) => checkAgents.call(api, agent),
    agentSignIns: () => (agentSignIns ?? agentHealth).call(api),
  }
}

/** Which agents QualityLayer can sign in here (null when the host cannot say), and whether that is read. */
function useCapabilities(api: Api): { capabilities: AgentSetupCapability[] | null; read: boolean } {
  const [capabilities, setCapabilities] = useState<AgentSetupCapability[] | null>(null)
  const [read, setRead] = useState(typeof api.agentSetup !== "function")
  useEffect(() => {
    let live = true
    if (typeof api.agentSetup !== "function") {
      setRead(true)
      return
    }
    setRead(false)
    api
      .agentSetup()
      .then(
        (state) => {
          if (live) setCapabilities(state.agents)
        },
        () => {},
      )
      .finally(() => {
        if (live) setRead(true)
      })
    return () => {
      live = false
    }
  }, [api])
  return { capabilities, read }
}

/** The longest the main action waits for the agents' check; after it, the page leads with what it knows. */
export const CHECK_WAIT_MS = 15_000

/** Whether the wait for the agents' check ran out (a check that never answers never holds the page). */
function useWaitRanOut(waiting: boolean): boolean {
  const [out, setOut] = useState(false)
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setOut(true), CHECK_WAIT_MS)
    return () => clearTimeout(timer)
  }, [waiting])
  return out
}

type MachineSetup = ReturnType<typeof useMachineSetup>
type SetupRun = NonNullable<MachineSetup["selected"]>

/** Which agent leads the page; while the agents' check and the sign-in capabilities are read, it waits. */
function useFirstAgent(
  api: Api,
  setup: MachineSetup,
  installed: ComponentProps<typeof FirstRun>["installed"],
  cancelled: ReadonlySet<string>,
): FirstAgent {
  const { capabilities, read } = useCapabilities(api)
  // Only agents New task can start count, so Start never lands on an agent it shows as unavailable.
  const unread = installed == null || !setup.settled || !read
  const ranOut = useWaitRanOut(unread)
  if (unread && !ranOut) return CHECKING_AGENT
  if (installed == null) return UNKNOWN_AGENT
  const picked = (one: NativeAgent) => {
    const run = setup.latest.get(one)
    return run !== undefined && pickedHere(run) && !cancelled.has(run.id)
  }
  return firstAgent(
    setup.agents.length > 0 ? setup.agents : null,
    capabilities,
    agentTabs(installed),
    availableLaunchAgents(installed),
    picked,
  )
}

function signInPhase(
  setup: MachineSetup,
  running: SetupRun | undefined,
  asked: boolean,
): FirstSignIn["phase"] {
  if (setup.starting !== null) return "starting"
  if (running !== undefined) return setup.selected?.id === running.id ? "open" : "hidden"
  return asked && setup.checking ? "checking" : "idle"
}

/** Each for what happened: the sign-in terminal that could not open, or a check that could not finish. */
function signInProblem(setup: MachineSetup, tried: boolean): FirstSignIn["problem"] {
  if (tried && setup.starting === null && setup.startError !== null) return "start"
  return !setup.checking && setup.checkError !== null ? "check" : null
}

/** Where the leading agent's sign-in stands, and what the page's button does about it. */
function firstSignIn(
  setup: MachineSetup,
  signingIn: NativeAgent | null,
  asked: boolean,
  onAsked: () => void,
): FirstSignIn {
  const run = signingIn === null ? undefined : setup.latest.get(signingIn)
  const running = run !== undefined && setupRunning(run) ? run : undefined
  const canStart = setup.runs?.support?.canStart === true
  return {
    ...(canStart && signingIn !== null
      ? {
          start: () => {
            onAsked()
            void setup.start(signingIn, "sign-in")
          },
        }
      : {}),
    ...(running ? { show: () => setup.show(running.id) } : {}),
    phase: signInPhase(setup, running, asked),
    problem: signInProblem(setup, signingIn !== null && asked && running === undefined),
    recheck: () => void setup.check(),
  }
}

/** The terminal's sign-in is over and the agent it signed in to is ready. */
function signedIn(selected: SetupRun | undefined, agent: FirstAgent): boolean {
  if (selected === undefined || setupRunning(selected) || agent.kind !== "start") return false
  return setupContextOf(selected)?.agent === agent.agent
}

/** Nothing left to set up: the page is Home itself, with the card open. */
function showsCard(agent: FirstAgent, state: ReturnType<typeof quickTaskState>): boolean {
  if (agent.kind === "checking") return state === "on" || state === "reading"
  return state === "on" && (agent.kind === "start" || agent.kind === "unknown")
}

export function FirstRunHome({
  api,
  card,
  cardOpen = false,
  onFull = () => {},
  ...props
}: {
  api: Api
  /** The New task card for Home; without it (a host that cannot start agents) FirstRun stays. */
  card?: NewTaskCard | null
  /** The full card is open over the page. */
  cardOpen?: boolean
  onFull?: (button: HTMLElement) => void
} & Omit<ComponentProps<typeof FirstRun>, "agent" | "signIn" | "terminal">) {
  const healthApi = useMemo(() => healthApiOf(api), [api])
  const setup = useMachineSetup(healthApi)
  const [asked, setAsked] = useState(false)
  // A sign-in the person stopped is no pick, even though it ends without an error (as in Setup).
  const [cancelled, setCancelled] = useState<ReadonlySet<string>>(() => new Set())
  const agent = useFirstAgent(api, setup, props.installed, cancelled)
  const signingIn = agent.kind === "sign-in" ? agent.agent : null
  const signIn = firstSignIn(setup, signingIn, asked, () => setAsked(true))
  const { selected, runs, hide } = setup
  // As in Setup, the terminal steps aside once the agent it signed in to is ready: Start now leads.
  const settled = signedIn(selected, agent)
  useEffect(() => {
    if (settled) hide()
  }, [settled, hide])
  const terminal =
    selected && runs ? (
      <MachineSetupTerminal
        run={selected}
        adapter={runs.adapter}
        machine="This computer"
        onClose={setup.hide}
        onStop={() => {
          setCancelled((held) => new Set(held).add(selected.id))
          return runs.control(selected.id, { action: "stop", generation: selected.generation })
        }}
      />
    ) : null
  // A sign-in keeps FirstRun.
  const state = quickTaskState(card, runs?.runs)
  const signInShown = terminal !== null || asked
  if (!signInShown && card !== undefined && showsCard(agent, state))
    return (
      <FreshHome
        card={card}
        ready={state === "on"}
        open={!cardOpen}
        agent={agent.kind === "start" ? agent.agent : null}
        checking={agent.kind === "checking"}
        paused={props.paused}
        onFull={onFull}
        onTour={props.onTour}
      />
    )
  return <FirstRun {...props} agent={agent} signIn={signIn} terminal={terminal} />
}
