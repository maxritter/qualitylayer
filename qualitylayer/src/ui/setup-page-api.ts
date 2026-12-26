// The routes Setup's page uses, for a page that may not use all of them and for a machine's own steps.

import { useMemo, useState } from "react"
import type { NativeAgent } from "../core/agents/ids.ts"
import { ApiError } from "./http.ts"
import type { MachineHealthApi } from "./machines/useMachineSetup.ts"
import type { SetupPageApi } from "./Setup.tsx"

const forbidden = (cause: unknown) => cause instanceof ApiError && cause.status === 403

/** The agent check, falling back to the last reading where this page may not check. */
function checkOrLastReading(
  api: SetupPageApi,
  onLimited: () => void,
): Pick<SetupPageApi, "checkAgents"> {
  const { checkAgents, agentHealth } = api
  if (!checkAgents) return {}
  return {
    checkAgents: async (agent?: NativeAgent) => {
      try {
        return await checkAgents.call(api, agent)
      } catch (cause) {
        if (!forbidden(cause) || !agentHealth) throw cause
        onLimited()
        return agentHealth.call(api)
      }
    },
  }
}

/** The projects from the agents' history, noticing a page that may not read folders. */
function findOrNotice(
  api: SetupPageApi,
  onLimited: () => void,
): Pick<SetupPageApi, "foundProjects"> {
  const { foundProjects } = api
  if (!foundProjects) return {}
  return {
    foundProjects: async () => {
      try {
        return await foundProjects.call(api)
      } catch (cause) {
        if (forbidden(cause)) onLimited()
        throw cause
      }
    },
  }
}

/**
 * The page's routes, noticing a page that may not check agents or read folders (a `serve` link): its
 * agent check falls back to the last reading, and Setup names the move instead of the refusal.
 */
export function useLimitedApi(api: SetupPageApi) {
  const [limited, setLimited] = useState(false)
  const pageApi = useMemo<SetupPageApi>(() => {
    const onLimited = () => setLimited(true)
    return { ...api, ...checkOrLastReading(api, onLimited), ...findOrNotice(api, onLimited) }
  }, [api])
  return { pageApi, limited }
}

export function useMachineHealthApi(api: SetupPageApi): MachineHealthApi | null {
  return useMemo<MachineHealthApi | null>(() => {
    const { agentHealth, checkAgents, agentSignIns } = api
    if (!agentHealth || !checkAgents) return null
    return {
      agentHealth: () => agentHealth.call(api),
      checkAgents: (agent) => checkAgents.call(api, agent),
      agentSignIns: () => (agentSignIns ?? agentHealth).call(api),
    }
  }, [api])
}
