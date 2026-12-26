// Edit on an artifact: the same tools and the same way to the source as on a stop's page. The viewer
// holds what the person made of the page, so their own save is on the screen at once and the frame is
// loaded again only where it does not show it yet.

import { type RefObject, useCallback, useRef, useState } from "react"
import type { ArtifactManager } from "../ArtifactManage.tsx"
import { type PageEditor, usePageEditor } from "./use-page-editor.ts"

/** Enough of the person's own versions for a read that was on its way while they went on typing. */
const OWN_KEPT = 20

type Held = {
  /** The page as it was read when the person began to change it. */
  read: string | null
  /** The page now; null while it is the one that was read. */
  html: string | null
  /** What the frame was loaded with. */
  drawn: string | null
  /** Another number loads the frame anew. */
  n: number
  /** The person's own versions that were not read back yet. */
  due: readonly string[]
}
const NOTHING = { html: null, drawn: null, due: [] }

/** Another version was read: the person's own on its way back, or one that takes its place. */
function readAgain(held: Held, read: string | null): Held {
  const at = read === null ? -1 : held.due.indexOf(read)
  if (at >= 0) return { ...held, read, due: read === held.html ? [] : held.due.slice(at + 1) }
  // The frame was loaded with this very page, and what was typed in it since is still there.
  const stale = held.drawn !== null && held.drawn === read
  return { ...NOTHING, read, n: stale ? held.n + 1 : held.n }
}

function useHeldPage(read: string | null) {
  const own = useRef<string[]>([])
  const isOwn = useCallback((html: string) => own.current.includes(html), [])
  const [held, setHeld] = useState<Held>({ read, ...NOTHING, n: 0 })
  if (held.read !== read) setHeld(readAgain(held, read))
  const adopt = useCallback((html: string, redraw: boolean) => {
    own.current = [...own.current, html].slice(-OWN_KEPT)
    setHeld((was) => ({
      ...was,
      html,
      drawn: redraw ? html : (was.drawn ?? was.read),
      n: redraw ? was.n + 1 : was.n,
      due: [...was.due, html].slice(-OWN_KEPT),
    }))
  }, [])
  return { html: held.html ?? read, drawn: held.drawn ?? read, n: held.n, adopt, isOwn }
}

const NOWHERE = { scope: "task" as const, id: "" }

export function useArtifactEditor({
  manager,
  html,
  can,
  tellRef,
}: {
  manager: ArtifactManager | undefined
  /** The page as it was read. */
  html: string | null
  can: boolean
  tellRef: RefObject<((data: Record<string, unknown>) => void) | null>
}) {
  const page = useHeldPage(html)
  const tell = useCallback((data: Record<string, unknown>) => tellRef.current?.(data), [tellRef])
  const latest = useRef(manager)
  latest.current = manager
  const { adopt } = page
  const onPage = useCallback(
    (next: string, redraw: boolean) => {
      adopt(next, redraw)
      const at = latest.current
      at?.onChanged(at.file)
    },
    [adopt],
  )
  const editor = usePageEditor({
    where: manager?.where ?? NOWHERE,
    file: manager?.file ?? null,
    html: page.html,
    can: can && page.html !== null,
    tell,
    onPage,
  })
  const offered: PageEditor | null = can || editor.on ? editor : null
  return { editor: offered, page }
}
