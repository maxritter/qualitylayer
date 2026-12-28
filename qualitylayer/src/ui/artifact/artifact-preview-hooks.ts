import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { Artifact } from "../../core/artifact/format.ts"
import type { PreviewCache } from "./preview-cache.ts"

/** The element the page scrolls in: the App's marked scroll root, else the nearest scrolling ancestor. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  const marked = el.closest<HTMLElement>("[data-scroll-root]")
  if (marked !== null) return marked
  for (let parent = el.parentElement; parent !== null; parent = parent.parentElement) {
    const overflow = getComputedStyle(parent).overflowY
    if (overflow === "auto" || overflow === "scroll") return parent
  }
  return null
}

/** Within one screen of the scroller's visible part, above or below. */
function nearNow(el: HTMLElement, root: HTMLElement | null): boolean {
  const box = el.getBoundingClientRect()
  const view = root?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight }
  const reach = root?.clientHeight || window.innerHeight
  return box.bottom >= view.top - reach && box.top <= view.bottom + reach
}

/**
 * Whether the element is within a screen of the viewport. A preview holds its page and draws its
 * frame only near it, so a Plan with many artifacts keeps the few in view and lets the rest go
 * (their boxes keep their height). The first answer is measured at once, so nothing waits for the
 * observer's first report.
 */
export function useNearViewport(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (el === null) return
    const root = scrollParent(el)
    const set = setNear
    set(nearNow(el, root))
    if (typeof IntersectionObserver === "undefined") {
      set(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1]
        if (last !== undefined) set(last.isIntersecting)
      },
      { root, rootMargin: "100% 0px" },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return near
}

export function useViewportRoom(viewport: RefObject<HTMLDivElement | null>): number {
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const el = viewport.current
    if (el === null) return
    // Out of sight it has no width: what stands in it stays as it is, with what was typed there.
    const measure = () => {
      if (el.clientWidth > 0) setRoom(el.clientWidth)
    }
    measure()
    window.addEventListener("resize", measure)
    if (typeof ResizeObserver === "undefined")
      return () => window.removeEventListener("resize", measure)
    const watcher = new ResizeObserver(measure)
    watcher.observe(el)
    return () => {
      window.removeEventListener("resize", measure)
      watcher.disconnect()
    }
  }, [viewport])
  return room
}

export type LoadedHtml = {
  file: string
  identity: string
  at: number
  text: string
  scope: ((name: string) => Promise<string>) | undefined
}

type CheckedState = {
  file: string
  identity: string
  signal: string
  listed: boolean
  scope: ((name: string) => Promise<string>) | undefined
}

function sameTarget(
  cur: { file: string; identity: string; scope: LoadedHtml["scope"] } | null,
  file: string,
  identity: string,
  scope: LoadedHtml["scope"],
): boolean {
  return cur !== null && cur.file === file && cur.identity === identity && cur.scope === scope
}

function tryReuseCheckedPage(args: {
  was: CheckedState | null
  held: LoadedHtml | null
  file: string
  identity: string
  scope: LoadedHtml["scope"]
  signal: string
  listed: boolean
  updated: number
  cache: PreviewCache | undefined
  checked: RefObject<CheckedState | null>
  setHtml: (next: LoadedHtml) => void
}): boolean {
  const { was, held, file, identity, scope, signal, listed, updated, cache, checked, setHtml } =
    args
  if (!sameTarget(was, file, identity, scope)) return false
  if (was !== null && was.signal !== signal && (was.listed || !listed)) return false
  checked.current = { file, identity, signal, listed, scope }
  if (sameTarget(held, file, identity, scope)) return true
  const page = cache?.read(file)
  if (!page) return false
  setHtml({ file, identity, at: updated, text: page.text, scope })
  return true
}

function useLeaveViewportReset(
  near: boolean,
  expanded: boolean,
  onLeave: () => void,
  clearHtml: () => void,
) {
  const wasNear = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the preview leaving the viewport lets its page go
  useEffect(() => {
    if (near) {
      wasNear.current = true
      return
    }
    if (!wasNear.current) return
    wasNear.current = false
    onLeave()
    if (!expanded) clearHtml()
  }, [near])
}

function startPreviewFetch(args: {
  read: (file: string) => Promise<string>
  file: string
  identity: string
  scope: LoadedHtml["scope"]
  signal: string
  listed: boolean
  updated: number
  checked: RefObject<CheckedState | null>
  setHtml: (updater: (cur: LoadedHtml | null) => LoadedHtml | null) => void
  setError: (next: string | null) => void
}): () => void {
  const { read, file, identity, scope, signal, listed, updated, checked, setHtml, setError } = args
  let live = true
  setError(null)
  read(file)
    .then((text) => {
      if (!live) return
      checked.current = { file, identity, signal, listed, scope }
      setHtml((cur) =>
        sameTarget(cur, file, identity, scope) && cur?.text === text
          ? cur
          : { file, identity, at: updated, text, scope },
      )
    })
    .catch((cause: Error) => {
      if (!live) return
      checked.current = null
      setError(cause.message)
    })
  return () => {
    live = false
  }
}

export function usePreviewPageLoad(args: {
  near: boolean
  expanded: boolean
  file: string
  identity: string
  scope: LoadedHtml["scope"]
  artifact: Artifact | null
  hostVersion: number | undefined
  cache: PreviewCache | undefined
  loader: ((file: string) => Promise<string>) | null
  onLeaveViewport: () => void
}) {
  const {
    near,
    expanded,
    file,
    identity,
    scope,
    artifact,
    hostVersion,
    cache,
    loader,
    onLeaveViewport,
  } = args
  const warm = useRef(cache?.read(file))
  const [html, setHtml] = useState<LoadedHtml | null>(() =>
    warm.current ? { file, identity, at: 0, text: warm.current.text, scope } : null,
  )
  const [error, setError] = useState<string | null>(null)
  const updated = artifact?.updated ?? 0
  const loaderRef = useRef(loader)
  loaderRef.current = loader
  const signal =
    artifact !== null ? `${updated}:${artifact.revision ?? ""}` : `v${hostVersion ?? ""}`
  const checked = useRef<CheckedState | null>(null)
  const held = useRef(html)
  held.current = html

  // biome-ignore lint/correctness/useExhaustiveDependencies: dependency-only edits invalidate the packed preview even when its newest timestamp is unchanged
  useEffect(() => {
    const read = loaderRef.current
    if (read === null || !near) return
    const listed = artifact !== null
    const reused = tryReuseCheckedPage({
      was: checked.current,
      held: held.current,
      file,
      identity,
      scope,
      signal,
      listed,
      updated,
      cache,
      checked,
      setHtml,
    })
    if (reused) return
    return startPreviewFetch({
      read,
      file,
      identity,
      scope,
      signal,
      listed,
      updated,
      checked,
      setHtml,
      setError,
    })
  }, [
    near,
    file,
    identity,
    scope,
    updated,
    artifact?.revision,
    artifact === null ? hostVersion : 0,
  ])

  useLeaveViewportReset(near, expanded, onLeaveViewport, () => setHtml(null))

  const currentHtml = sameTarget(html, file, identity, scope) ? html : null
  return { currentHtml, error, warmLayout: warm.current?.layout }
}
