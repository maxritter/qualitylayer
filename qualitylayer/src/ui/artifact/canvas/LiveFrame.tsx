// The one view on the canvas that runs: the page itself, with its inputs, links and scroll position.

import { type RefObject, useLayoutEffect, useRef } from "react"
import type { Placement } from "../../../core/artifact/canvas-types.ts"
import { type ArtifactLayout, ArtifactPageFrame } from "../ArtifactPageFrame.tsx"
import {
  inputMemory,
  type PreviewInputs,
  previewSender,
  usePreviewInputs,
} from "./preview-inputs.ts"
import { previewLinks, type transitions } from "./preview-links.ts"

type Routes = ReturnType<typeof transitions>
type LiveNode = RefObject<HTMLDivElement | null>

export type LiveFrameProps = {
  active: Placement
  html: string
  play: boolean
  inputs: PreviewInputs
  onPan: () => void
  revision: (f: Placement) => string
  routes: Routes
  navigate: (target: string) => void
  onPick: (text: string, key?: string) => void
  onPage?: (page: string, section?: string) => void
}

/** Remembers how far the view is scrolled, beside what was typed into it. */
function useViewportMemory(node: LiveNode, inputs: PreviewInputs, inputKey: string) {
  useLayoutEffect(() => {
    const current = node.current
    if (!current) return
    const remember = () => {
      const values = inputs.get(inputKey) ?? new Map<string, string>()
      values.set("viewport", String(current.scrollTop))
      inputs.set(inputKey, values)
    }
    current.addEventListener("scroll", remember, { passive: true })
    return () => current.removeEventListener("scroll", remember)
  }, [node, inputKey, inputs])
}

/** In Preview, a linked element leads to the view it names. */
function useCanvasLinks(
  node: LiveNode,
  { routes, play, navigate }: Pick<LiveFrameProps, "routes" | "play" | "navigate">,
) {
  useLayoutEffect(() => {
    if (!play || !routes.length) return
    const follow = (event: MessageEvent) => {
      if (!previewSender(node, event) || event.data?.type !== "ql:canvas-link") return
      const target = routes.find((l) => l.element === event.data.element)?.target
      if (target) navigate(target)
    }
    window.addEventListener("message", follow)
    return () => window.removeEventListener("message", follow)
  }, [node, routes, play, navigate])
}

/** Brings the view's section into sight once, or back to where it was scrolled. */
function showSection(
  el: HTMLDivElement | null,
  layout: ArtifactLayout,
  { active, viewport }: { active: Placement; viewport: string | undefined },
) {
  const section = layout.parts.find((s) => s.id === active.section)
  if (!el || !section) return
  const waiting = section.width > 0 && el.dataset.anchor !== section.id
  if (!waiting) return
  el.dataset.anchor = section.id
  const iframe = el.querySelector("iframe")
  if (!iframe) return
  iframe.style.height = `${Math.max(active.height, layout.height)}px`
  el.scrollTop = Number(viewport ?? section.top)
}

export function LiveFrame({ active, play, html, inputs, ...props }: LiveFrameProps) {
  const { onPick, onPage, routes, navigate, onPan } = props
  const node = useRef<HTMLDivElement>(null)
  const revision = props.revision(active)
  const inputKey = JSON.stringify([active.id, revision, active.section || "", active.state || ""])
  usePreviewInputs(node, inputs, inputKey)
  useViewportMemory(node, inputs, inputKey)
  useCanvasLinks(node, { routes, play, navigate })
  return (
    <div ref={node} className="av-live">
      <ArtifactPageFrame
        title={active.name}
        html={(play ? previewLinks(html, routes) : html) + inputMemory}
        width={active.width}
        height={active.height}
        scale={1}
        theme={active.theme}
        state={active.state}
        query={revision === "demo" ? active.section : undefined}
        armed={!play}
        select={!play}
        multi
        blank="card"
        onMark={(m) => onPick(m.quote, m.canvasElement)}
        onPage={onPage}
        onKey={(key) => {
          if (key === "Escape") onPan()
        }}
        onLayout={(layout) =>
          showSection(node.current, layout, {
            active,
            viewport: inputs.get(inputKey)?.get("viewport"),
          })
        }
      />
    </div>
  )
}
