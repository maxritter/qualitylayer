// The tools of a document: what the page around it adds, and Copy.

import type { Evidence } from "../api.ts"
import type { ExportWriter } from "../export/ShareCard.tsx"
import { workflowFormatted } from "../export/workflow-export.ts"
import { CopyMenu } from "./CopyMenu.tsx"
import { agentsPathOf, copyPictureBody, type Rasterise, type StepFile } from "./copy-out.ts"
import { type PlainBlock, toBlocks } from "./doc-blocks.ts"
import type { Renderer } from "./MermaidBlock.tsx"

export function DocReaderTools({
  tools,
  copied,
  theme,
  renderMermaid,
  loadArtifact,
  rasterise,
  exportFile,
  loadEvidence,
  stepFile,
  forAgent,
  planExport,
  inBar,
}: {
  tools?: React.ReactNode
  copied: { body: string; blocks: PlainBlock[] }
  theme: string
  renderMermaid: Renderer
  loadArtifact: (name: string) => Promise<string>
  rasterise: Rasterise
  exportFile?: ExportWriter
  loadEvidence?: (name: string) => Promise<Evidence>
  stepFile?: StepFile
  forAgent?: string
  planExport?: boolean
  /** The ways to copy it stand in the task's ⋯ menu. */
  inBar: boolean
}) {
  const stepId = stepFile?.step
  const loadAgents = stepFile?.load
  const agentsProp =
    stepId !== undefined && loadAgents !== undefined
      ? {
          agents: {
            step: stepId,
            load: () => loadAgents(agentsPathOf(stepId)),
            ...(stepFile?.loadChecks !== undefined ? { loadChecks: stepFile.loadChecks } : {}),
          },
        }
      : {}
  return (
    <>
      {tools}
      <CopyMenu
        inBar={inBar}
        body={copied.body}
        blocks={copied.blocks}
        theme={theme}
        renderMermaid={renderMermaid}
        loadArtifact={loadArtifact}
        rasterise={rasterise}
        prepareFormatted={
          exportFile
            ? () =>
                workflowFormatted({
                  body: copied.body,
                  write: exportFile,
                  loadArtifact,
                  loadEvidence,
                }).then((result) => result.formatted)
            : undefined
        }
        prepareBlocks={async () => {
          const load = loadEvidence
          return load ? toBlocks(await copyPictureBody(copied.body, load)) : copied.blocks
        }}
        {...agentsProp}
        {...(forAgent !== undefined ? { forAgent } : {})}
        {...(planExport === true ? { planExport: true } : {})}
      />
    </>
  )
}
