// Tier 1 primitives: diff, diagram, gallery, fold, tabs.

import { type KeyboardEvent, type ReactElement, useId, useState } from "react"
import type { ComponentIntent, RenderNode } from "../../../factory-contracts.ts"
import { Disclosure } from "../../kit/Fold.tsx"
import { MermaidBlock, usePageTheme } from "../../reader/MermaidBlock.tsx"
import { readItemField, resolvePointer } from "../pointer.ts"
import { formatRenderValue, isSafeGallerySrc } from "../render-value.ts"
import { parseDiffLines } from "./diff-lines.ts"
import { resolvePrimitiveIcon } from "./icons.tsx"
import { nextKey } from "./keys.ts"

export function DiffPrimitive({
  node,
  data,
}: {
  node: Extract<RenderNode, { as: "diff" }>
  data: unknown
}): ReactElement | null {
  const parsed = parseDiffLines(resolvePointer(data, node.from))
  if (parsed === null) return null
  const mode = node.mode ?? parsed.mode
  if (mode === "split") {
    return (
      <div className="cp-diff cp-diff-split" data-primitive="diff" data-mode="split">
        <div className="cp-diff-pane">
          <div className="cp-diff-pane-head">Before</div>
          <pre className="cp-diff-code">
            {parsed.before.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: ordered diff lines
              <div key={i} className="cp-diff-line" data-kind="del">
                {line}
              </div>
            ))}
          </pre>
        </div>
        <div className="cp-diff-pane">
          <div className="cp-diff-pane-head">After</div>
          <pre className="cp-diff-code">
            {parsed.after.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: ordered diff lines
              <div key={i} className="cp-diff-line" data-kind="add">
                {line}
              </div>
            ))}
          </pre>
        </div>
      </div>
    )
  }
  return (
    <div className="cp-diff" data-primitive="diff" data-mode="unified">
      <pre className="cp-diff-code">
        {parsed.unified.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: ordered diff lines
          <div key={i} className="cp-diff-line" data-kind={line.kind}>
            {line.text}
          </div>
        ))}
      </pre>
    </div>
  )
}

export function DiagramPrimitive({
  node,
  data,
}: {
  node: Extract<RenderNode, { as: "diagram" }>
  data: unknown
}): ReactElement | null {
  const theme = usePageTheme()
  const raw = resolvePointer(data, node.from)
  const source = typeof raw === "string" ? raw.trim() : ""
  if (source === "") return null
  return (
    <div data-primitive="diagram">
      <MermaidBlock source={source} theme={theme} enlarge />
    </div>
  )
}

function galleryFigure(
  item: Extract<RenderNode, { as: "gallery" }>["item"],
  entry: unknown,
  theme: "light" | "dark",
): { src: string; caption: string } | null {
  const src = readItemField(entry, item.src)
  if (!isSafeGallerySrc(src)) return null
  const textOf = (field: string | undefined) =>
    field ? formatRenderValue(readItemField(entry, field)) : ""
  const otherTheme = theme === "light" ? "dark" : "light"
  if (textOf(item.theme).toLowerCase() === otherTheme) return null
  return { src, caption: textOf(item.caption) }
}

export function GalleryPrimitive({
  node,
  data,
  theme = "light",
}: {
  node: Extract<RenderNode, { as: "gallery" }>
  data: unknown
  theme?: "light" | "dark"
}): ReactElement | null {
  const raw = resolvePointer(data, node.from)
  if (!Array.isArray(raw) || raw.length === 0) return null
  const figures = raw
    .map((entry, idx) => {
      const figure = galleryFigure(node.item, entry, theme)
      return figure && { key: `${idx}:${figure.src.slice(0, 32)}`, ...figure }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
  if (figures.length === 0) return null
  return (
    <div className="cp-gallery" data-primitive="gallery">
      {figures.map((fig) => (
        <figure key={fig.key} className="cp-gallery-item">
          {/* biome-ignore lint/performance/noImgElement: local validated data/relative asset capture */}
          <img src={fig.src} alt={fig.caption || "Component capture"} loading="lazy" />
          {fig.caption ? <figcaption>{fig.caption}</figcaption> : null}
        </figure>
      ))}
    </div>
  )
}

export function FoldPrimitive({
  node,
  renderChildren,
}: {
  node: Extract<RenderNode, { as: "fold" }>
  renderChildren: (children: readonly RenderNode[]) => ReactElement[]
}): ReactElement | null {
  const rendered = renderChildren(node.children)
  if (rendered.length === 0) return null
  const Icon = resolvePrimitiveIcon(node.icon)
  return (
    <Disclosure
      className="cp-fold"
      data-primitive="fold"
      open={node.open === true || undefined}
      summaryProps={{ className: "cp-fold-summary" }}
      chevronClassName="cp-fold-chev size-3.5 shrink-0"
      head={
        <>
          {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
          <span>{node.label}</span>
        </>
      }
    >
      <div className="cp-fold-body">{rendered}</div>
    </Disclosure>
  )
}

/** The tab a key moves to (WAI-ARIA tabs pattern), or null for any other key. */
function tabForKey(key: string, current: number, total: number): number | null {
  switch (key) {
    case "ArrowLeft":
      return (current - 1 + total) % total
    case "ArrowRight":
      return (current + 1) % total
    case "Home":
      return 0
    case "End":
      return total - 1
    default:
      return null
  }
}

export function TabsPrimitive({
  node,
  renderChildren,
  onIntent,
}: {
  node: Extract<RenderNode, { as: "tabs" }>
  renderChildren: (children: readonly RenderNode[]) => ReactElement[]
  onIntent?: (intent: ComponentIntent) => void
}): ReactElement | null {
  const [active, setActive] = useState(0)
  const baseId = useId()
  if (node.tabs.length === 0) return null
  const safeIndex = Math.min(active, node.tabs.length - 1)
  const current = node.tabs[safeIndex]
  // Arrow keys move selection and focus together along the tabs.
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = tabForKey(event.key, safeIndex, node.tabs.length)
    if (next === null) return
    event.preventDefault()
    setActive(next)
    event.currentTarget.ownerDocument.getElementById(`${baseId}-tab-${next}`)?.focus()
  }
  void onIntent
  const tabCounts = new Map<string, number>()
  const tabsWithKeys = node.tabs.map((tab, idx) => ({
    tab,
    idx,
    key: nextKey(tabCounts, tab.label),
  }))
  return (
    <div className="cp-tabs" data-primitive="tabs">
      <div className="cp-tablist" role="tablist" aria-label={node.title ?? "Component tabs"}>
        {tabsWithKeys.map(({ tab, idx, key }) => {
          const Icon = resolvePrimitiveIcon(tab.icon)
          const selected = idx === safeIndex
          return (
            <button
              key={key}
              id={`${baseId}-tab-${idx}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${idx}`}
              tabIndex={selected ? 0 : -1}
              className="cp-tab"
              onClick={() => setActive(idx)}
              onKeyDown={onKeyDown}
            >
              {Icon ? <Icon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
              <span>{tab.label}</span>
            </button>
          )
        })}
      </div>
      {current ? (
        <div
          id={`${baseId}-panel-${safeIndex}`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-${safeIndex}`}
          className="cp-tabpanel"
        >
          {renderChildren(current.children)}
        </div>
      ) : null}
    </div>
  )
}
