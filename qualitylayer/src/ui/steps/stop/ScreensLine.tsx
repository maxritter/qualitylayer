// The recorded screens beside what was designed, at a size to compare them: Before, Split,
// Side-by-Side, After. Without a design there is nothing to compare: the page itself shows the pictures.

import { MonitorIcon } from "lucide-react"
import type { ProofRow } from "../../../core/stop/types.ts"
import type { Api } from "../../api.ts"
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

/** A picture `evidence shot` recorded, whether or not the proof of a point names it. */
const RECORDED = /(?:^|\/)screen-[0-9a-f]+\.png$/

export function ScreensLine({
  proof,
  evidence,
  taskId,
  api,
  live,
  reload,
}: Props & {
  proof: readonly ProofRow[]
  /** The task's evidence files. */
  evidence: readonly string[]
}) {
  const pictures =
    proof.some((row) => row.evidence.some((each) => each.kind === "picture")) ||
    evidence.some((file) => RECORDED.test(file))
  const read = useWalkthrough(pictures ? api : undefined, taskId, "screens")
  const screens = read.data?.screens ?? []
  if (!screens.some(({ approved, artifact }) => approved ?? artifact)) return null
  return (
    <StopLine icon={MonitorIcon} words="Screens beside their designs" testId="stop-screens" wide>
      <ScreenTabs
        screens={screens}
        loadEvidence={live?.loadEvidence}
        onOpen={live?.openArtifact}
        taskId={taskId}
        onReload={reload}
      />
    </StopLine>
  )
}
