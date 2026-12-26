// Single shared QL Component Protocol v1.0.0 renderer.
// Used identically by Factory Studio previews (WS3), live Plan/Stage pages (WS4), and static Share/Export.

import { createElement, type ReactElement } from "react"
import type { ComponentIntent, ComponentSectionView } from "../../factory-contracts.ts"
import { ComponentFrame } from "./ComponentFrame.tsx"
import { evaluateWhen, resolvePointer } from "./pointer.ts"
import { formatRenderValue, isSafeGallerySrc } from "./render-value.ts"
import { Tier1Block } from "./Tier1Block.tsx"
import { renderTier1ToMarkdown } from "./tier1-markdown.ts"
import type { ComponentTheme } from "./tokens.ts"

export { ComponentBridgeGuard } from "./bridge.ts"
export { ComponentFrame } from "./ComponentFrame.tsx"
export { buildComponentFrameSource, COMPONENT_NO_NETWORK_CSP } from "./frame-source.ts"
export { validateComponentIntent } from "./intents.ts"
export { LiveComponent } from "./LiveComponent.tsx"
export { Tier1Block } from "./Tier1Block.tsx"
export type { ComponentTheme } from "./tokens.ts"
export { evaluateWhen, formatRenderValue, isSafeGallerySrc, renderTier1ToMarkdown, resolvePointer }

export type RenderComponentOptions = {
  theme?: ComponentTheme
  reducedMotion?: boolean
  /** True while a human approval modal/confirmation is active: strictly unmounts Tier 2 to Tier 1 fallback. */
  approvalActive?: boolean
  /** Static share/print/export mode: strictly renders static Tier 1 fallback with no iframes or intents. */
  staticOnly?: boolean
  /** Optional Tier 2 bundle `{ html, client }` fetched via ComponentBrowserApi.componentView. */
  view?: { html: string; client: string } | null
  componentVersion?: string
  componentKind?: "plan-block" | "stage"
  onIntent?: (intent: ComponentIntent) => void
}

/** Render a ComponentSectionView in live tasks, Studio, or static fallback mode. */
export function renderComponent(
  section: ComponentSectionView,
  options: RenderComponentOptions = {},
): ReactElement | null {
  const theme = options.theme ?? "light"
  const staticOnly = options.staticOnly === true
  const onIntent = staticOnly ? undefined : options.onIntent

  if (section.render.tier === 1) {
    return createElement(Tier1Block, {
      tree: section.render.tree,
      data: section.data,
      fallbackMarkdown: section.fallbackMarkdown,
      theme,
      readOnly: section.readOnly || staticOnly,
      onIntent,
    })
  }

  if (staticOnly || options.approvalActive || !options.view) {
    return createElement(Tier1Block, {
      tree: section.render.fallback,
      data: section.data,
      fallbackMarkdown: section.fallbackMarkdown,
      theme,
      readOnly: section.readOnly || staticOnly,
      onIntent,
    })
  }

  return createElement(ComponentFrame, {
    section,
    render: section.render,
    html: options.view.html,
    client: options.view.client,
    theme,
    reducedMotion: options.reducedMotion,
    approvalActive: options.approvalActive,
    staticOnly,
    componentVersion: options.componentVersion,
    componentKind: options.componentKind,
    onIntent,
  })
}

/** Preview adapter injected into WS3 Factory Studio (same renderer, identical semantics). */
export function renderPreview(
  section: ComponentSectionView,
  options?: RenderComponentOptions,
): ReactElement | null {
  return renderComponent(section, options)
}

/** Static-only Tier 1 renderer for Share, Print, and PDF exports (never mounts Tier 2 frames). */
export function renderStaticComponentFallback(
  section: ComponentSectionView,
  theme: ComponentTheme = "light",
): ReactElement | null {
  return renderComponent(section, { theme, staticOnly: true })
}
