import { useEffect, useRef } from "react"
import { folderDoc } from "../../core/docs/names.ts"
import type { createDemoApi } from "../demo/api.ts"
import { DEMO_TASK_ID } from "../demo/task/index.ts"
import type { TourPlace } from "./stops.ts"
import type { TourMode } from "./tour-navigation.tsx"

const LIVE_PLACES = new Set<TourPlace>(["chat", "conversation", "terminal", "files", "report"])
const FEEDBACK_PLACES = new Set<TourPlace>(["conversation", "terminal", "files", "report"])

export function useTourDemoEffects(
  demo: ReturnType<typeof createDemoApi>,
  place: TourPlace,
  mode: TourMode,
) {
  useEffect(() => {
    if (!LIVE_PLACES.has(place) || mode !== "tour") return
    let active = true
    void demo.runs
      .list()
      .then((rows) => {
        if (!active || rows.some((run) => run.task === DEMO_TASK_ID)) return
        return demo.runs.start({
          agent: "claude-code",
          purpose: { kind: "task", task: DEMO_TASK_ID },
          idempotencyKey: "tour-illustrative-agent",
          settings: { model: "claude-opus-5-6", effort: "high", perm: "own" },
        })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [demo, place, mode])

  // The Feedback stop shows a thread the person could have left: one open item for the agent, posted
  // once into the example's own memory, as the composer would, before the tab is opened.
  const feedbackSeeded = useRef<unknown>(null)
  useEffect(() => {
    if (!FEEDBACK_PLACES.has(place) || mode !== "tour" || feedbackSeeded.current === demo) return
    feedbackSeeded.current = demo
    void demo.api
      .docsRoute(DEMO_TASK_ID, "docs", "thread", {
        method: "POST",
        body: JSON.stringify({
          doc: folderDoc("plan"),
          quote: "The key is saved with the order, before the bank hears of it",
          remark:
            "Show support the key beside each step of a payment. The support ticket that asked for it is attached.",
          for: "agent",
        }),
      })
      .catch(() => {})
  }, [demo, place, mode])
}

export function TourRecoveryCard({
  mode,
  onRetry,
  onReturn,
}: {
  mode: "blocked" | "failed"
  onRetry: () => void
  onReturn: () => void
}) {
  return (
    <div className="q-onb">
      <div className="q-onb-card narrow">
        <h1>
          {mode === "blocked"
            ? "The example could not start safely"
            : "Your view and draft are kept"}
        </h1>
        <p role="alert">
          {mode === "blocked"
            ? "Your browser could not protect your preferences. Retry, or return without starting the example."
            : "Could not restore your view yet. Your saved preferences are kept for retry; returning waits until they can be restored."}
        </p>
        <div className="foot">
          {mode === "blocked" ? (
            <button type="button" className="q-btn" onClick={onRetry}>
              Retry example
            </button>
          ) : null}
          <button type="button" className="q-btn primary" onClick={onReturn}>
            {mode === "failed" ? "Retry return" : "Return to my view"}
          </button>
        </div>
      </div>
    </div>
  )
}
