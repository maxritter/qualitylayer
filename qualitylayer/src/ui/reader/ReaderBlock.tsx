import { cn } from "cn"
import { referenceName } from "../../core/artifact/reference.ts"
import { ArtifactPreview } from "../artifact/ArtifactPreview.tsx"
import { NamedScreen } from "../step-page/kit/GalleryTabs.tsx"
import type { Block } from "./doc-blocks.ts"
import { QaList, RowList } from "./FoldedParts.tsx"
import { MermaidBlock, type Renderer } from "./MermaidBlock.tsx"
import { WireframeBlock } from "./WireframeBlock.tsx"

export {
  type ReaderMark,
  useReaderBackHighlight,
  useReaderJumpEffect,
  useReaderSelectionEffect,
} from "./use-reader-effects.ts"

/** How a document's artifacts are drawn. */
export type ArtifactDrawing = {
  open?: ((name: string) => void) | undefined
  /** By the pictures kept with an approved Plan, where there are some: an old Plan shows what was approved. */
  stills?: boolean
}

function ArtifactReaderBlock({
  path,
  loadArtifact,
  artifacts,
}: {
  path: string
  loadArtifact: (name: string) => Promise<string>
  artifacts?: ArtifactDrawing | undefined
}) {
  const open = artifacts?.open
  const openProp =
    open !== undefined && path.startsWith("artifacts/")
      ? { onOpen: () => open(path.replace(/^artifacts\/|\.html$/g, "")) }
      : {}
  return (
    <NamedScreen name={referenceName(path)}>
      <ArtifactPreview
        path={path}
        load={loadArtifact}
        loadScope={loadArtifact}
        {...(artifacts?.stills ? { planReference: path } : {})}
        {...openProp}
      />
    </NamedScreen>
  )
}

function TextOrDataBlock({
  block,
  at,
}: {
  block: Extract<Block, { kind: "html" | "rows" | "qa" | "added" }>
  at?: string
}) {
  if (block.kind === "html") {
    return (
      <div
        className={block.table === true ? "table-scroll" : undefined}
        {...(block.table === true ? { role: "region", "aria-label": "Table", tabIndex: 0 } : {})}
        // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitised by DOMPurify in toBlocks
        dangerouslySetInnerHTML={{ __html: block.html }}
      />
    )
  }
  if (block.kind === "rows") return <RowList rows={block.rows} at={at} />
  if (block.kind === "qa") return <QaList rows={block.rows} />
  return (
    <div className="amend" data-testid="added-block">
      <header>
        <span className="amend-pill">Added in {block.stage}</span>
        {block.reason !== "" ? <span className="amend-why">{block.reason}</span> : null}
      </header>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: sanitised by DOMPurify in toBlocks */}
      <div dangerouslySetInnerHTML={{ __html: block.html }} />
    </div>
  )
}

function ReaderBlockContent({
  block,
  theme,
  renderMermaid,
  loadArtifact,
  artifacts,
  at,
}: {
  block: Block
  theme: string
  renderMermaid: Renderer
  loadArtifact: (name: string) => Promise<string>
  artifacts?: ArtifactDrawing | undefined
  at?: string
}) {
  if (block.kind === "mermaid") {
    return (
      <MermaidBlock source={block.source} theme={theme} render={renderMermaid} kind={block.lens} />
    )
  }
  if (block.kind === "wireframe" || block.kind === "panel") {
    return (
      <WireframeBlock kind={block.kind} identity={block.name} source={block.source} theme={theme} />
    )
  }
  if (block.kind === "artifact") {
    return (
      <ArtifactReaderBlock path={block.path} loadArtifact={loadArtifact} artifacts={artifacts} />
    )
  }
  return <TextOrDataBlock block={block} at={at} />
}

export function ReaderBlock({
  block,
  isDetail,
  section,
  theme,
  renderMermaid,
  loadArtifact,
  artifacts,
  at,
}: {
  block: Block
  isDetail: boolean
  section: string | undefined
  theme: string
  renderMermaid: Renderer
  loadArtifact: (name: string) => Promise<string>
  artifacts?: ArtifactDrawing | undefined
  at?: string
}) {
  return (
    <div
      className={cn("block", isDetail && "detail-section")}
      data-testid="block"
      data-block-key={block.key}
      data-comment-source={block.text}
      data-passage-section={section}
      data-section-show={isDetail ? "detail" : undefined}
    >
      <ReaderBlockContent
        block={block}
        theme={theme}
        renderMermaid={renderMermaid}
        loadArtifact={loadArtifact}
        artifacts={artifacts}
        at={at}
      />
    </div>
  )
}
