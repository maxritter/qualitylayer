// Declarative Tier 1 renderer for QL Component Protocol v1.0.0.
// Renders all 14 native Geist primitives from validated JSON data with RFC 6901 JSON Pointers,
// falling back gracefully to plain readable Markdown whenever data is missing or empty.

import type { ReactElement } from "react"
import type { ComponentIntent, RenderNode } from "../../factory-contracts.ts"
import { evaluateWhen } from "./pointer.ts"
import {
  CardsPrimitive,
  ChecklistPrimitive,
  MetricsStripPrimitive,
  TablePrimitive,
} from "./primitives/DataViews.tsx"
import {
  DiagramPrimitive,
  DiffPrimitive,
  FoldPrimitive,
  GalleryPrimitive,
  TabsPrimitive,
} from "./primitives/RichViews.tsx"
import {
  CalloutPrimitive,
  KeyRowsPrimitive,
  ListPrimitive,
  TextPrimitive,
} from "./primitives/TextAndLists.tsx"
import "./component.css"

export type Tier1BlockProps = {
  tree: readonly RenderNode[]
  data: unknown
  fallbackMarkdown?: string
  theme?: "light" | "dark"
  readOnly?: boolean
  onIntent?: (intent: ComponentIntent) => void
}

type NodeContext = {
  data: unknown
  theme: "light" | "dark"
  readOnly: boolean
  onIntent?: (intent: ComponentIntent) => void
}

type NodeBody<Kind extends RenderNode["as"]> = (
  node: Extract<RenderNode, { as: Kind }>,
  ctx: NodeContext,
) => ReactElement | null

const childrenRenderer = (ctx: NodeContext) => (children: readonly RenderNode[]) =>
  children
    .map((child, idx) => renderNode(child, `${idx}`, ctx))
    .filter((el): el is ReactElement => el !== null)

const NODE_BODIES: { [Kind in RenderNode["as"]]: NodeBody<Kind> } = {
  text: (node, { data }) => <TextPrimitive node={node} data={data} />,
  "key-rows": (node, { data, onIntent, readOnly }) => (
    <KeyRowsPrimitive node={node} data={data} onIntent={onIntent} readOnly={readOnly} />
  ),
  bullets: (node, { data }) => <ListPrimitive node={node} data={data} />,
  numbered: (node, { data }) => <ListPrimitive node={node} data={data} />,
  callout: (node, { data }) => <CalloutPrimitive node={node} data={data} />,
  table: (node, { data, onIntent, readOnly }) => (
    <TablePrimitive node={node} data={data} onIntent={onIntent} readOnly={readOnly} />
  ),
  cards: (node, { data, onIntent, readOnly }) => (
    <CardsPrimitive node={node} data={data} onIntent={onIntent} readOnly={readOnly} />
  ),
  checklist: (node, { data }) => <ChecklistPrimitive node={node} data={data} />,
  "metrics-strip": (node, { data }) => <MetricsStripPrimitive node={node} data={data} />,
  diff: (node, { data }) => <DiffPrimitive node={node} data={data} />,
  diagram: (node, { data }) => <DiagramPrimitive node={node} data={data} />,
  gallery: (node, { data, theme }) => <GalleryPrimitive node={node} data={data} theme={theme} />,
  fold: (node, ctx) => <FoldPrimitive node={node} renderChildren={childrenRenderer(ctx)} />,
  tabs: (node, ctx) => (
    <TabsPrimitive node={node} renderChildren={childrenRenderer(ctx)} onIntent={ctx.onIntent} />
  ),
}

function renderNodeBody(node: RenderNode, ctx: NodeContext): ReactElement | null | undefined {
  // A manifest that failed its schema can still name a primitive that does not exist: an empty node.
  if (!Object.hasOwn(NODE_BODIES, node.as)) return undefined
  const body = NODE_BODIES[node.as] as NodeBody<RenderNode["as"]>
  return body(node, ctx)
}

function renderNode(node: RenderNode, key: string, ctx: NodeContext): ReactElement | null {
  if (!evaluateWhen(ctx.data, node.when)) return null
  const body = renderNodeBody(node, ctx)
  if (body === null) return null
  if (!node.title || node.as === "fold") {
    return (
      <div key={key} className="cp-node">
        {body}
      </div>
    )
  }
  return (
    <div key={key} className="cp-node">
      <h4 className="cp-node-title">{node.title}</h4>
      {body}
    </div>
  )
}

function FallbackMarkdownBlock({ markdown }: { markdown: string }): ReactElement | null {
  const trimmed = markdown.trim()
  if (trimmed === "") return null
  const blocks = trimmed
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
  return (
    <div className="cp-fallback-md" data-testid="component-fallback-markdown">
      {blocks.map((block, idx) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static fallback paragraphs
        <p key={idx}>{block}</p>
      ))}
    </div>
  )
}

export function Tier1Block({
  tree,
  data,
  fallbackMarkdown = "",
  theme = "light",
  readOnly = false,
  onIntent,
}: Tier1BlockProps): ReactElement | null {
  const hasData = data !== null && data !== undefined
  const ctx = { data, theme, readOnly, onIntent }
  const nodes = hasData
    ? tree
        .map((node, idx) => renderNode(node, `${idx}:${node.as}`, ctx))
        .filter((el): el is ReactElement => el !== null)
    : []

  if (nodes.length === 0) {
    const fallback = <FallbackMarkdownBlock markdown={fallbackMarkdown} />
    return fallbackMarkdown.trim() !== "" ? (
      <div className="cp-tier1" data-testid="component-tier1" data-fallback="markdown">
        {fallback}
      </div>
    ) : null
  }

  return (
    <div className="cp-tier1" data-testid="component-tier1">
      {nodes}
    </div>
  )
}
