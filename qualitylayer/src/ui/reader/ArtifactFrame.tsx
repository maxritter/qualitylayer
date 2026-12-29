// Agent-written HTML never gets near the gate. The file is fetched through
// the authenticated API and mounted as `srcdoc` in an iframe with
// sandbox="allow-scripts" and NO allow-same-origin, after a CSP meta tag is
// injected. The frame has an opaque origin: it cannot read the Cockpit's
// token, call /api, or reach the network. Its only channel out is a height
// message, accepted solely from that frame's own window.

import { type RefObject, useEffect, useMemo, useRef, useState } from "react"
import { hearFrame } from "../sandbox-line.ts"
export const ARTIFACT_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:"

/**
 * Put the policy first: before anything the artifact says can load or run, after a doctype only
 * (which must stay first). The parser puts a meta that stands before every tag into the head it
 * makes itself, so no head, comment or tag the artifact writes can come ahead of it.
 */
export function withCsp(html: string, policy = ARTIFACT_CSP, first = ""): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`
  const doctype = html.match(/^\s*<!doctype[^>]*>/i)?.[0] ?? ""
  return `${doctype}${meta}${first}${html.slice(doctype.length)}`
}

/**
 * A page whose own scripts never run. Escape pressed inside a frame stays there, so one line of the
 * App's says it; the policy lets that line through by a number the page cannot know.
 */
export function inertPage(html: string, nonce = crypto.randomUUID()): string {
  const policy = ARTIFACT_CSP.replace("script-src 'unsafe-inline'", `script-src 'nonce-${nonce}'`)
  const says = `<script nonce="${nonce}">addEventListener("keydown",(e)=>{if(e.key==="Escape")parent.postMessage({type:"ql:artifact",kind:"key",key:"Escape"},"*")})</script>`
  return withCsp(html, policy, says)
}

const MIN_HEIGHT = 120
const MAX_HEIGHT = 2400

export function useFrameHeight(frame: RefObject<HTMLIFrameElement | null>, initial = 280): number {
  const [height, setHeight] = useState(initial)
  useEffect(() => {
    // Only this frame's own window may speak, and only about its height.
    const onHeight = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; height?: unknown } | null
      if (data === null || typeof data !== "object" || data.type !== "qualitylayer:height") return
      if (typeof data.height !== "number" || !Number.isFinite(data.height)) return
      setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(data.height))))
    }
    return hearFrame(() => frame.current, onHeight)
  }, [frame])
  return height
}

/** Escape pressed inside the frame, as the artifact bridge and an inert page say it. */
function useFrameEscape(frame: RefObject<HTMLIFrameElement | null>, onEscape?: () => void) {
  const told = useRef(onEscape)
  told.current = onEscape
  useEffect(
    () =>
      hearFrame(
        () => frame.current,
        ({ data }) => {
          if (data?.type === "ql:artifact" && data.kind === "key" && data.key === "Escape")
            told.current?.()
        },
      ),
    [frame],
  )
}

/** The sandboxed frame itself, sized by its own height messages (or filling its box). */
export function Frame(props: {
  html: string
  title: string
  fill?: boolean
  /** The page's own scripts do not run. */
  inert?: boolean
  onEscape?: () => void
}) {
  const ref = useRef<HTMLIFrameElement | null>(null)
  const height = useFrameHeight(ref)
  useFrameEscape(ref, props.onEscape)
  const { html, inert } = props
  const source = useMemo(() => (inert ? inertPage(html) : withCsp(html)), [html, inert])
  return (
    <iframe
      ref={ref}
      className={props.fill === true ? "artifact-frame h-full" : "artifact-frame"}
      title={props.title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={source}
      style={props.fill === true ? undefined : { height }}
    />
  )
}

/** A mockup's file name as the API serves it: the fence's path without its folder. */
export const artifactName = (path: string) => path.replace(/^artifacts\//, "")
