import { useEffect, useRef } from "react"
import type { AgentHealth } from "../core/agents/health-types.ts"
import type { SetupState } from "./api.ts"
import { AgentHealthStatuses } from "./kit/AgentHealthStatus.tsx"
import type { SetupPageApi } from "./Setup.tsx"
import { useAgentHealth } from "./settings/AgentHealth.tsx"
import { useIntegration } from "./settings/useIntegration.ts"
import { copyText, Mark } from "./setup-parts.tsx"

type Agent = SetupState["agents"][number]
type AgentsApi = Pick<
  SetupPageApi,
  "agentHealth" | "checkAgents" | "agentSignIns" | "agentIntegration" | "repairAgent"
>

function AgentRows({
  health,
  checking,
  api,
}: {
  health: AgentHealth[]
  checking: boolean
  api?: AgentsApi
}) {
  const integration = useIntegration(api)
  const { reload } = integration
  const was = useRef(checking)
  useEffect(() => {
    if (was.current && !checking) void reload()
    was.current = checking
  }, [checking, reload])
  return (
    <>
      <AgentHealthStatuses
        agents={health}
        checking={checking}
        integration={integration.rows}
        reading={integration.reading}
        repairing={integration.repairing}
        onRepair={api?.repairAgent ? (agent) => void integration.repair(agent) : undefined}
        onCopy={copyText}
      />
      {integration.said !== null ? <p className="q-onb-small">{integration.said}</p> : null}
      {integration.problem !== null ? (
        <p role="alert" className="m-0 text-destructive">
          {integration.problem}
        </p>
      ) : null}
    </>
  )
}

export function Agents({
  agents,
  healthApi,
  onChecked,
}: {
  agents: Agent[]
  healthApi?: AgentsApi
  onChecked?: () => void
}) {
  const {
    agents: health,
    checking,
    error,
    check,
  } = useAgentHealth(healthApi, { checkOnMount: true })
  const initialized = agents.some((agent) => agent.path !== null && agent.ready)
  return (
    <div className="q-onb-st" data-testid="agents-step">
      <Mark state={initialized ? "ok" : "you"} />
      <span className="t">Agents</span>
      <span className="r">
        <button
          type="button"
          className="q-link"
          onClick={async () => {
            await check()
            onChecked?.()
          }}
          disabled={checking || (!healthApi?.checkAgents && !onChecked)}
          aria-label="Check agents again"
        >
          {checking ? "Checking…" : "Check again"}
        </button>
      </span>
      <div className="d grid gap-1" aria-busy={checking}>
        <AgentRows health={health} checking={checking} api={healthApi} />
        {!initialized ? (
          <p className="m-0 text-muted-foreground">
            {agents.some((agent) => agent.path !== null)
              ? "Start an installed agent once, then check again to connect QualityLayer."
              : "Install one of these agents and start it once, then check again to connect QualityLayer."}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="m-0 text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  )
}
