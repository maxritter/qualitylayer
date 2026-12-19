import { type MutableRefObject, useCallback, useEffect, useRef, useState } from "react"
import type { AgentHealth } from "../../core/agents/health-types.ts"
import type { NativeAgent } from "../../core/agents/ids.ts"
import type { Api } from "../api.ts"

type HealthApi = Pick<Api, "agentHealth" | "checkAgents"> & Partial<Pick<Api, "agentSignIns">>
type HealthScope = { api: HealthApi | undefined; live: boolean; request: number }
type HealthProbe = { api: HealthApi; agent?: NativeAgent; promise: Promise<AgentHealth[]> }

function acquireHealthProbe(
  pending: MutableRefObject<HealthProbe | null>,
  api: HealthApi,
  checker: NonNullable<HealthApi["checkAgents"]>,
  agent?: NativeAgent,
): HealthProbe {
  const existing = pending.current
  if (existing && existing.api === api && existing.agent === agent) return existing
  const created: HealthProbe = {
    api,
    agent,
    promise: Promise.resolve().then(() =>
      agent === undefined ? checker.call(api) : checker.call(api, agent),
    ),
  }
  pending.current = created
  return created
}

async function runHealthProbe(params: {
  api: HealthApi
  agent?: NativeAgent
  scope: MutableRefObject<HealthScope | null>
  pending: MutableRefObject<HealthProbe | null>
  setAgents: (rows: AgentHealth[]) => void
  setChecking: (value: boolean) => void
  setError: (message: string | undefined) => void
  /** The check ended, its sign-ins included (or it failed): what the rows say is now known. */
  setSettled: (value: boolean) => void
}): Promise<void> {
  const { api, agent, scope, pending, setAgents, setChecking, setError, setSettled } = params
  const owner = scope.current
  const checker = api.checkAgents
  if (!checker || !owner?.live || owner.api !== api) return
  const probe = acquireHealthProbe(pending, api, checker, agent)
  const request = ++owner.request
  const isCurrent = () => scope.current === owner && owner.live && owner.request === request
  setChecking(true)
  setError(undefined)
  try {
    const rows = await probe.promise
    if (isCurrent()) setAgents(rows)
    if (pending.current === probe) pending.current = null
    if (isCurrent()) setChecking(false)
    const settled = await api.agentSignIns?.()
    if (settled && isCurrent()) setAgents(settled)
  } catch (cause) {
    if (isCurrent())
      setError(cause instanceof Error ? cause.message : "Could not check agents. Try again.")
  } finally {
    if (pending.current === probe) pending.current = null
    if (isCurrent()) {
      setChecking(false)
      setSettled(true)
    }
  }
}

export function useAgentHealth(api?: HealthApi, { checkOnMount = false } = {}) {
  const [agents, setAgents] = useState<AgentHealth[]>([])
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string>()
  const [settled, setSettled] = useState(false)
  const scope = useRef<HealthScope | null>(null)
  const pending = useRef<HealthProbe | null>(null)

  const check = useCallback(
    async (agent?: NativeAgent) => {
      if (!api) return
      await runHealthProbe({
        api,
        agent,
        scope,
        pending,
        setAgents,
        setChecking,
        setError,
        setSettled,
      })
    },
    [api],
  )

  useEffect(() => {
    const owner: HealthScope = { api, live: true, request: 0 }
    scope.current = owner
    setAgents([])
    setError(undefined)
    setChecking(false)
    setSettled(false)
    void Promise.resolve()
      .then(() => api?.agentHealth?.())
      .then((rows) => {
        if (rows && scope.current === owner && owner.live && owner.request === 0) setAgents(rows)
      })
      .catch(() => {})
    if (checkOnMount) void check()
    return () => {
      owner.live = false
      if (scope.current === owner) scope.current = null
    }
  }, [api, checkOnMount, check])

  return { agents, checking, error, settled, check }
}
