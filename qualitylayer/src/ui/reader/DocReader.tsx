// The centre column: one document at reading width, split into top-level
// blocks. A text selection in it is a mark: `onMark` opens the quick field
// there, whose message goes to the task's session with the passage as context.

import { marked } from "marked"
import { memo, useRef, useState } from "react"
import { picturesIn, withPictures } from "../../core/ship/pr-picture-names.ts"
import type { Evidence } from "../api.ts"
import type { ExportWriter } from "../export/ShareCard.tsx"
import { BarTools } from "../shell/bar-slots.tsx"
import { useEvidenceSources } from "../steps/evidence-pictures.ts"
import { useSectionViewing } from "../viewing.tsx"
import { AGENTS_SLUG, AgentsPart } from "./AgentsPart.tsx"
import { agentsPathOf, type Rasterise, type StepFile } from "./copy-out.ts"
import { DocReaderTools } from "./DocReaderTools.tsx"
import { type Block, type PlainBlock, toBlocks } from "./doc-blocks.ts"
import { jumpsTo } from "./doc-folds.ts"
import { markdownRenderer, neutralise, sanitize, stripFrontmatter } from "./doc-markdown.ts"
import { FoldButtons } from "./FoldedParts.tsx"
import type { Fold } from "./folding.ts"
import { type Renderer, renderWithMermaid } from "./MermaidBlock.tsx"
import {
  type ArtifactDrawing,
  ReaderBlock,
  type ReaderMark,
  useReaderBackHighlight,
  useReaderJumpEffect,
  useReaderSelectionEffect,
} from "./ReaderBlock.tsx"
import { browserRasterise } from "./rasterise.ts"
import { useReaderDocument } from "./use-reader-document.ts"

export { type Block, type PlainBlock, type ReaderMark, sanitize, stripFrontmatter, toBlocks }

/**
 * One line of agent-written prose with its bold, italics and code, rendered and sanitised the way
 * the document reader renders them.
 */
export const InlineMarkdown = memo(function InlineMarkdown({ text }: { text: string }) {
  const tokens = marked.Lexer.lexInline(text)
  neutralise(tokens)
  // Sanitised inside an element: a parser may treat a tag at the very start of a string
  // specially (the test DOM's drops a leading <strong>), and the line is inline anyway.
  const html = sanitize(
    `<span>${marked.Parser.parseInline(tokens, { renderer: markdownRenderer() })}</span>`,
  )
  // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitised by the reader's own sanitiser
  return <span dangerouslySetInnerHTML={{ __html: html }} />
})

type Props = {
  exportFile?: ExportWriter
  markdown: string
  theme: string
  loadArtifact: (name: string) => Promise<string>
  loadEvidence?: (name: string) => Promise<Evidence>
  onMark?: (mark: ReaderMark) => void
  back?: { quote: string; before?: string; after?: string; key: number }
  renderMermaid?: Renderer
  rasterise?: Rasterise
  at?: string
  jumpKey?: number
  forAgent?: string
  planExport?: boolean
  hide?: readonly string[]
  unfolded?: boolean
  tools?: React.ReactNode
  artifacts?: ArtifactDrawing
  stepFile?: StepFile
  /** On a page of a task: the tools stand in its second row and in its ⋯ menu. */
  inBar?: boolean
  /** Without the tools row: the page around the document has its own Copy and Export. */
  bare?: boolean
}

function DocReaderContent({
  blocks,
  folds,
  foldOpen,
  onToggleFold,
  renderBlock,
}: {
  blocks: readonly Block[]
  folds: Fold[]
  foldOpen: (id: string) => boolean
  onToggleFold: (id: string) => void
  renderBlock: (block: Block) => React.ReactNode
}) {
  return (
    <>
      {blocks.filter((b) => b.fold === undefined).map(renderBlock)}
      {folds.length > 0 ? (
        <FoldButtons folds={folds} isOpen={foldOpen} toggle={onToggleFold} />
      ) : null}
      {folds
        .filter((fold) => foldOpen(fold.id))
        .flatMap((fold) => blocks.filter((b) => b.fold === fold.id).map(renderBlock))}
    </>
  )
}

/** The tools stand in the task's second row where the document is a page of one, else above it. */
function ToolRow({ inBar, children }: { inBar: boolean; children: React.ReactNode }) {
  return inBar ? (
    <BarTools>{children}</BarTools>
  ) : (
    <div className="doc-tools" data-testid="doc-tools">
      {children}
    </div>
  )
}

/** The agents' own file of the step, below its document. */
function StepAgents({
  stepFile,
  theme,
  renderMermaid,
  jump,
}: {
  stepFile: StepFile | undefined
  theme: string
  renderMermaid: Renderer
  jump: number | undefined
}) {
  const step = stepFile?.step
  const load = stepFile?.load
  if (step === undefined || load === undefined) return null
  return (
    <AgentsPart
      key={`${stepFile?.task ?? ""}:${step}`}
      step={step}
      load={() => load(agentsPathOf(step))}
      parse={toBlocks}
      theme={theme}
      renderMermaid={renderMermaid}
      jump={jump}
    />
  )
}

export function DocReader({
  markdown,
  theme,
  loadArtifact,
  onMark,
  back,
  renderMermaid = renderWithMermaid,
  rasterise = browserRasterise,
  at,
  jumpKey,
  forAgent,
  planExport,
  hide,
  unfolded = false,
  tools,
  artifacts,
  stepFile,
  loadEvidence,
  exportFile,
  inBar = false,
  bare = false,
}: Props) {
  const pictures = useEvidenceSources(picturesIn(markdown), loadEvidence)
  const { copied, blocks, folds, passageSections } = useReaderDocument({
    markdown,
    drawn: withPictures(markdown, (file) => pictures.get(file)),
    hide,
    unfolded,
    drawsArtifacts: artifacts !== undefined,
    stepFile,
  })
  const page = useRef<HTMLDivElement>(null)
  const [chosen, setChosen] = useState<Record<string, boolean>>({})

  useSectionViewing(page, markdown, at)
  useReaderJumpEffect({ page, at, blocks, jumpKey })
  useReaderSelectionEffect({ page, markdown, onMark })
  useReaderBackHighlight({ page, back, blocks })

  const foldOpen = (id: string) =>
    chosen[id] ?? blocks.some((b) => b.fold === id && at !== undefined && jumpsTo(b, at))

  const renderBlock = (block: Block) => (
    <ReaderBlock
      key={block.key}
      block={block}
      section={passageSections.get(block.key)}
      theme={theme}
      renderMermaid={renderMermaid}
      loadArtifact={loadArtifact}
      artifacts={artifacts}
      at={at}
    />
  )

  const toolRow = (
    <DocReaderTools
      tools={tools}
      copied={copied}
      theme={theme}
      renderMermaid={renderMermaid}
      loadArtifact={loadArtifact}
      rasterise={rasterise}
      exportFile={exportFile}
      loadEvidence={loadEvidence}
      stepFile={stepFile}
      forAgent={forAgent}
      planExport={planExport}
      inBar={inBar}
    />
  )

  return (
    <div className="page" ref={page} data-testid="doc-reader">
      {bare ? null : <ToolRow inBar={inBar}>{toolRow}</ToolRow>}
      <DocReaderContent
        blocks={blocks}
        folds={folds}
        foldOpen={foldOpen}
        onToggleFold={(id) => setChosen({ ...chosen, [id]: !foldOpen(id) })}
        renderBlock={renderBlock}
      />
      <StepAgents
        stepFile={stepFile}
        theme={theme}
        renderMermaid={renderMermaid}
        jump={at === AGENTS_SLUG ? (jumpKey ?? 0) : undefined}
      />
    </div>
  )
}
