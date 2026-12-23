// Implement's parts, which Standard's page and a factory's own page both draw: the slices, what the
// agents decided while they built, and the limits they could not remove.

import { BanIcon, ListIcon, ListTreeIcon, SplitIcon, WorkflowIcon } from "lucide-react"
import { useState } from "react"
import { Segmented } from "../../Segmented.tsx"
import type { StepLive } from "../../step-page/live.ts"
import type { OutlinePart } from "../../step-page/page/OutlinePage.tsx"
import { sectionId } from "../../step-page/sections.ts"
import type { ImplementView } from "../../step-page/state.ts"
import { Board } from "./Board.tsx"
import { type DecisionRow, DecisionRows, type LimitRow, LimitRows } from "./Changes.tsx"
import { IconFold, IconPart } from "./heads.tsx"
import { StackGraph } from "./StackGraph.tsx"

export function SlicesSection({
  title,
  slices,
  columns,
  taskId,
}: {
  title: string
  slices: ImplementView["slices"]
  columns?: ImplementView["columns"]
  taskId?: string
}) {
  const hasGraph = slices.length >= 2
  const [sliceView, setSliceView] = useState<"list" | "graph">("list")
  const [focusSlice, setFocusSlice] = useState<{ n: number; seq: number } | null>(null)
  const showGraph = hasGraph && sliceView === "graph"
  const doneSlices = slices.filter((slice) => slice.status === "done").length
  return (
    <IconPart
      id={`${sectionId(title)}-h`}
      title={title}
      icon={ListTreeIcon}
      count={slices.length > 0 ? `${doneSlices} of ${slices.length}` : undefined}
      action={
        hasGraph ? (
          <Segmented
            value={showGraph ? "graph" : "list"}
            options={[
              {
                id: "list" as const,
                label: "List",
                icon: <ListIcon className="size-3.5" aria-hidden="true" />,
              },
              {
                id: "graph" as const,
                label: "Graph",
                icon: <WorkflowIcon className="size-3.5" aria-hidden="true" />,
              },
            ]}
            onChange={setSliceView}
            label="Slices view"
            size="sm"
          />
        ) : undefined
      }
    >
      {showGraph ? (
        <StackGraph
          slices={slices}
          columns={columns}
          taskId={taskId}
          onSelect={(n) => setFocusSlice((old) => ({ n, seq: (old?.seq ?? 0) + 1 }))}
          onOpenBoard={(n) => {
            setFocusSlice((old) => ({ n, seq: (old?.seq ?? 0) + 1 }))
            setSliceView("list")
          }}
        />
      ) : (
        <Board key={taskId ?? "static"} slices={slices} taskId={taskId} focusSlice={focusSlice} />
      )}
    </IconPart>
  )
}

export function LimitsFold({ title, limits }: { title: string; limits: readonly LimitRow[] }) {
  return (
    <IconFold id={sectionId(title)} title={title} icon={BanIcon} count={limits.length}>
      <LimitRows rows={limits} />
    </IconFold>
  )
}

export function DecisionsFold({
  title,
  decisions,
  live,
}: {
  title: string
  decisions: readonly DecisionRow[]
  live: StepLive | undefined
}) {
  return (
    <IconFold id={sectionId(title)} title={title} icon={SplitIcon} count={decisions.length}>
      <DecisionRows rows={decisions} live={live} />
    </IconFold>
  )
}

/** The parts of a factory's page, under the title and in the place its outline gives them. */
export function buildParts({
  view,
  limits,
  decisions,
  live,
  taskId,
}: {
  view: Pick<ImplementView, "slices" | "columns"> | undefined
  limits: readonly LimitRow[]
  decisions: readonly DecisionRow[]
  live: StepLive | undefined
  taskId?: string | undefined
}) {
  return (id: string, title: string): OutlinePart | null => {
    if (id === "slices")
      return view === undefined || view.slices.length === 0
        ? null
        : {
            node: (
              <SlicesSection
                key={taskId}
                title={title}
                slices={view.slices}
                columns={view.columns}
                taskId={taskId}
              />
            ),
          }
    if (id === "known limits")
      return limits.length === 0
        ? null
        : { fold: true, node: <LimitsFold title={title} limits={limits} /> }
    return decisions.length === 0
      ? null
      : {
          fold: true,
          node: <DecisionsFold title={title} decisions={decisions} live={live} />,
        }
  }
}
