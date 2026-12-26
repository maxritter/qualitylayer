// Settings › Webhooks: the outbound webhooks and their deliveries, read again when the App changes them.

import { useCallback, useEffect, useRef, useState } from "react"
import type { AutomationsApi, AutomationsReply, DeliveryView } from "../api.ts"
import { subscribeEventCount } from "../hooks.ts"

type Reading =
  | { status: "loading" }
  | { status: "failed" }
  | { status: "ready"; reply: AutomationsReply; deliveries: DeliveryView[] }

function subscribeWebhooksRefresh(load: () => Promise<void>): () => void {
  let running = false
  const again = () => {
    if (running || document.visibilityState === "hidden") return
    running = true
    void load().finally(() => {
      running = false
    })
  }
  document.addEventListener("visibilitychange", again)
  window.addEventListener("focus", again)
  const unsubscribe = subscribeEventCount("automations", again)
  return () => {
    document.removeEventListener("visibilitychange", again)
    window.removeEventListener("focus", again)
    unsubscribe()
  }
}

/** The outbound webhooks and recent deliveries as the server has them, plus a reload callback. */
export function useWebhooks(api: AutomationsApi | undefined) {
  const [reading, setReading] = useState<Reading>({ status: "loading" })
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const load = useCallback(async () => {
    if (api === undefined) {
      setReading({ status: "failed" })
      return
    }
    try {
      const [reply, deliveries] = await Promise.all([api.list(), api.deliveries()])
      if (live.current) setReading({ status: "ready", reply, deliveries })
    } catch {
      if (live.current) setReading((was) => (was.status === "ready" ? was : { status: "failed" }))
    }
  }, [api])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => subscribeWebhooksRefresh(load), [load])
  return { reading, load }
}
