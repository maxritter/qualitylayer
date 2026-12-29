// Shared live component wrapper that fetches authorized Tier 2 `{ html, client }` bundles via
// ComponentBrowserApi.componentView, and strictly falls back to Tier 1 during loading, errors,
// staticOnly, or active human approval gates.

import { type ReactElement, useEffect, useState } from "react"
import type {
  ComponentIntent,
  ComponentRef,
  ComponentScope,
  ComponentSectionView,
} from "../../factory-contracts.ts"
import { componentApi } from "../api-components.ts"
import { renderComponent } from "./index.ts"
import type { ComponentTheme } from "./tokens.ts"

export type ComponentViewLoader = (
  scope: ComponentScope,
  ref: ComponentRef,
  runId?: string,
) => Promise<{ html: string; client: string; viewDigest: string }>

export function LiveComponent({
  section,
  theme = "light",
  reducedMotion,
  approvalActive = false,
  staticOnly = false,
  view: explicitView,
  componentVersion,
  componentKind,
  onIntent,
  scope,
  runId,
  loadView = componentApi.componentView,
}: {
  section: ComponentSectionView
  theme?: ComponentTheme
  reducedMotion?: boolean
  approvalActive?: boolean
  staticOnly?: boolean
  view?: { html: string; client: string } | null
  componentVersion?: string
  componentKind?: "plan-block" | "stage"
  onIntent?: (intent: ComponentIntent) => void
  scope?: ComponentScope
  runId?: string
  loadView?: ComponentViewLoader
}): ReactElement | null {
  const [loadedView, setLoadedView] = useState<{ html: string; client: string } | null>(null)
  const framed = section.render.tier === 2 && !staticOnly && !approvalActive
  const inCheckout = Boolean(scope?.projectId && scope.checkoutId)
  const shouldFetch = framed && !explicitView && inCheckout

  useEffect(() => {
    if (!shouldFetch || !scope) {
      setLoadedView(null)
      return
    }
    let active = true
    void loadView(scope, section.component, runId).then(
      (res) => {
        if (active) setLoadedView({ html: res.html, client: res.client })
      },
      () => {
        if (active) setLoadedView(null)
      },
    )
    return () => {
      active = false
    }
  }, [shouldFetch, loadView, scope, section.component, runId])

  return renderComponent(section, {
    theme,
    reducedMotion,
    approvalActive,
    staticOnly,
    view: explicitView ?? loadedView,
    componentVersion,
    componentKind,
    onIntent,
  })
}
