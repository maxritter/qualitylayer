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
  placed: () => void,
  give: () => void,
): ReturnType<typeof setTimeout>[] {
  return RESTORE_AT.map((ms, index) =>
    setTimeout(() => {
      if (!isRestoring()) return
      if (Math.abs(root.scrollTop - want) > 1) root.scrollTop = want
      placed()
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
  let at = root.scrollTop
  const placed = () => {
    at = root.scrollTop
  }
  const timers = restoring ? scheduleScrollRestores(root, want, () => restoring, placed, give) : []
  let frame = 0
  const save = () => {
    // A drawn page is a frame: a wheel over it reaches this window only as the scrolling it causes. The
    // page getting shorter moves it too, but only to its end.
    const end = root.scrollHeight - root.clientHeight
    if (restoring && Math.abs(root.scrollTop - at) > 1 && root.scrollTop < end - 1) give()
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

/**
 * `stage`: the step a task's own address shows, a page of its own. `fromTop`: a page not scrolled before
 * starts at its top, also where it takes over the last page's scroller.
 */
export function useScrollMemory(route: string, ready: boolean, stage = "", fromTop = false): void {
  const last = useRef<{ root: HTMLElement; page: string } | null>(null)
  useEffect(() => {
    if (!ready) return
    const root = document.querySelector<HTMLElement>("[data-scroll-root]")
    if (root === null) return
    const page = stage === "" ? route : `${route} ${stage}`
    const takesOver = last.current?.root === root && last.current.page !== page
    last.current = { root, page }
    if (takesOver && fromTop && storedScroll(page) === 0) root.scrollTop = 0
    return attachScrollMemory(root, page)
  }, [route, ready, stage, fromTop])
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
