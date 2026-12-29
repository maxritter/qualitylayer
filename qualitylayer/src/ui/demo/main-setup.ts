// Bootstrap and event wiring helpers for the standalone demo entry point (main.tsx).

import type { Api } from "../api.ts"
import { FAVORITES_PREF, favoriteKey } from "../artifacts/favorites.ts"
import { parseRoute, routeHash } from "../hooks.ts"
import { asNativeShell } from "../native-shell.ts"
import type { DemoRunAdapter, RunDemoMoment } from "./agent-window.ts"
import { runMomentFrom } from "./agent-window.ts"
import { withDemoConfig } from "./config.ts"
import { withDemoDelays } from "./delay.ts"
import { withDemoFailures } from "./fail.ts"
import { demoTaskHash } from "./identity.ts"
import { macMiniWorldApi, withDemoMachines } from "./machines.ts"
import { afterSetup, firstRun, type screenFrom } from "./onboarding.ts"

type DemoScreen = NonNullable<ReturnType<typeof screenFrom>>

import { validRoute } from "./route.ts"
import { withLargeData } from "./scale.ts"
import { storyWorldApi } from "./story-world.ts"
import { type WebsiteScene, websiteGalleryApi } from "./website-gallery.ts"

/** An SSE adapter entirely inside the demonstration. It has no network path. */
export class DemoEventSource extends EventTarget {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSED = 2
  static instances = new Set<DemoEventSource>()
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSED = 2
  readonly withCredentials = false
  readyState = 1
  onopen: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  constructor(readonly url: string) {
    super()
    DemoEventSource.instances.add(this)
    // `?fail=server`: the server goes away once the page has drawn, as the stream says first.
    if (new URLSearchParams(window.location.search).get("fail")?.split(",").includes("server"))
      setTimeout(() => {
        this.readyState = 0
        this.onerror?.(new Event("error"))
      }, 800)
  }
  close() {
    this.readyState = 2
    DemoEventSource.instances.delete(this)
  }
  static changed(type?: string) {
    for (const source of DemoEventSource.instances) {
      const event = new MessageEvent("message", {
        data: type ? JSON.stringify({ type }) : "illustrative-state-changed",
      })
      source.onmessage?.(event)
      source.dispatchEvent(event)
    }
  }
}

export function installDemoEvents(): typeof DemoEventSource {
  const shared = window as { __qualitylayerDemoEvents?: typeof DemoEventSource }
  shared.__qualitylayerDemoEvents ??= DemoEventSource
  const Events = shared.__qualitylayerDemoEvents
  window.EventSource = Events as unknown as typeof EventSource
  window.WebSocket = Events as unknown as typeof WebSocket
  return Events
}

const GALLERY_RUN_MAP: Partial<Record<WebsiteScene, RunDemoMoment>> = {
  "plan-questions": "plan-asking",
  artifact: "artifact-working",
  plan: "plan-ready",
  implement: "plan-ready",
  "verify-checking": "plan-ready",
  verify: "plan-ready",
  "pull-request": "plan-ready",
}

export const resolveGalleryRun = (gallery: WebsiteScene | undefined): RunDemoMoment | undefined =>
  gallery === undefined ? undefined : GALLERY_RUN_MAP[gallery]

export function createDemoRunAdapter(runDemo: DemoRunAdapter) {
  return {
    ...runDemo,
    support: () =>
      new URLSearchParams(window.location.search).get("run-platform") === "win32"
        ? {
            supported: false,
            canStart: false,
            canConfigure: true,
            reason: "App agent sessions are unavailable on this computer.",
          }
        : {
            supported: true,
            canStart: runMomentFrom(window.location.search) !== "watching",
            canConfigure: runMomentFrom(window.location.search) !== "watching",
          },
  }
}

export function installDemoWindowListeners(onReset: () => void): void {
  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin || event.source !== window.parent) return
    if (event.data?.type === "qualitylayer-demo-open" && validRoute(event.data.route))
      window.location.hash = demoTaskHash(routeHash(event.data.route))
    if (event.data?.type === "qualitylayer-demo-reset") onReset()
  })
  window.addEventListener("hashchange", () => {
    const hash = demoTaskHash(window.location.hash)
    if (hash !== window.location.hash)
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}${hash}`,
      )
    window.parent.postMessage(
      { type: "qualitylayer-demo-route", route: parseRoute(window.location.hash) },
      window.location.origin,
    )
  })
}

const FAVORITES = [
  { project: "platform", name: "platform-backend" },
  { project: "platform", name: "billing-admin" },
  { project: "platform", name: "api-reference" },
  { project: "web", name: "design-system" },
]

export function seedStoryFavorites(): void {
  try {
    if (localStorage.getItem(FAVORITES_PREF) === null)
      localStorage.setItem(
        FAVORITES_PREF,
        JSON.stringify(FAVORITES.map(({ project, name }) => favoriteKey(project, name))),
      )
  } catch {
    // Without storage the Library opens with no favorites.
  }
}

type DemoWorld = {
  screen: DemoScreen | undefined
  story: boolean
  machineWorld: boolean
  gallery: WebsiteScene | undefined
  search: string
}

function selectWorldApi(
  roleApi: Api,
  { screen, story, machineWorld, gallery, search }: DemoWorld,
): Api {
  const opened = afterSetup(roleApi, screen, search)
  if (opened !== null) return opened
  if (screen === "first-run") return firstRun(roleApi, story)
  const galleryApi = websiteGalleryApi(roleApi, gallery)
  if (machineWorld) return macMiniWorldApi(galleryApi)
  return story ? storyWorldApi(galleryApi) : galleryApi
}

export function buildDemoApi(roleApi: Api, opts: DemoWorld): Api {
  const shown = selectWorldApi(roleApi, opts)
  const scaled = withLargeData(shown, opts.search)
  const delayed = withDemoDelays(asNativeShell(scaled), opts.search)
  const configured = withDemoConfig(withDemoFailures(delayed, opts.search), opts.search)
  return withDemoMachines(configured, opts.search)
}
