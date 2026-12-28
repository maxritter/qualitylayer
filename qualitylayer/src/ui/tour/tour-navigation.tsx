import { useEffect } from "react"
import { folderDoc } from "../../core/docs/names.ts"
import { DEMO_TASK_ID } from "../demo/task/index.ts"
import { TOUR_BOARD_PROJECT } from "./board.ts"
import { tourBuildChoiceOpen, watchTourDom } from "./dom.ts"
import { openNewTaskCard } from "./new-task-step.ts"
import { stopAt, type TourPlace, type TourStop } from "./stops.ts"

export type TourMode = "tour" | "blocked" | "returning" | "failed"

const LIVE_PLACES = new Set<TourPlace>(["chat", "conversation", "terminal", "files", "report"])
const FEEDBACK_PLACES = new Set<TourPlace>(["conversation", "terminal", "files", "report"])

export function momentForPlace(place: TourPlace) {
  if (place === "verify") return "verify-checking" as const
  if (place === "review" || place === "home") return "verify" as const
  if (LIVE_PLACES.has(place)) return "now" as const
  if (place === "plan" || place === "build") return "plan-approve" as const
  return "plan-q" as const
}

type Activate = (element: HTMLElement | null) => void

function closeUnwantedDialogs(place: TourPlace, activate: Activate): void {
  if (place !== "new-task")
    activate(document.querySelector<HTMLElement>("[data-testid=new-task] button[aria-label=Close]"))
  // A dialog closes when the tour moves on; the build's launch choice is the person's own and
  // stays until they choose.
  if (place !== "build" && place !== "new-task" && place !== "report")
    activate(
      document.querySelector<HTMLElement>(
        "[data-testid=new-task] button[aria-label=Close], [role=dialog][aria-labelledby]:not(.q-tour-tip) [data-slot=dialog-close]",
      ),
    )
  // The Report sheet has no close cross: its Cancel closes it when Back leaves the Report stop on the
  // same task page (forward, the route change closes it).
  if (place !== "report") {
    const sheet = document.querySelector("[data-testid=feedback-sheet]")
    activate(
      [...(sheet?.querySelectorAll<HTMLElement>("button") ?? [])].find(
        (button) => button.textContent?.trim() === "Cancel",
      ) ?? null,
    )
  }
}

function showArtifactsPlace(place: "artifacts" | "artifact-viewer", activate: Activate): boolean {
  if (place === "artifact-viewer" && document.querySelector("[data-testid=artifact-page]"))
    return true
  if (!document.querySelector("[data-testid=artifacts-page]")) {
    window.location.hash = "#/artifacts"
    return false
  }
  if (place === "artifacts") return true
  const entry = document.querySelector<HTMLElement>(
    '[data-testid=library-row] .lib-title[data-lib="web:app-model"]',
  )
  if (!entry) return false
  activate(entry)
  return true
}

function showBuildPlace(activate: Activate): boolean {
  if (tourBuildChoiceOpen()) return true
  const plan = `#/task/${DEMO_TASK_ID}/${folderDoc("plan")}`
  if (window.location.hash !== plan) {
    window.location.hash = plan
    return false
  }
  const shell = document.querySelector("[data-testid=shell]")
  const actions = [
    ...(shell?.querySelectorAll<HTMLButtonElement>("[data-testid=plan-review-actions] button") ??
      []),
  ]
  const choose =
    actions.find((button) => button.textContent?.trim() === "Choose where to build") ??
    actions.find((button) => button.textContent?.trim() === "Approve Plan")
  activate(choose ?? null)
  return false
}

function showTaskPlace(place: TourPlace, activate: Activate): boolean {
  const view = FEEDBACK_PLACES.has(place)
    ? "checkpoint"
    : place === "verify" || place === "review"
      ? "verify"
      : folderDoc("plan")
  const hash = `#/task/${DEMO_TASK_ID}/${view}`
  if (window.location.hash !== hash) window.location.hash = hash
  if (place === "report") {
    // The sidebar foot's own Report button opens the real sheet; nothing is sent from the example.
    if (document.querySelector("[data-testid=feedback-sheet]")) return true
    activate(document.querySelector<HTMLElement>("[data-testid=feedback-button]"))
    return false
  }
  return document.querySelector("[data-testid=task-view]") !== null
}

function showHomePlace(activate: Activate): boolean {
  window.location.hash = "#/"
  if (document.querySelector("[data-testid=home]")) return true
  activate(document.querySelector<HTMLButtonElement>(".ir-home-nav"))
  return false
}

const SIMPLE_PLACES: Partial<Record<TourPlace, (activate: Activate) => boolean>> = {
  home: showHomePlace,
  "new-task": (activate) => {
    window.location.hash = "#/"
    return openNewTaskCard(activate)
  },
  // The example's own project, whose board the tour seeds (entry.tsx `tourBoard`).
  board: () => {
    window.location.hash = `#/board/${TOUR_BOARD_PROJECT}`
    return document.querySelector(".bb-columns") !== null
  },
  factories: () => {
    window.location.hash = "#/factories"
    return document.querySelector("[data-testid=factories-place][aria-current=page]") !== null
  },
  settings: () => {
    window.location.hash = "#/settings/agents"
    return document.querySelector("[data-testid=agent-health]") !== null
  },
  usage: () => {
    window.location.hash = "#/settings/usage"
    return document.querySelector("[data-testid=plan-limits]") !== null
  },
  chat: () => {
    window.location.hash = `#/task/${DEMO_TASK_ID}`
    return document.querySelector("[data-testid=chat-page]") !== null
  },
}

function showTourPlace(place: TourPlace, activate: Activate): boolean {
  closeUnwantedDialogs(place, activate)
  const simple = SIMPLE_PLACES[place]
  if (simple !== undefined) return simple(activate)
  if (place === "artifacts" || place === "artifact-viewer")
    return showArtifactsPlace(place, activate)
  if (place === "build") return showBuildPlace(activate)
  return showTaskPlace(place, activate)
}

export function useTourNavigationEffect(mode: TourMode, place: TourPlace) {
  useEffect(() => {
    if (mode !== "tour") return
    const asked = new WeakSet<HTMLElement>()
    let actions = 0
    const activate: Activate = (element) => {
      if (!element || asked.has(element) || actions >= 40) return
      asked.add(element)
      actions++
      element.click()
    }
    return watchTourDom(() => (actions >= 40 ? true : showTourPlace(place, activate)))
  }, [mode, place])
}

export function useTourApprovalFollow(
  mode: TourMode,
  place: TourPlace,
  stops: TourStop[],
  setAt: (index: number) => void,
) {
  // Follow the person's actual approval and launch rather than drawing a second chooser.
  useEffect(() => {
    if (mode !== "tour" || (place !== "plan" && place !== "build")) return
    // Back from Start the build reaches Plan with the build's choice still open: only a choice opened
    // during this stop moves on, or Back would bounce straight forward again.
    let stale = tourBuildChoiceOpen()
    return watchTourDom(() => {
      const choosing = tourBuildChoiceOpen()
      if (!choosing) stale = false
      if (place === "plan" && choosing && !stale) {
        setAt(stopAt("build", stops))
        return true
      }
      if (place === "build" && !choosing && document.querySelector("[data-testid=agent-window]")) {
        setAt(stopAt("conversation", stops))
        return true
      }
      return false
    })
  }, [mode, place, stops, setAt])
}
