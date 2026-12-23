// The sidebar that takes the task list's place while Settings are open, and where Back leads: the page
// the person was on before Settings, whatever it was (a task with its document, Home, an artifact).

import { type ReactNode, useEffect, useRef } from "react"
import { effectiveChannel } from "../../core/update/channel.ts"
import type { Config, Identity } from "../api.ts"
import { type Route, routeHash } from "../hooks.ts"
import type { Updates } from "../Updates.tsx"
import { rememberPermissionsReturn } from "./permissions-return.ts"
import { SettingsNav, versionLine } from "./SettingsNav.tsx"
import { sectionOf } from "./sections.ts"

/**
 * After Back: the control that opened Settings while the task list shows (a hidden list stays in the
 * page, but nothing in it can take focus), else the page's own heading, which takes focus for this.
 */
const returnTarget = (): HTMLElement | null =>
  document.querySelector<HTMLElement>(
    '[data-testid="shell"][data-nav="open"] [data-testid="sidebar"] button[aria-label="Settings"]',
  ) ?? document.querySelector<HTMLElement>("h1")

/**
 * Focus the return target once the page is back and has settled: a frame later, after the page's own
 * layout (a hidden task list closes the sidebar the route first rendered). A page still arriving (a
 * task loading) has no heading yet: it is watched for one, and nothing is read or polled. The
 * watching ends at the first focus, when the person has moved focus themselves, or with the cleanup.
 */
function focusReturn(): () => void {
  let watch: MutationObserver | undefined
  const focus = () => {
    const target = returnTarget()
    if (target === null) return false
    if (!target.matches("button, a, input, select, textarea, [tabindex]")) target.tabIndex = -1
    target.focus({ preventScroll: true })
    return true
  }
  const frame = requestAnimationFrame(() => {
    if (focus()) return
    watch = new MutationObserver(() => {
      if (focus() || document.activeElement !== document.body) watch?.disconnect()
    })
    watch.observe(document.body, { childList: true, subtree: true })
  })
  return () => {
    cancelAnimationFrame(frame)
    watch?.disconnect()
  }
}

/** The Settings sidebar when a Settings page is open, else null: the task list stays. */
export function useSettingsNav({
  route,
  go,
  config,
  identity,
  updates,
  compact,
  closeNav,
}: {
  route: Route
  go: (route: Route) => void
  config: Config | null
  identity: Identity | null
  updates: Updates
  /** The sidebar is a sheet over the page: choosing a section or Back closes it. */
  compact: boolean
  closeNav: () => void
}): ReactNode {
  const place = useRef<Route>({ view: "home" })
  const returning = useRef(false)
  useEffect(() => {
    if (route.view === "settings") return undefined
    place.current = route
    if (!returning.current) return undefined
    returning.current = false
    return focusReturn()
  }, [route])
  if (route.view !== "settings") return null

  const leave = (to: Route) => {
    go(to)
    if (compact) closeNav()
  }
  const channel = effectiveChannel(config?.updates.channel, updates.info?.current ?? "")
  const here = sectionOf(route.tab)
  return (
    <SettingsNav
      tab={here.id}
      onGo={(tab) => {
        // Permissions is not listed: its own Back returns to the section the search was typed in.
        if (sectionOf(tab).id === "permissions" && here.id !== "permissions")
          rememberPermissionsReturn({
            hash: routeHash({ view: "settings", tab: here.id }),
            label: here.label,
          })
        leave({ view: "settings", tab })
      }}
      onBack={() => {
        returning.current = true
        leave(place.current)
      }}
      status={versionLine(updates.info, channel, identity?.version)}
    />
  )
}
