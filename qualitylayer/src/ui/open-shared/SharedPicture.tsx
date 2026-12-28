// The page somebody shared, whole or as a small picture. Both run in the closed frame every artifact
// runs in; in the small one no script of the page runs at all.

import { type RefObject, useEffect, useRef, useState } from "react"
import { useArtifactTheme } from "../artifact/artifact-page-hooks.ts"
import { Frame } from "../reader/ArtifactFrame.tsx"
import { FullscreenDialog } from "../reader/VisualParts.tsx"
import { drawsWithoutScript, inAppTheme, inTheme } from "./shared-look.ts"

export type PageLook = {
  html: string | null
  /** It could not be read; the button tries again. */
  failed: boolean
  read: () => void
}

/** A page as `fetch` gives it, read at once where it is shown small, else on the first press. */
export function usePageLook(fetch: () => Promise<string>, now: boolean): PageLook {
  const latest = useRef(fetch)
  latest.current = fetch
  const [html, setHtml] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [asked, ask] = useState(now ? 1 : 0)
  useEffect(() => {
    if (asked === 0) return
    let wanted = true
    setFailed(false)
    latest.current().then(
      (text) => (wanted ? setHtml(text) : undefined),
      () => (wanted ? setFailed(true) : undefined),
    )
    return () => {
      wanted = false
    }
  }, [asked])
  return { html, failed, read: () => ask((times) => times + 1) }
}

const DRAWN = 760
const SHOWN = 224

export function SharedPicture({
  html,
  title,
  onOpen,
}: {
  html: string | null
  title: string
  onOpen: () => void
}) {
  const [theme] = useArtifactTheme()
  // While it is read its place is kept; a page only its own script draws has no picture.
  if (html !== null && !drawsWithoutScript(html)) return null
  return (
    <button
      type="button"
      className="os-picture"
      aria-label={`See ${title}`}
      title="See the page"
      onClick={onOpen}
    >
      {html === null ? null : (
        <span
          className="os-picture-page"
          aria-hidden="true"
          inert
          style={{ width: DRAWN, transform: `scale(${SHOWN / DRAWN})` }}
        >
          <Frame key={theme} html={inTheme(html, theme)} title={title} fill inert />
        </span>
      )}
    </button>
  )
}

export function WholePage({
  html,
  title,
  open,
  opener,
  onClose,
}: {
  html: string | null
  title: string
  open: boolean
  opener: RefObject<HTMLButtonElement | null>
  onClose: () => void
}) {
  const [theme] = useArtifactTheme()
  return (
    <FullscreenDialog
      open={open && html !== null}
      title={title}
      bar={<strong>{title}</strong>}
      returnFocus={opener}
      onClose={onClose}
    >
      {html === null ? null : (
        <Frame html={inAppTheme(html, theme)} title={title} fill onEscape={onClose} />
      )}
    </FullscreenDialog>
  )
}
