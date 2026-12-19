import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { NativeAgent } from "../../core/agents/ids.ts"
import type { AgentSetupOperation } from "../../core/agents/setup.ts"
import type { Api } from "../api.ts"
import { type RunWindow, useOptionalRuns } from "../run-context.tsx"
import { useAgentHealth } from "../settings/AgentHealth.tsx"

export type MachineHealthApi = Pick<Api, "agentHealth" | "checkAgents" | "agentSignIns">
export const setupContextOf = (run: RunWindow) =>
  run.purpose.kind === "terminal" && run.purpose.context?.kind === "agent-setup"
    ? run.purpose.context
    : null
export const setupRunning = (run: RunWindow): boolean => !["stopped", "failed"].includes(run.status)
/** The person picked this agent: they signed in to it here and the sign-in ended without an error. */
export const pickedHere = (run: RunWindow | undefined): boolean =>
  run !== undefined &&
  setupContextOf(run)?.operation === "sign-in" &&
  run.status === "stopped" &&
  !run.error

/** Latest operation per agent; old terminal records never keep rechecking accounts on navigation. */
export function latestSetupRuns(runs: readonly RunWindow[]): Map<NativeAgent, RunWindow> {
  const latest = new Map<NativeAgent, RunWindow>()
  for (const run of runs) {
    const context = setupContextOf(run)
    if (!context) continue
    const old = latest.get(context.agent)
    if (!old || old.startedAt < run.startedAt) latest.set(context.agent, run)
  }
  return latest
}

function getOrCreateAttemptKey(attempts: Map<string, string>, key: string) {
  let idempotencyKey = attempts.get(key)
  if (!idempotencyKey) {
    idempotencyKey = crypto.randomUUID()
    attempts.set(key, idempotencyKey)
  }
  return idempotencyKey
}

async function launchSetupTerminal({
  runs,
  agent,
  operation,
  attempts,
  observed,
  check,
  setVisible,
}: {
  runs: NonNullable<ReturnType<typeof useOptionalRuns>>
  agent: NativeAgent
  operation: AgentSetupOperation
  attempts: Map<string, string>
  observed: Map<NativeAgent, string>
  check: (agent: NativeAgent) => Promise<void>
  setVisible: (id: string | null) => void
}) {
  const key = `${agent}:${operation}`
  const idempotencyKey = getOrCreateAttemptKey(attempts, key)
  const run = await runs.start({
    agent: "other",
    purpose: {
      kind: "terminal",
      shell: true,
      context: { kind: "agent-setup", agent, operation },
    },
    works: "checkout",
    mode: "plain",
    settings: { perm: "own", answers: "terminal" },
    idempotencyKey,
  })
  if (setupRunning(run)) observed.set(agent, `${run.id}:${run.generation}`)
  else {
    observed.delete(agent)
    await check(agent)
  }
  attempts.delete(key)
  setVisible(run.id)
}

function reconcileObservedSetups(
  latest: Map<NativeAgent, RunWindow>,
  observed: Map<NativeAgent, string>,
  check: (agent: NativeAgent) => Promise<void>,
) {
  for (const [agent, run] of latest) {
    const key = `${run.id}:${run.generation}`
    if (setupRunning(run)) {
      observed.set(agent, key)
      continue
    }
    if (observed.get(agent) !== key) continue
    observed.delete(agent)
    void check(agent)
  }
}

export function useMachineSetup(api: MachineHealthApi) {
  const runs = useOptionalRuns()
  const health = useAgentHealth(api, { checkOnMount: true })
  const latest = useMemo(() => latestSetupRuns(runs?.runs ?? []), [runs?.runs])
  const [visible, setVisible] = useState<string | null>(null)
  const [starting, setStarting] = useState<NativeAgent | null>(null)
  const [error, setError] = useState<string | null>(null)
  const attempts = useRef(new Map<string, string>())
  const observed = useRef(new Map<NativeAgent, string>())
  const selected = runs?.runs.find((run) => run.id === visible)
  const { check } = health
  const hide = useCallback(() => setVisible(null), [])
  useEffect(() => {
    reconcileObservedSetups(latest, observed.current, check)
  }, [latest, check])
  const start = async (agent: NativeAgent, operation: AgentSetupOperation) => {
    if (!runs?.support?.canStart || starting !== null) return
    const existing = latest.get(agent)
    if (existing && setupRunning(existing)) return setVisible(existing.id)
    setStarting(agent)
    setError(null)
    try {
      await launchSetupTerminal({
        runs,
        agent,
        operation,
        attempts: attempts.current,
        observed: observed.current,
        check,
        setVisible,
      })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setStarting(null)
    }
  }
  // One plain sentence with the move; the raw text stays in its Details.
  const problem =
    error !== null
      ? { title: "The setup terminal couldn’t start", move: "Try again.", detail: error }
      : health.error
        ? { title: "Your agents couldn’t be checked", move: "Check again.", detail: health.error }
        : null
  return {
    ...health,
    runs,
    latest,
    selected,
    starting,
    // The raw text for callers that say it their own way: the terminal that could not start, and
    // the agents' check that could not finish, apart (First-run Home words each for what happened).
    error: error ?? health.error ?? null,
    startError: error,
    checkError: health.error ?? null,
    problem,
    start,
    show: setVisible,
    hide,
  }
}
