import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import { parseRoute, type Route, routeHash } from "./hooks-route.ts"
import { PREF, store, stored, storedScroll, storeScroll } from "./prefs.ts"

export function hasDeepLink(hash: string): boolean {
  return !["", "#", "#/"].includes(hash)
}

const RESTORE_AT = [0, 100, 300, 700, 1500, 3000]
const TAKEOVER_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const

function scheduleScrollRestores(
  root: HTMLElement,
  want: number,
  isRestoring: () => boolean,
  give: () => void,
): ReturnType<typeof setTimeout>[] {
  return RESTORE_AT.map((ms, index) =>
    setTimeout(() => {
      if (!isRestoring()) return
      if (Math.abs(root.scrollTop - want) > 1) root.scrollTop = want
      if (index === RESTORE_AT.length - 1) give()
    }, ms),
  )
}

function attachScrollMemory(root: HTMLElement, route: string): () => void {
  const want = storedScroll(route)
  let restoring = want > 0
  const give = () => {
    restoring = false
  }
  const timers = restoring ? scheduleScrollRestores(root, want, () => restoring, give) : []
  let frame = 0
  const save = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!restoring) storeScroll(route, root.scrollTop)
    })
  }
  for (const name of TAKEOVER_EVENTS) root.addEventListener(name, give, { passive: true })
  root.addEventListener("scroll", save, { passive: true })
  return () => {
    for (const timer of timers) clearTimeout(timer)
    cancelAnimationFrame(frame)
    for (const name of TAKEOVER_EVENTS) root.removeEventListener(name, give)
    root.removeEventListener("scroll", save)
  }
}

/** `stage`: the step a task's own address shows. Each step is a page of its own and starts at its top. */
export function useScrollMemory(route: string, ready: boolean, stage = ""): void {
  const shown = useRef<{ route: string; stage: string } | null>(null)
  useEffect(() => {
    if (!ready) return
    const root = document.querySelector<HTMLElement>("[data-scroll-root]")
    if (root === null) return
    const nextStep = shown.current?.route === route && shown.current.stage !== stage
    shown.current = { route, stage }
    if (nextStep) root.scrollTop = 0
    return attachScrollMemory(root, stage === "" ? route : `${route} ${stage}`)
  }, [route, ready, stage])
}

const decidedByInstall = (route: Route): boolean => route.view === "setup"

export function useRoute(): [Route, (route: Route, replace?: boolean) => void, boolean] {
  const [start] = useState(() => {
    const hash = window.location.hash
    const last = stored(PREF.route, "")
    if (hasDeepLink(hash) || !hasDeepLink(last) || decidedByInstall(parseRoute(last)))
      return { route: parseRoute(hash), restored: false }
    window.history.replaceState(null, "", last)
    return { route: parseRoute(last), restored: true }
  })
  const [route, setRoute] = useState<Route>(start.route)
  const [restored, setRestored] = useState(start.restored)
  useEffect(() => {
    const onChange = () => {
      setRoute(parseRoute(window.location.hash))
      setRestored(false)
    }
    window.addEventListener("hashchange", onChange)
    return () => window.removeEventListener("hashchange", onChange)
  }, [])
  useEffect(() => {
    store(PREF.route, routeHash(route))
  }, [route])
  const go = useCallback((next: Route, replace = false) => {
    if (replace) window.location.replace(routeHash(next))
    else window.location.hash = routeHash(next)
  }, [])
  return [route, go, restored]
}

export const RestoredRouteContext = createContext(false)

export function useMissingRestoredFallback(
  error: Error | null | undefined,
  home: () => void,
): void {
  const restored = useContext(RestoredRouteContext)
  const missing =
    error !== null && error !== undefined && (error as { status?: number }).status === 404
  useEffect(() => {
    if (restored && missing) home()
  }, [restored, missing, home])
}
