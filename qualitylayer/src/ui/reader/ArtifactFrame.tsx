// Agent-written HTML never gets near the gate. The file is fetched through
// the authenticated API and mounted as `srcdoc` in an iframe with
// sandbox="allow-scripts" and NO allow-same-origin, after a CSP meta tag is
// injected. The frame has an opaque origin: it cannot read the Cockpit's
// token, call /api, or reach the network. Its only channel out is a height
// message, accepted solely from that frame's own window.

import { Maximize2Icon, MessageSquarePlusIcon } from "lucide-react"
import { type RefObject, useEffect, useMemo, useRef, useState } from "react"
import { FullscreenDialog, VisualAction } from "./VisualParts.tsx"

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
    const onMessage = (event: MessageEvent) => {
      // Only this frame's own window may speak, and only about its height.
      if (frame.current === null || event.source !== frame.current.contentWindow) return
      const data = event.data as { type?: unknown; height?: unknown } | null
      if (data === null || typeof data !== "object" || data.type !== "qualitylayer:height") return
      if (typeof data.height !== "number" || !Number.isFinite(data.height)) return
      setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(data.height))))
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [frame])
  return height
}

/** Escape pressed inside the frame, as the artifact bridge and an inert page say it. */
function useFrameEscape(frame: RefObject<HTMLIFrameElement | null>, onEscape?: () => void) {
  const told = useRef(onEscape)
  told.current = onEscape
  useEffect(() => {
    const onMessage = ({ source, data }: MessageEvent) => {
      if (frame.current === null || source !== frame.current.contentWindow) return
      if (data?.type === "ql:artifact" && data.kind === "key" && data.key === "Escape")
        told.current?.()
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [frame])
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

type Props = { path: string; load: (name: string) => Promise<string>; onComment?: () => void }

/** A mockup's file name as the API serves it: the fence's path without its folder. */
export const artifactName = (path: string) => path.replace(/^artifacts\//, "")

export function ArtifactFrame({ path, load, onComment }: Props) {
  const [content, setContent] = useState<{ name: string; html: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [full, setFull] = useState(false)
  const name = artifactName(path)
  const html = content?.name === name ? content.html : null

  useEffect(() => {
    let live = true
    setError(null)
    load(name)
      .then((text) => {
        if (!live) return
        setContent((previous) =>
          previous?.name === name && previous.html === text ? previous : { name, html: text },
        )
      })
      .catch((cause: Error) => live && setError(cause.message))
    return () => {
      live = false
    }
  }, [name, load])

  return (
    <div className="visual" data-testid="artifact">
      <div className="visual-bar">
        <span className="visual-kind">artifact</span>
        <span className="mono">{path}</span>
        <span className="visual-note">sandboxed · no network</span>
        <span className="visual-spacer" />
        {onComment !== undefined ? (
          <VisualAction label="Give feedback on this mockup" onClick={onComment}>
            <MessageSquarePlusIcon />
          </VisualAction>
        ) : null}
        <VisualAction
          label="Open fullscreen"
          onClick={() => setFull(true)}
          disabled={html === null}
        >
          <Maximize2Icon />
        </VisualAction>
      </div>
      {error !== null ? <div className="visual-error">{error}</div> : null}
      {html !== null && error === null ? <Frame html={html} title={path} /> : null}
      {html !== null && error === null ? (
        // The dialog reuses the same sandboxed frame: never a new tab or a blob: URL,
        // which would inherit the Cockpit's origin.
        <FullscreenDialog
          open={full}
          onClose={() => setFull(false)}
          title={`Mockup ${path}`}
          testId="artifact-fullscreen"
          bar={
            <>
              <span className="visual-kind">artifact</span>
              <span className="mono">{path}</span>
            </>
          }
        >
          <Frame html={html} title={`${path} (fullscreen)`} fill onEscape={() => setFull(false)} />
        </FullscreenDialog>
      ) : null}
    </div>
  )
}
