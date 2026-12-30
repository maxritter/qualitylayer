import { useEffect, useRef } from "react"
import { sharedValue } from "../hooks.ts"

const consumers = new Set<{ claude: boolean }>()
const visibleQuotas = sharedValue({ visible: false, claude: false })
export const useVisibleQuotas = visibleQuotas.use

/** Scope only: the one App clock decides when to ask; mounted widgets never poll a provider. */
export function useQuotaConsumer(on: boolean, claude: boolean): void {
  useEffect(() => {
    if (!on) return
    const consumer = { claude }
    const publish = () =>
      visibleQuotas.set({
        visible: consumers.size > 0,
        claude: [...consumers].some((entry) => entry.claude),
      })
    consumers.add(consumer)
    publish()
    return () => {
      consumers.delete(consumer)
      publish()
    }
  }, [on, claude])
}

async function refreshVisibleUsage(claude: boolean): Promise<void> {
  const reply = await fetch(`/api/limits?refresh=auto${claude ? "" : "&claude=0"}`, {
    signal: AbortSignal.timeout(25_000),
  })
  if (!reply.ok) throw new Error("Usage refresh unavailable")
}

/** The existing visible App clock checks; the shared source owns the five-minute provider cadence. */
export function useVisibleUsageRefresh(now: number, enabled: boolean, claude: boolean): void {
  const checked = useRef(Number.NEGATIVE_INFINITY)
  useEffect(() => {
    if (!enabled || document.visibilityState === "hidden" || now - checked.current < 60_000) return
    checked.current = now
    void refreshVisibleUsage(claude).catch(() => {})
  }, [now, enabled, claude])
}
