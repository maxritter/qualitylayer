// The recorded screens beside what was designed, at a size to compare them: Before, Split,
// Side-by-Side, After. Read only when the person opens them; the page itself shows them in its story.

import { MonitorIcon } from "lucide-react"
import type { ProofRow } from "../../../core/stop/types.ts"
import type { Api } from "../../api.ts"
import { LoadingState } from "../../kit/LoadingState.tsx"
import type { StepLive } from "../../step-page/live.ts"
import { ScreenTabs } from "../verify/ScreenTabs.tsx"
import { useWalkthrough } from "../verify/use-walkthrough.ts"
import { StopLine } from "./StopLines.tsx"

type Props = {
  taskId: string
  api: Api | undefined
  live: Pick<StepLive, "loadEvidence" | "openArtifact"> | undefined
  reload: (() => void) | undefined
}

function Screens({ taskId, api, live, reload }: Props) {
  const read = useWalkthrough(api, taskId, "screens")
  if (read.data === null)
    return (
      <LoadingState
        kind="artifact"
        what="Opening the screens"
        error={read.error}
        failedTitle="The screens didn't open"
        onRetry={read.reload}
      />
    )
  const screens = read.data.screens ?? []
  if (screens.length === 0)
    return (
      <p className="stop-dim">
        The pictures stand on the page above. None was recorded beside a design to compare with.
      </p>
    )
  return (
    <ScreenTabs
      screens={screens}
      loadEvidence={live?.loadEvidence}
      onOpen={live?.openArtifact}
      taskId={taskId}
      onReload={reload}
    />
  )
}

/** A picture `evidence shot` recorded, whether or not the proof of a point names it. */
const RECORDED = /(?:^|\/)screen-[0-9a-f]+\.png$/

export function ScreensLine({
  proof,
  evidence,
  ...props
}: Props & {
  proof: readonly ProofRow[]
  /** The task's evidence files. */
  evidence: readonly string[]
}) {
  const pictures =
    proof.some((row) => row.evidence.some((each) => each.kind === "picture")) ||
    evidence.some((file) => RECORDED.test(file))
  if (!pictures || props.api === undefined) return null
  return (
    <StopLine
      icon={MonitorIcon}
      words="Screens"
      title="Screens side by side: each as designed and as built"
      testId="stop-screens"
      wide
    >
      <Screens {...props} />
    </StopLine>
  )
}
