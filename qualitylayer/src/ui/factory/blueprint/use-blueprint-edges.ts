// Measures the drawn stages and draws the lines between them again when the page changes size.
import { type RefObject, useCallback, useEffect, useLayoutEffect, useState } from "react"
import type { FactorySpec } from "../../../factory-contracts.ts"
import { type Box, blueprintEdges, type EdgeSvg } from "./edge-routes.ts"

type Drawn = { edges: EdgeSvg[]; width: number; height: number }

export function useBlueprintEdges(
  graphRef: RefObject<HTMLDivElement | null>,
  spec: FactorySpec,
  selectedStageId: string | null,
): Drawn {
  const [drawn, setDrawn] = useState<Drawn>({ edges: [], width: 0, height: 0 })

  const measure = useCallback(() => {
    const graph = graphRef.current
    if (!graph) return
    const base = graph.getBoundingClientRect()
    if (base.width === 0 || base.height === 0) return

    const box = (id: string): Box | null => {
      const r = graph.querySelector(`[data-bp-node="${id}"]`)?.getBoundingClientRect()
      return r ? { x: r.left - base.left, y: r.top - base.top, w: r.width, h: r.height } : null
    }
    setDrawn({
      edges: blueprintEdges({ spec, selectedStageId, box, width: base.width }),
      width: Math.ceil(base.width),
      height: Math.ceil(base.height),
    })
  }, [graphRef, selectedStageId, spec])

  useLayoutEffect(() => measure(), [measure])

  useEffect(() => {
    window.addEventListener("resize", measure)
    const graph = graphRef.current
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null
    if (graph) observer?.observe(graph)
    return () => {
      window.removeEventListener("resize", measure)
      observer?.disconnect()
    }
  }, [graphRef, measure])

  return drawn
}
