// Machines in the demo (`?machines`; App Model: machine-switch, machine-open, settings-machines). Sam has
// added one more computer, the Mac Mini, reached over ssh: the sidebar's head becomes the machine
// switcher, Settings › Machines lists it, and choosing it shows its own page. That page is the demo
// itself in the Mac Mini's world (`?machine=mac-mini`), framed the way this computer frames a
// machine's page, so the switcher's count is what the Mac Mini's Home reports: one task waits there.

import type { Api } from "../api.ts"
import type { Machine } from "../machines/machines-api.ts"
import type { WalkthroughApi } from "../timeline/walkthrough-api.ts"
import { DEMO_VERSION } from "./version.ts"

export const MAC_MINI = "mac-mini"

/** `?machines`: this computer has the Mac Mini added. */
export const machinesFrom = (search: string): boolean => new URLSearchParams(search).has("machines")

/** `?machine=mac-mini`: this page is the Mac Mini's own, shown inside this computer's. */
export const machineWorldFrom = (search: string): boolean =>
  new URLSearchParams(search).get("machine") === MAC_MINI

const MAC_MINI_ROW = (now: number): Machine => ({
  id: MAC_MINI,
  name: "Mac Mini",
  target: "sam@mac-mini.local",
  state: "connected",
  since: now - 3 * 60 * 60_000,
  system: "Darwin 25.1.0",
  version: DEMO_VERSION,
  // The port this computer serves the Mac Mini's page on; the demo hands its own page instead.
  port: 47_311,
})

/** The Mac Mini's page: this demo in the Mac Mini's world, with every task it keeps, in this page's theme. */
const macMiniPage = (machine: Machine): string => {
  const theme = new URLSearchParams(window.location.search).get("theme")
  return `${window.location.origin}${window.location.pathname}?story&machine=${encodeURIComponent(machine.id)}&tasks=all${theme === "dark" || theme === "light" ? `&theme=${theme}` : ""}`
}

/**
 * A real machine's page has its own origin and storage; here it shares this page's. So it does not
 * reopen the last page this computer's page kept: it starts on its own Home.
 */
export function forgetSharedRoute(): void {
  try {
    localStorage.removeItem("qualitylayer-route")
  } catch {
    // Without storage there is no kept page to reopen.
  }
}

export function withDemoMachines<T extends Api>(api: T, search: string): T {
  if (!machinesFrom(search)) return api
  return { ...api, machines: async () => [MAC_MINI_ROW(Date.now())], machinePage: macMiniPage }
}

/**
 * What the Mac Mini holds, all in acme/payments: the queue migration, whose Plan waits for Sam, the
 * retry audit its helpers are reading for, and a shipped preview cache. One waits, so the switcher on
 * this computer counts one.
 */
const MAC_MINI_TASKS = new Set(["queue", "retry-audit", "previews"])

export function macMiniWorldApi(api: WalkthroughApi): WalkthroughApi {
  return {
    ...api,
    tasks: async () => (await api.tasks()).filter((task) => MAC_MINI_TASKS.has(task.id)),
    // The Mac Mini keeps one project checked out: acme/payments.
    projects: async () => (await api.projects()).filter((project) => project.id === "pay"),
  }
}
