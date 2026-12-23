import { AGENT_NAMES, isNativeAgent } from "../../core/agents/ids.ts"
import type { Project } from "../api.ts"
import { AskAgent } from "../board/ask.tsx"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { type RunWindow, useOptionalRuns } from "../run-context.tsx"
import type { ProductPageState } from "./use-product-page.ts"

/** Whether a live run works on this product: on its file, or as a Product chat in its checkout. */
function worksOnProduct(
  run: RunWindow,
  { project, file, checkout }: { project: string; file?: string; checkout?: Project },
) {
  if (run.status !== "running" && run.status !== "starting") return false
  const { purpose } = run
  if (purpose.kind === "artifact")
    return purpose.scope === "project" && purpose.id === project && purpose.file === file
  const productChat =
    purpose.kind === "new-task" &&
    purpose.type === "chat" &&
    purpose.title?.startsWith("Product · ")
  return productChat && checkout?.paths.includes(run.sourceCheckout ?? run.cwd)
}

/** The header's agent: the one at work on this product, else asking one through the Board. */
export function ProductAgent({
  page,
  file,
  checkout,
  openSide,
}: {
  page: ProductPageState
  file?: string
  checkout?: Project
  openSide: () => void
}) {
  const { project, tab, record, source } = page
  const runs = useOptionalRuns()
  const run = runs?.runs.find((item) => worksOnProduct(item, { project, file, checkout }))
  const name = run && (isNativeAgent(run.agent) ? AGENT_NAMES[run.agent] : run.title)
  if (run && name)
    return (
      <button
        type="button"
        className="q-btn sm"
        aria-label={`Open ${name}`}
        onClick={() => {
          runs?.select(run.id)
          if (run.purpose.kind === "artifact" && !source) openSide()
        }}
      >
        <AgentMark agent={run.agent} />
        {name}
      </button>
    )
  if (!page.bridge) return null
  return <AskAgent project={project} view={record ? `${tab} · ${record}` : tab} />
}
