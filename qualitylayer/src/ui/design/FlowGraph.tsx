// The design's flows as storyboards: each flow is one row of its screens in order, drawn small, with
// an arrow to the next. A long flow wraps onto the next line, so every screen stays readable.

import {
  ArrowRightIcon,
  CircleAlertIcon,
  type LucideIcon,
  SplineIcon,
  SplitIcon,
  WorkflowIcon,
} from "lucide-react"
import { memo, useEffect, useRef, useState } from "react"
import type { DesignFlow, DesignModel, DesignScreen } from "../../core/design/schema.ts"
import { DesignRenderer } from "./DesignRenderer.tsx"

/** A kind of flow in words; the main one needs none. */
const KINDS: Record<DesignFlow["type"], { word?: string; Icon: LucideIcon }> = {
  master: { Icon: SplineIcon },
  alternative: { word: "Alternative", Icon: SplitIcon },
  error: { word: "Error", Icon: CircleAlertIcon },
  edge: { word: "Edge case", Icon: SplitIcon },
  validation: { word: "Validation", Icon: CircleAlertIcon },
}

/** The main flows first, then each kind together, by name. */
function orderedFlows(model: DesignModel): DesignFlow[] {
  const rank = Object.keys(KINDS)
  return Object.values(model.flows)
    .filter((flow) => flow.steps.length > 0)
    .sort((a, b) => rank.indexOf(a.type) - rank.indexOf(b.type) || a.name.localeCompare(b.name))
}

/** The screen as drawn, a quarter of its size; it is drawn once it comes into view. */
const ScreenThumb = memo(function ScreenThumb({
  model,
  screen,
}: {
  model: DesignModel
  screen: DesignScreen
}) {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (!box.current || typeof IntersectionObserver === "undefined") return
    const watch = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        watch.disconnect()
        setNear(true)
      },
      { rootMargin: "200px" },
    )
    watch.observe(box.current)
    return () => watch.disconnect()
  }, [])
  return (
    <div ref={box} className="ql-flow-thumb" aria-hidden="true" inert>
      {near ? <DesignRenderer model={model} screen={screen} playHotspots={false} /> : null}
    </div>
  )
})

export function FlowGraph({
  model,
  activeScreenId,
  onSelectScreen,
}: {
  model: DesignModel
  activeScreenId?: string
  onSelectScreen?: (screenId: string) => void
}) {
  const flows = orderedFlows(model)
  if (flows.length === 0)
    return (
      <div className="ql-des-empty">
        <WorkflowIcon aria-hidden="true" />
        <b>No flows yet</b>
        <p>A flow puts the screens in the order people meet them.</p>
      </div>
    )
  return (
    <div className="ql-flows" data-testid="design-flow-graph">
      {flows.map((flow) => {
        const { word, Icon } = KINDS[flow.type]
        const parent = flow.parentFlowId ? model.flows[flow.parentFlowId]?.name : undefined
        return (
          <section key={flow.id} aria-label={flow.name}>
            <h3>
              <Icon aria-hidden="true" />
              {flow.name}
              {word ? <span className="ql-des-chip">{word}</span> : null}
              {parent ? <small>from {parent}</small> : null}
            </h3>
            <ol>
              {flow.steps.map((step, index) => {
                const screen = model.screens[step.screenId]
                return (
                  <li key={step.id} data-current={step.screenId === activeScreenId || undefined}>
                    {screen ? <ScreenThumb model={model} screen={screen} /> : null}
                    <button
                      type="button"
                      className="ql-flow-open"
                      data-testid={`flow-node-${step.screenId}`}
                      aria-current={step.screenId === activeScreenId ? "true" : undefined}
                      onClick={() => onSelectScreen?.(step.screenId)}
                    >
                      <span className="ql-flow-n">{index + 1}</span>
                      <span title={screen?.name}>{screen?.name ?? step.screenId}</span>
                    </button>
                    {index < flow.steps.length - 1 ? (
                      <ArrowRightIcon className="ql-flow-next" aria-hidden="true" />
                    ) : null}
                  </li>
                )
              })}
            </ol>
          </section>
        )
      })}
    </div>
  )
}
