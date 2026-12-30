import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { selectsQuota } from "../core/usage-display.ts"
import type { Config } from "./api.ts"
import {
  attachTerminalKeyGuard,
  computePanelBounds,
  DETAIL_VIEWS,
  isScrollMemoryReady,
  NAV_MIN,
  navShown,
  PANELS,
  type Panel,
  railShown,
  routeScopeOf,
  SLOT_MIN,
  taskPageOf,
} from "./app-layout-helpers.ts"
import { artifactFileOfView } from "./artifact/TaskArtifact.tsx"
import { type Route, routeHash, useScrollMemory, useViewportWidth } from "./hooks.ts"
import { PREF, usePref } from "./prefs.ts"
import { useStoredWidth } from "./Resizer.tsx"
import { useVisibleQuotas, useVisibleUsageRefresh } from "./usage/refresh.ts"

export {
  NEEDS,
  navResizeLabel,
  type Panel,
  TASK_RAIL,
} from "./app-layout-helpers.ts"

function onArrival(
  view: Route["view"],
  file: string | null,
  rail: Panel,
  returning: boolean,
): Panel {
  if (returning && rail === "open") return "open"
  return view === "artifact" || file !== null ? "closed" : "auto"
}

function useRoutePanelSync(
  route: Route,
  {
    routeScope,
    taskArtifactFile,
    rail,
  }: { routeScope: string; taskArtifactFile: string | null; rail: Panel },
  setNav: (v: Panel) => void,
  setRail: (v: Panel) => void,
) {
  const previousScope = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    if (previousScope.current === routeScope) return
    const previous = previousScope.current
    previousScope.current = routeScope
    const sheet = window.innerWidth < NAV_MIN
    if (route.view === "task" || route.view === "artifact") {
      if (sheet) setNav("closed")
      // An agent deliberately opened alongside this task's artifact stays open on return.
      setRail(
        onArrival(
          route.view,
          taskArtifactFile,
          rail,
          previous?.startsWith(`${routeScope}:artifact:`) === true,
        ),
      )
    } else {
      setRail("closed")
      if (sheet && [...DETAIL_VIEWS].some((view) => previous?.startsWith(`${view}:`)))
        setNav("auto")
    }
  }, [routeScope, route.view, setNav, setRail, taskArtifactFile, rail])
}

function useAppQuotaVisibility(opts: {
  route: Route
  navOpen: boolean
  config: Config | null
  usageClock: number
  isDefaultApi: boolean
}) {
  const { route, navOpen, config, usageClock, isDefaultApi } = opts
  const quotaSettings = route.view === "settings" && route.tab === "usage"
  const conversationQuota = useVisibleQuotas()
  const quotaSidebar =
    navOpen && route.view !== "settings" && config !== null && selectsQuota(config.usage)
  const sidebarClaude = quotaSidebar && config !== null && selectsQuota(config.usage, "claude-code")
  const usageVisible = quotaSettings || quotaSidebar || conversationQuota.visible
  const claudeVisible = quotaSettings || sidebarClaude || conversationQuota.claude
  useVisibleUsageRefresh(usageClock, isDefaultApi && usageVisible, claudeVisible)
}

export function useAppLayout(opts: {
  route: Route
  config: Config | null
  /** The step the open task shows by itself; null until the task is read. */
  openTaskStage: string | null
  firstRead: boolean
  usageClock: number
  isDefaultApi: boolean
  externalAgentTask?: boolean
}) {
  const {
    route,
    config,
    openTaskStage,
    firstRead,
    usageClock,
    isDefaultApi,
    externalAgentTask = false,
  } = opts
  const [nav, setNav] = usePref<Panel>(PREF.nav, "auto", PANELS)
  const [rail, setRail] = usePref<Panel>(PREF.rail, "auto", PANELS)
  const taskArtifactFile =
    route.view === "task" && route.doc !== null ? artifactFileOfView(route.doc) : null
  const artifactDetail = route.view === "artifact" || taskArtifactFile !== null
  const routeScope = routeScopeOf(route, taskArtifactFile)
  useRoutePanelSync(route, { routeScope, taskArtifactFile, rail }, setNav, setRail)
  const width = useViewportWidth()
  const compact = width < NAV_MIN
  const navToggle = useRef<HTMLButtonElement | null>(null)
  const navSize = useStoredWidth("qualitylayer-nav-width", 232, 200, Number.POSITIVE_INFINITY)
  const railSize = useStoredWidth("qualitylayer-rail-width", 320, 280, Number.POSITIVE_INFINITY)
  const [resizing, setResizing] = useState(false)
  const [fullScreenAsked, setFullScreenAsked] = useState(false)
  const askFullScreen = useCallback((on: boolean) => setFullScreenAsked(on), [])
  const artifactOpen = route.view === "artifact" || taskArtifactFile !== null
  const artifactOwnsPhoneHeader = route.view === "artifact" && width <= 480
  const fullScreen = fullScreenAsked && artifactOpen
  useEffect(() => {
    if (fullScreenAsked && !artifactOpen) askFullScreen(false)
  }, [fullScreenAsked, artifactOpen, askFullScreen])
  const navOpen = navShown(route, compact, fullScreen, nav, width)
  const taskRail = railShown(route, compact, fullScreen, navOpen)
  const listToggle = (!navOpen || compact) && !taskRail
  useAppQuotaVisibility({ route, navOpen, config, usageClock, isDefaultApi })
  useScrollMemory(
    routeHash(route),
    isScrollMemoryReady(route, openTaskStage !== null, config, firstRead),
    ...taskPageOf(route, openTaskStage),
  )
  const slotShared = !compact && width < SLOT_MIN
  const railAutoOpen = rail === "auto" && !compact && !externalAgentTask
  const railOpen = (rail === "open" || railAutoOpen) && !(slotShared && navOpen)
  const railToggle = (next: boolean) => {
    setRail(next ? "open" : "closed")
    if (next && slotShared) setNav("closed")
  }
  const { navMax, navWidth, railFit } = computePanelBounds({
    routeView: route.view,
    compact,
    width,
    navOpen,
    taskRail,
    railOpen,
    navSize,
    railSize,
  })
  const protectTerminalKeys = useCallback(attachTerminalKeyGuard, [])
  return {
    nav,
    setNav,
    taskArtifactFile,
    artifactDetail,
    routeScope,
    width,
    compact,
    navToggle,
    navSize,
    railSize,
    resizing,
    setResizing,
    fullScreen,
    askFullScreen,
    artifactOpen,
    artifactOwnsPhoneHeader,
    navOpen,
    taskRail,
    listToggle,
    railOpen,
    railToggle,
    navMax,
    navWidth,
    railFit,
    protectTerminalKeys,
  }
}
