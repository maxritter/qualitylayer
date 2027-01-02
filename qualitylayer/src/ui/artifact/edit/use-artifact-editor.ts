// Edit on an artifact: the same tools and the same way to the source as on a stop's page. The viewer
// holds what the person made of the page, so their own save is on the screen at once and the frame is
// loaded again only where it does not show it yet.

import { type RefObject, useCallback, useRef, useState } from "react"
import type { ArtifactManager } from "../artifact-manager.ts"
import type { PageMade } from "./page-edit-queue.ts"
import {
  type PageEditorOptions as Options,
  type PageEditor,
  usePageEditor,
} from "./use-page-editor.ts"

/** Enough of the person's own versions for a read that was on its way while they went on typing. */
const OWN_KEPT = 20

type Held = {
  /** Which page it is. */
  of: string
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
  /** How many of the person's changes are on their way to the source. */
  sending: number
}
const NOTHING = { html: null, drawn: null, due: [] }

/** Another version was read: the person's own on its way back, or one that takes its place. */
function readAgain(held: Held, read: string | null): Held {
  const at = read === null ? -1 : held.due.indexOf(read)
  if (at >= 0) return { ...held, read, due: read === held.html ? [] : held.due.slice(at + 1) }
  // The frame was loaded with this very page, and what was typed in it since is still there.
  const stale = held.drawn !== null && held.drawn === read
  return { ...held, ...NOTHING, read, n: stale ? held.n + 1 : held.n }
}

/**
 * A page read again is absent until it is back: the one on the screen stays, unless it cannot be read. One
 * read while a change of the person's is on its way may hold that change already: only the answer tells it
 * from somebody else's version, and until then nothing takes the words being typed away.
 */
function useHeldPage(of: string, given: string | null, failed: boolean, still: boolean) {
  const own = useRef<string[]>([])
  const isOwn = useCallback((html: string) => own.current.includes(html), [])
  const [held, setHeld] = useState<Held>({ of, read: given, ...NOTHING, n: 0, sending: 0 })
  const same = held.of === of
  // While the person writes a comment or edits, somebody else's page only says that it is there.
  const foreign =
    given !== null && ![held.read, held.html, ...held.due, ...own.current].includes(given)
  const waiting = same && still && foreign && held.read !== null ? given : null
  const stays = given === null ? !failed : held.sending > 0 || waiting !== null
  const read = same && stays ? held.read : given
  if (!same) setHeld({ ...NOTHING, of, read, n: held.n, sending: 0 })
  else if (held.read !== read) setHeld(readAgain(held, read))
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
  const sent = useCallback(
    (by: 1 | -1) =>
      setHeld((was) => (was.of === of ? { ...was, sending: Math.max(0, was.sending + by) } : was)),
    [of],
  )
  const show = () => setHeld((was) => readAgain(was, given))
  return {
    ...{ html: held.html ?? read, drawn: held.drawn ?? read, n: held.n, adopt, isOwn, sent },
    ...{ waiting, show },
  }
}

const NOWHERE = { scope: "task" as const, id: "" }

export function useArtifactEditor({
  manager,
  html,
  failed = false,
  can,
  still,
  tellRef,
  ...told
}: Pick<Options, "commentsOnly" | "comments" | "deliver"> & {
  manager: ArtifactManager | undefined
  /** The page as it was read; null while it is read, and where it cannot be. */
  html: string | null
  /** It could not be read. */
  failed?: boolean
  can: boolean
  /** The person writes: another version waits until they ask for it. */
  still: boolean
  tellRef: RefObject<((data: Record<string, unknown>) => void) | null>
}) {
  const { where = NOWHERE, file = null } = manager ?? {}
  const of = `${where.scope}:${where.id}:${file ?? ""}`
  const page = useHeldPage(of, html, failed, still)
  // Edit may be chosen while its page is still read: that page is on its way, not gone.
  const chosenFor = useRef<string | null>(null)
  const coming = !failed && chosenFor.current === of
  const tell = useCallback((data: Record<string, unknown>) => tellRef.current?.(data), [tellRef])
  const latest = useRef(manager)
  latest.current = manager
  const { adopt, sent } = page
  const onPage = useCallback(
    (next: string, { redraw }: PageMade) => {
      adopt(next, redraw)
      const at = latest.current
      at?.onChanged(at.file)
    },
    [adopt],
  )
  const editor = usePageEditor({
    where,
    file,
    html: page.html,
    can: can && (page.html !== null || coming),
    tell,
    onSend: () => sent(1),
    onAnswered: () => sent(-1),
    onPage,
    ...told,
  })
  const start = () => {
    chosenFor.current = of
    editor.start()
  }
  const offered: PageEditor | null = can || editor.on ? { ...editor, start } : null
  return { editor: offered, page }
}
