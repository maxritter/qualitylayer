// The agent of the task beside the panel, for the panel's own first tab: the panel is drawn by the App, away
// from the task's page (agent-window/Dock.tsx).

import { useEffect } from "react"
import { sharedValue } from "../hooks.ts"
import type { AgentNow } from "./use-agent-status.ts"

type PanelAgent = Pick<AgentNow, "agent" | "name" | "state">

const shown = sharedValue<PanelAgent | null>(null)
export const usePanelAgent = shown.use

/** Beside an open question: what its agent does meanwhile, as the panel's head says it. */
export const useMeanwhile = (name: string): string =>
  usePanelAgent()?.state === "working" ? `${name} works meanwhile` : `${name} waits`

export function useTellPanel({ agent, name, state }: PanelAgent): void {
  useEffect(() => {
    shown.set({ agent, name, state })
    return () => shown.set(null)
  }, [agent, name, state])
}
