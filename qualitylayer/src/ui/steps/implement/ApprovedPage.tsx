// The top of the page the person approved, beside what is being built from it; it opens the Plan.

import { useContext, useEffect, useRef, useState } from "react"
import { skipsPlanGate } from "../../../core/flow.ts"
import type { TaskDetail } from "../../api.ts"
import { ArtifactPageFrame } from "../../artifact/ArtifactPageFrame.tsx"
import { ArtifactHost } from "../../artifact/artifact-host.tsx"
import { routeHash } from "../../hooks.ts"
import { stepView } from "../../model-core.ts"
import { inAppLook, usePageLook } from "../stop/page-look.ts"

/** Laid out narrow, so its words can be read at this size: its headline and what stands first under it. */
const PAGE = { width: 560, height: 420 }
const PADDING = 14

function planPage(task: TaskDetail): string | null {
  const stages = task.factoryRun?.pinnedSpec.blueprint.stages ?? {}
  const id = Object.values(stages).find(({ surface }) => surface === "plan")?.id ?? "plan"
  return task.stops?.[id]?.page?.file ?? null
}

/** The page's text, read once for this file; null until then and where it cannot be read. */
function usePage(file: string | null): string | null {
  const host = useContext(ArtifactHost)
  const load = useRef(host?.load)
  load.current = host?.load
  const [page, setPage] = useState<{ file: string; html: string } | null>(null)
  useEffect(() => {
    if (file === null) return
    let live = true
    load.current?.(file).then(
      (html) => live && setPage({ file, html }),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [file])
  return page !== null && page.file === file ? page.html : null
}

/** Without a page it would only be a second way to the Plan, which has its tab. */
export function ApprovedPage({ task }: { task: TaskDetail }) {
  const html = usePage(planPage(task))
  return html === null ? null : <Approved task={task} html={html} />
}

function Approved({ task, html }: { task: TaskDetail; html: string }) {
  const theme = useContext(ArtifactHost)?.theme
  const box = useRef<HTMLAnchorElement>(null)
  const worn = usePageLook(box)
  const [height, setHeight] = useState(PAGE.height)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const link = box.current
    if (link === null || typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(() => setWidth(link.clientWidth - 2 * PADDING))
    watch.observe(link)
    return () => watch.disconnect()
  }, [])
  // Approved by nobody where the person let the plan pass: then it is just the plan.
  const title = skipsPlanGate(task.gateMode ?? "two-gates") ? "The plan" : "What you approved"
  return (
    <section className="bp-part" aria-label={title}>
      <h3>{title}</h3>
      <a
        ref={box}
        className="bp-plan"
        data-testid="build-approved"
        href={routeHash({ view: "task", id: task.id, doc: stepView(task, "plan") })}
      >
        {worn !== null && width > 0 ? (
          <span
            className="bp-page"
            style={{ height: (width * Math.min(height, PAGE.height)) / PAGE.width }}
          >
            <ArtifactPageFrame
              still
              html={inAppLook(html, worn.first)}
              look={worn.look}
              title="The approved page, small"
              width={PAGE.width}
              height={PAGE.height}
              scale={width / PAGE.width}
              onLayout={({ contentHeight, height: whole }) =>
                setHeight((contentHeight ?? whole) + 40)
              }
              {...(theme ? { theme } : {})}
            />
          </span>
        ) : null}
        <span className="bp-open">Open the plan</span>
      </a>
    </section>
  )
}
