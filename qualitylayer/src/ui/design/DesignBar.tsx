// A structured design's header: the artifact viewer's own bar (ArtifactPageToolbar), with the same
// back arrow, identity, agent, Feedback, Export, menu and sidebar toggle in the same places.

import { cn } from "cn"
import { ArrowLeftIcon } from "lucide-react"
import { type ReactNode, useLayoutEffect, useRef, useState } from "react"
import { exportDesignInertHtml } from "../../core/design/export-html.ts"
import type { ArtifactFidelity, DesignModel, DesignScreen } from "../../core/design/schema.ts"
import type { ExportFormat, ExportInput } from "../../core/export/types.ts"
import { FeedbackButton } from "../artifact/ArtifactFeedback.tsx"
import { RailToggle, ToolbarHost } from "../artifact/ArtifactPageToolbar.tsx"
import { ExportCard, type ExportScope, type ExportWriter } from "../export/ExportCard.tsx"
import { exportName, exportRevision } from "../export/filename.ts"
import { TaskListToggle } from "../shell/TaskListToggle.tsx"

/** The width a design's screen is exported at. */
const EXPORT_WIDTH = 1248
/** Below this the bar keeps icons where it can, as the artifact viewer's does. */
const NARROW = 1100

/** What the artifact's place in the App gives its header; a design opened from Product has less. */
export type DesignFrame = {
  back?: { label: string; onClick: () => void }
  /** The Library's breadcrumb; the title alone when absent. */
  header?: ReactNode
  agent?: ReactNode
  /** The ⋯ menu and the Library's own actions. */
  actions?: ReactNode
  notice?: ReactNode
  /** The left sidebar is hidden: the bar brings it back. */
  menu?: { compact: boolean; onOpen: () => void } | null
  compact?: boolean
  rail?: { open: boolean; onToggle(): void }
  /** The shell's slot above the design and its sidebar. */
  toolbarHost?: HTMLElement | null
  exportFile?: ExportWriter
}

export type ShownScreen = {
  screen: DesignScreen
  variantId: string | null
  fidelity: ArtifactFidelity
  playHotspots: boolean
}

function useNarrow() {
  const bar = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const el = bar.current
    if (!el || typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(() => setNarrow(el.clientWidth > 0 && el.clientWidth < NARROW))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return { bar, narrow }
}

type DesignInView = {
  title: string
  model: DesignModel
  screens: readonly DesignScreen[]
  /** The screen in view, in its state and detail; absent when the design has none. */
  shown: ShownScreen | undefined
}

/** The shown screen in its state and detail, or every screen as a page of its own. */
async function exportPages(
  { title, model, screens, shown }: DesignInView,
  scope: ExportScope,
  format: ExportFormat,
): Promise<ExportInput> {
  const chosen: ShownScreen[] =
    shown && scope === "current"
      ? [shown]
      : screens.map((screen) => ({
          screen,
          variantId: null,
          fidelity: shown?.fidelity ?? "high",
          playHotspots: false,
        }))
  const pages = chosen.map(({ screen, ...state }) => ({
    title: screen.name,
    width: EXPORT_WIDTH,
    html: exportDesignInertHtml(title, model, { screenId: screen.id, ...state }),
  }))
  return {
    format,
    title,
    name: exportName(title),
    pages,
    revision: await exportRevision(JSON.stringify(pages)),
  }
}

export function DesignBar({
  relation,
  feedback,
  frame,
  ...view
}: DesignInView & {
  relation?: ReactNode
  feedback?: { on: boolean; onToggle: () => void }
  frame: DesignFrame
}) {
  const { title, screens, shown } = view
  const { bar, narrow } = useNarrow()
  const { back, menu, rail, compact, toolbarHost } = frame
  const backLabel = back?.label.startsWith("Back to ") ? back.label : `Back to ${back?.label}`
  return (
    <ToolbarHost target={toolbarHost}>
      <div
        ref={bar}
        className={cn(
          "dg-bar",
          "tools",
          toolbarHost !== undefined && "unified",
          compact && "compact",
          (compact || narrow) && "narrow",
        )}
        role="toolbar"
        aria-label="Artifact"
        data-testid={frame.header === undefined ? undefined : "artifact-header"}
      >
        {menu ? (
          <TaskListToggle look="artifact" compact={menu.compact} onOpen={menu.onOpen} />
        ) : null}
        {back ? (
          <button
            type="button"
            className="back"
            aria-label={backLabel}
            title={backLabel}
            onClick={back.onClick}
          >
            <ArrowLeftIcon aria-hidden="true" />
          </button>
        ) : null}
        <div className="dg-heading">
          {frame.header ?? (
            <h1 className="nm" title={title}>
              {title}
            </h1>
          )}
          {relation}
        </div>
        <span className="dg-vs" aria-hidden="true" />
        {frame.agent}
        <span className="dg-mark-tools">
          {feedback ? (
            <FeedbackButton
              armed={feedback.on}
              labelled={!compact && !narrow}
              onToggle={feedback.onToggle}
            />
          ) : null}
          <ExportCard
            title={title}
            kind="artifact"
            unit="screen"
            pages={shown ? screens.length : 1}
            write={frame.exportFile}
            prepare={(format, scope) => exportPages(view, scope, format)}
          />
        </span>
        {frame.actions}
        {rail ? (
          <RailToggle
            rail={{ open: rail.open, onToggle: rail.onToggle, what: "artifact sidebar" }}
          />
        ) : null}
      </div>
      {frame.notice}
    </ToolbarHost>
  )
}
