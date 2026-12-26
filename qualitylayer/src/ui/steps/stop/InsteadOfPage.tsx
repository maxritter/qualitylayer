// A stop without a drawn page: still opening, nothing written yet, or the plain document.

import type { ReactNode } from "react"
import { LoadingState } from "../../kit/LoadingState.tsx"
import { StepQuiet } from "../StepQuiet.tsx"
import type { StageView } from "../stage-view.ts"

/** A stop with neither a page nor a document. */
function NothingYet({ step, working }: { step: StageView["step"]; working: boolean }) {
  return (
    <StepQuiet
      step={step}
      kind={working ? "writing" : "draft"}
      heading={working ? "It opens here when it is ready" : "Nothing is written here yet"}
      line={
        working
          ? "The conversation shows what the agent does until then."
          : "The agent stopped before it wrote this down. Ask it to go on in the conversation."
      }
      back={null}
    />
  )
}

/** What stands where no page is: the plain document (`children`), once it is read and holds something. */
export function InsteadOfPage({
  reading,
  empty,
  children,
  ...stage
}: {
  reading: boolean
  empty: boolean
  children: ReactNode
} & Parameters<typeof NothingYet>[0]) {
  if (reading) return <LoadingState kind="task" what="Opening the page" />
  return empty ? <NothingYet {...stage} /> : children
}
