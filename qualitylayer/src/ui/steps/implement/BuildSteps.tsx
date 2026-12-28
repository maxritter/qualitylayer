// The steps of a build, as a list or as a graph; the pills above lead into the list.

import { ListIcon, ListTreeIcon, WorkflowIcon } from "lucide-react"
import { useState } from "react"
import { openReviewWorkspace } from "../../review-workspace/open.ts"
import { Segmented } from "../../Segmented.tsx"
import { Board, type Focus } from "./Board.tsx"
import { BuildPills } from "./BuildPills.tsx"
import { IconPart } from "./heads.tsx"
import { StackGraph } from "./StackGraph.tsx"
import { stepKey, useFolds } from "./use-folds.ts"
import type { BuildView } from "./view.ts"
import { countsOf } from "./view-read.ts"

type Look = "list" | "graph"

const LOOKS = [
  { id: "list" as const, label: "List", icon: <ListIcon className="size-3.5" aria-hidden /> },
  { id: "graph" as const, label: "Graph", icon: <WorkflowIcon className="size-3.5" aria-hidden /> },
]

export function BuildSteps({
  taskId,
  view,
  meta,
  now,
}: {
  taskId: string
  view: BuildView
  meta: string
  now: number
}) {
  const [look, setLook] = useState<Look>("list")
  const [focus, setFocus] = useState<Focus | null>(null)
  const folds = useFolds()
  const { steps } = view
  const pick = (next: Look) => {
    setLook(next)
    setFocus(null)
  }
  const show = (n: number, card?: string) => {
    folds.set(stepKey(n), true)
    setLook("list")
    setFocus((old) => ({ n, card, seq: (old?.seq ?? 0) + 1 }))
  }
  const code = (slice: number) => openReviewWorkspace(taskId, { slice })
  // One step has no order to draw.
  const switcher =
    steps.length > 1 ? (
      <Segmented value={look} options={LOOKS} onChange={pick} label="Steps view" size="sm" />
    ) : null
  return (
    <>
      <header>
        <p className="bd-meta">{meta}</p>
        <BuildPills view={view} onJump={show} />
      </header>
      <IconPart
        title="Steps"
        icon={ListTreeIcon}
        count={`${countsOf(view).steps} of ${steps.length} done`}
        action={switcher}
      >
        {look === "graph" && switcher ? (
          <StackGraph view={view} onCode={code} onShow={show} />
        ) : (
          <Board steps={steps} now={now} folds={folds} focus={focus} onCode={code} />
        )}
      </IconPart>
    </>
  )
}
