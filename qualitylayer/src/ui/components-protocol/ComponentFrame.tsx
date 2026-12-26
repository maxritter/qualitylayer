// Hardened Tier 2 sandboxed custom component frame for QL Component Protocol v1.0.0.
// Enforces sandbox="allow-scripts" (NEVER allow-same-origin), referrerPolicy="no-referrer",
// no-network CSP first, STILL_GUARD, closed --ql-* token map, rate-limited ql:component-v1 bridge,
// and mandatory unmount to Tier 1 fallback during active human gate approval or bridge violation.

import { AlertTriangleIcon } from "lucide-react"
import { type ReactElement, useEffect, useId, useMemo, useRef, useState } from "react"
import type {
  ComponentBridgeState,
  ComponentIntent,
  ComponentRenderSpec,
  ComponentSectionView,
} from "../../factory-contracts.ts"
import { ComponentBridgeGuard, clampFrameHeight } from "./bridge.ts"
import { buildComponentFrameSource } from "./frame-source.ts"
import { Tier1Block } from "./Tier1Block.tsx"
import { type ComponentTheme, resolveComponentTokens } from "./tokens.ts"
import "./component.css"

export type ComponentFrameProps = {
  section: ComponentSectionView
  render: Extract<ComponentRenderSpec, { tier: 2 }>
  html: string
  client: string
  theme: ComponentTheme
  reducedMotion?: boolean
  /** True while a human gate approval dialog or confirmation is open: unmounts Tier 2 to Tier 1 fallback. */
  approvalActive?: boolean
  /** Static-only mode (print, PDF, Share): MUST render static Tier 1 fallback and never mount iframe. */
  staticOnly?: boolean
  componentVersion?: string
  componentKind?: "plan-block" | "stage"
  onIntent?: (intent: ComponentIntent) => void
}

/** How browsers serialize the origin of a `sandbox="allow-scripts"` frame without allow-same-origin. */
const OPAQUE_FRAME_ORIGIN = "null"
/**
 * postMessage cannot name an opaque origin ("null" is rejected as a target), so messages go to this
 * frame's own contentWindow with "*". They carry only what the frame already renders, after its
 * mount-token "ready" passed the guard.
 */
const OPAQUE_FRAME_TARGET = "*"

function createMountToken(reactId: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `qlm_${crypto.randomUUID()}`
  }
  return `qlm_${reactId.replace(/[^a-zA-Z0-9]/g, "")}_${Date.now()}`
}

const INITIAL_WIDTH = 640

/** The element's rounded content width, followed while it is mounted. */
function useElementWidth(element: HTMLElement | null): number {
  const [width, setWidth] = useState(INITIAL_WIDTH)
  useEffect(() => {
    if (!element || typeof ResizeObserver === "undefined") return
    let raf = 0
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const next = Math.round(entry.contentRect.width)
        if (next > 0) setWidth(next)
      })
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [element])
  return width
}

type FrameBridgeOptions = {
  mount: string
  render: ComponentFrameProps["render"]
  component: Parameters<ComponentBridgeGuard["nextInitMessage"]>[0]
  state: ComponentBridgeState
  /** True while the page shows the static view instead of the frame. */
  suspended: boolean
  onIntent: ComponentFrameProps["onIntent"]
}

/** One guard per mount: it holds the conversation's sequence, rates and refusals. */
function useBridgeGuard(mount: string, render: ComponentFrameProps["render"]) {
  const guardRef = useRef<ComponentBridgeGuard | null>(null)
  if (guardRef.current === null) {
    guardRef.current = new ComponentBridgeGuard({
      mount,
      allowedIntents: render.intents,
      maxHeight: render.height.max,
    })
  }
  return guardRef.current
}

/** The sandboxed srcDoc frame has an opaque origin, serialized as "null"; only its own window may speak. */
function isFromFrame(event: MessageEvent, iframeWindow: Window | null): boolean {
  return (
    iframeWindow !== null && event.origin === OPAQUE_FRAME_ORIGIN && event.source === iframeWindow
  )
}

type FrameOutcome = ReturnType<ComponentBridgeGuard["handleMessage"]>

/** What the hook does for each thing a frame may say; a message with no outcome changes nothing. */
type FrameAnswers = {
  onReady: () => void
  onHeight: (height: number) => void
  onIntent: ComponentFrameProps["onIntent"]
  onViolation: (reason: string) => void
}

function answerFrame(outcome: FrameOutcome, answers: FrameAnswers): void {
  switch (outcome.kind) {
    case "ready":
      answers.onReady()
      break
    case "resize":
      answers.onHeight(outcome.height)
      break
    case "intent":
      answers.onIntent?.(outcome.intent)
      break
    case "fallback":
      answers.onViolation(outcome.reason)
      break
  }
}

/** Host side of the ql:component-v1 bridge: one guarded conversation with one mounted frame. */
function useFrameBridge({
  mount,
  render,
  component: { id, version, kind },
  state,
  suspended,
  onIntent,
}: FrameBridgeOptions) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const onIntentRef = useRef(onIntent)
  onIntentRef.current = onIntent
  const [height, setHeight] = useState(() =>
    clampFrameHeight(render.height.initial, render.height.max),
  )
  const [ready, setReady] = useState(false)
  const [violation, setViolation] = useState<string | null>(null)
  const guard = useBridgeGuard(mount, render)
  const closed = suspended || violation !== null

  // Listen to ql:component-v1 messages from this iframe ONLY.
  useEffect(() => {
    if (closed) {
      setReady(false)
      return
    }
    const onMessage = (event: MessageEvent) => {
      const iframeWindow = iframeRef.current?.contentWindow ?? null
      if (!isFromFrame(event, iframeWindow)) return
      const greet = () => {
        const init = guard.nextInitMessage({ id, version, kind }, state)
        if (init.ok) {
          setReady(true)
          iframeWindow?.postMessage(init.message, OPAQUE_FRAME_TARGET)
        } else setViolation(init.reason)
      }
      answerFrame(guard.handleMessage(event, iframeWindow), {
        onReady: greet,
        onHeight: setHeight,
        onIntent: onIntentRef.current,
        onViolation: setViolation,
      })
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [closed, guard, id, version, kind, state])

  // Push reactive state updates once the frame has signalled ready.
  useEffect(() => {
    const iframeWindow = iframeRef.current?.contentWindow
    if (closed || !ready || !iframeWindow) return
    const update = guard.nextUpdateMessage(state)
    if (update.ok) iframeWindow.postMessage(update.message, OPAQUE_FRAME_TARGET)
    else setViolation(update.reason)
  }, [closed, ready, guard, state])

  return { iframeRef, height, violation }
}

function fallbackCause(approvalActive: boolean, staticOnly: boolean): string {
  if (approvalActive) return "approval-active"
  return staticOnly ? "static" : "guard"
}

type FrameFallbackProps = Pick<ComponentFrameProps, "section" | "render" | "theme" | "onIntent"> & {
  approvalActive: boolean
  staticOnly: boolean
  /** Why the frame was refused, when neither approval nor static mode replaced it. */
  reason: string | null
}

function FrameFallback({
  section,
  render,
  theme,
  onIntent,
  approvalActive,
  staticOnly,
  reason,
}: FrameFallbackProps): ReactElement {
  const cause = fallbackCause(approvalActive, staticOnly)
  return (
    <div className="cp-frame-fallback" data-testid="component-frame-fallback" data-reason={cause}>
      {reason !== null && cause === "guard" ? (
        <div className="cp-fallback-notice" role="status">
          <AlertTriangleIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span>Showing static view ({reason})</span>
        </div>
      ) : null}
      <Tier1Block
        tree={render.fallback}
        data={section.data}
        fallbackMarkdown={section.fallbackMarkdown}
        theme={theme}
        readOnly={section.readOnly || staticOnly}
        onIntent={staticOnly ? undefined : onIntent}
      />
    </div>
  )
}

export function ComponentFrame({
  section,
  render,
  html,
  client,
  theme,
  reducedMotion = false,
  approvalActive = false,
  staticOnly = false,
  componentVersion = "1.0.0",
  componentKind = "plan-block",
  onIntent,
}: ComponentFrameProps): ReactElement | null {
  const reactId = useId()
  const mount = useMemo(() => createMountToken(reactId), [reactId])
  // The wrap mounts only outside a fallback render: observe each wrap element as it mounts.
  const [wrapEl, setWrapEl] = useState<HTMLDivElement | null>(null)
  const width = useElementWidth(wrapEl)
  const tokens = useMemo(() => resolveComponentTokens(theme), [theme])

  // Build srcDoc once per (html, client, mount) so theme updates flow via postMessage without losing state.
  const initialThemeRef = useRef(theme)
  const built = useMemo(
    () =>
      buildComponentFrameSource({
        html,
        client,
        mount,
        theme: initialThemeRef.current,
        reducedMotion,
        readOnly: section.readOnly,
      }),
    [html, client, mount, reducedMotion, section.readOnly],
  )

  const { data, readOnly } = section
  const state = useMemo(
    () => ({ data, theme, reducedMotion, readOnly, width, tokens }),
    [data, theme, reducedMotion, readOnly, width, tokens],
  )
  const suspended = approvalActive || staticOnly || !built.ok
  const { iframeRef, height, violation } = useFrameBridge({
    mount,
    render,
    component: { id: section.component, version: componentVersion, kind: componentKind },
    state,
    suspended,
    onIntent,
  })

  if (suspended || violation !== null) {
    return (
      <FrameFallback
        section={section}
        render={render}
        theme={theme}
        onIntent={onIntent}
        approvalActive={approvalActive}
        staticOnly={staticOnly}
        reason={built.ok ? violation : built.reason}
      />
    )
  }

  return (
    <div
      ref={setWrapEl}
      className="cp-frame-wrap"
      data-testid="component-frame-wrap"
      data-component={section.component}
    >
      <iframe
        ref={iframeRef}
        className="cp-frame"
        title={section.title}
        srcDoc={built.srcDoc}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        style={{ height }}
        data-testid="component-frame"
      />
    </div>
  )
}
