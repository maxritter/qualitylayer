// Inert static Design Artifacts use the same component renderer as the product screen.

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { DesignRenderer } from "../../ui/design/DesignRenderer.tsx"
import designCss from "../../ui/design/design.css?inline" with { type: "text" }
import componentCss from "../../ui/design/project-components.css?inline" with { type: "text" }
import type { ExportPage } from "../export/types.ts"
import type { ArtifactFidelity, DesignModel } from "./schema.ts"
import { orderedScreens } from "./screens.ts"

type SnapshotState = {
  screenId: string
  variantId?: string | null
  fidelity: ArtifactFidelity
  playHotspots?: boolean
}

function esc(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

const snapshotCss = `
:root {
  color-scheme: light;
  --ql-text: #171717;
  --ql-text-muted: #595959;
  --ql-surface: #fff;
  --ql-surface-3: #ececec;
  --ql-bg-sunken: #f5f5f5;
  --ql-border: #dedede;
  --ql-accent: #286fba;
  --ql-red: #b12223;
  --ql-amber-edge: #d3b76d;
}
body { margin: 0; padding: 24px; font: 14px / 1.5 system-ui, sans-serif; color: var(--ql-text); background: var(--ql-surface); }
h1 { margin: 0 0 16px; font-size: 20px; }
.ql-d-screen { max-width: 1200px; margin: 0 auto 20px; }
.ql-d-screen > h2 { font-size: 15px; margin: 0 0 10px; }
.q-btn { min-height: 32px; border: 1px solid var(--ql-border); padding: 4px 10px; background: var(--ql-surface); color: inherit; font: inherit; }
.q-btn.primary { background: var(--ql-accent); border-color: var(--ql-accent); color: white; }
.q-btn.secondary { background: var(--ql-bg-sunken); }
.q-btn.ghost, .q-btn.link { border-color: transparent; background: transparent; }
.q-btn.link { text-decoration: underline; }
.q-btn.danger { color: var(--ql-red); }
.q-btn.sm { min-height: 28px; padding: 3px 8px; }
[data-slot="badge"] { display: inline-flex; border: 1px solid var(--ql-border); border-radius: 999px; padding: 2px 8px; font-size: 12px; }
[data-slot="badge"][data-variant="default"] { background: var(--ql-accent); color: white; }
[data-slot="badge"][data-variant="secondary"] { background: var(--ql-bg-sunken); }
[data-slot="badge"][data-variant="destructive"] { color: var(--ql-red); }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); }
`

/** The width a design's screen is exported at. */
const EXPORT_WIDTH = 1248

/** Each chosen screen, in its state and detail, as an export page of its own. */
export function designExportPages(
  title: string,
  model: DesignModel,
  shown: readonly SnapshotState[],
): ExportPage[] {
  return shown.map((state) => ({
    title: model.screens[state.screenId]?.name ?? state.screenId,
    width: EXPORT_WIDTH,
    html: exportDesignInertHtml(title, model, state),
  }))
}

/** Capture a selected state or export the whole structured design as standalone inert HTML. */
export function exportDesignInertHtml(
  title: string,
  model: DesignModel,
  state?: SnapshotState,
): string {
  const visible =
    state && Object.hasOwn(model.screens, state.screenId)
      ? model.screens[state.screenId]
      : undefined
  if (state && !visible) throw new Error("This screen is unavailable.")
  const screens = visible ? [visible] : orderedScreens(model)
  const sections = screens
    .map((screen, index) => {
      const variant = screen.variants?.find(({ id }) => id === state?.variantId)
      if (state?.variantId && !variant) throw new Error("This screen variant is unavailable.")
      const label = variant ? `${screen.name} · ${variant.name}` : screen.name
      const content = renderToStaticMarkup(
        createElement(DesignRenderer, {
          model,
          screen,
          fidelity: state?.fidelity ?? "high",
          activeVariantId: variant?.id,
          playHotspots: state?.playHotspots ?? true,
          exporting: true,
        }),
        { identifierPrefix: `screen-${index}-` },
      )
      return `<section class="ql-d-screen" id="${esc(screen.id)}" data-screen-label="${esc(label)}"><h2>${esc(label)}</h2>${content}</section>`
    })
    .join("\n")
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">
<title>${esc(title)}</title>
<style>${snapshotCss}\n${designCss}\n${componentCss}</style>
</head>
<body>
<h1>${esc(title)}</h1>
<main inert>${sections}</main>
</body>
</html>
`
}
