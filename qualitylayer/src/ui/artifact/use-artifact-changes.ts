// What changed, with Undo (App Model artifact-feedback, "What changed"). When the agent's revision
// lands while the page is open, the parts that differ get a soft wash for six seconds and one chip at
// the canvas bottom says how many and the revision's own line (`ql:changed`). Show replays the
// marks; Undo writes back the page exactly as it was before that revision (the one the person saw,
// kept in history like any write), then reads Redo. There is no accept step: the agent's edit stands
// until the person undoes it. An artifact this App only reads has no Undo here. A version the person made
// by hand is no news to them: it is only what the agent's next one is compared with.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { artifactMeta } from "../../core/artifact/format.ts"
import { withoutBridge } from "../../server/artifact-bridge.ts"
import type { ArtifactPinOverlay, ArtifactSnapshotItem } from "./ArtifactPageFrame.tsx"
import { type ChangeBox, changedParts } from "./artifact-change-marks.ts"
import type { ArtifactManager } from "./artifact-manager.ts"

/** A page as it reported itself, and the document in the frame that did. */
type Seen = { html: string; items: ArtifactSnapshotItem[]; document: string | undefined }

/** The page before this one still reports after the next one arrived: its words are its own. */
const speaksLate = (before: Seen, html: string, document: string | undefined) =>
  before.html !== html && document !== undefined && before.document === document

const WASH_MS = 6_500
const CHIP_MS = 20_000

export type ChangeChip = {
  count: number
  line: string | null
  boxes: ChangeBox[]
  undone: boolean
  /** The page before the agent's revision and the page it made: Undo and Redo write one back. */
  before: string
  after: string
}
export type ShownChip = ChangeChip & { canUndo: boolean; busy: boolean; problem: string | null }

/**
 * Writes `html` back over the page, provided the page is still `shown` (the agent did not edit it
 * again meanwhile). The write is kept in the artifact's history like any other.
 */
export async function writeBack(manager: ArtifactManager, shown: string, html: string) {
  const { api, where, file } = manager
  if (!api.artifactSource || !api.artifactMutate) throw new Error("Nothing to undo here.")
  const source = await api.artifactSource(where, file)
  if (typeof source.html === "string" && source.html !== shown)
    throw new Error("The page changed again. Nothing was undone.")
  await api.artifactMutate(where, file, { action: "write", html, expected: source.revision })
  manager.onChanged(file)
}

/** The chip for a revision that landed: the parts that differ, or only its line where none does. */
function chipFor(before: Seen, html: string, boxes: ChangeBox[], shown: ChangeChip | null) {
  // The pages as their file holds them, without the App's bridge, so Undo writes back nothing else.
  const [line, after] = [artifactMeta(html).changed, withoutBridge(html)]
  // `artifact show --changed` writes its line as a second revision with nothing else changed: it
  // names the change already on the chip instead of replacing it.
  if (boxes.length === 0 && shown !== null && !shown.undone && shown.count > 0)
    return { ...shown, line: line ?? shown.line, after }
  const undo = { undone: false, before: withoutBridge(before.html), after }
  return { count: boxes.length, line, boxes, ...undo }
}

/** Sets the value back to `empty` once `ms` passed without another one. */
function useExpiry(active: boolean, ms: number, expire: () => void, watched: unknown) {
  const latest = useRef(expire)
  latest.current = expire
  // biome-ignore lint/correctness/useExhaustiveDependencies: another value starts the time again
  useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => latest.current(), ms)
    return () => clearTimeout(timer)
  }, [active, ms, watched])
}

/** The pages seen so far, by their file: what a new one is compared with. */
function useSeen() {
  const seen = useRef(new Map<string, Seen>())
  const compare = useCallback((page: string, now: Seen): Seen | null => {
    const pages = seen.current
    // A page drawn before its artifact's details arrived was kept under no name: it is this one.
    const before = pages.get(page) ?? pages.get("")
    pages.delete("")
    if (before && speaksLate(before, now.html, now.document)) {
      pages.set(page, { ...before, items: now.items })
      return null
    }
    pages.set(page, now)
    return before === undefined || before.html === now.html ? null : before
  }, [])
  /** The page seen is the person's version from now on, whenever its frame reports next. */
  const typed = useCallback((page: string, html: string) => {
    const before = seen.current.get(page)
    if (before) seen.current.set(page, { ...before, html })
  }, [])
  return { compare, typed }
}

function canUndoOf(manager: ArtifactManager | undefined, file: string | null): boolean {
  if (manager === undefined || file === null || manager.file !== file) return false
  if (manager.readOnly || manager.fixed) return false
  return Boolean(manager.api.artifactMutate && manager.api.artifactSource)
}

const NO_BOXES: ChangeBox[] = []

/** What stands on the page of the last revision: its chip, the marks, and an Undo on its way. */
function useMarks(page: string) {
  const [chip, setChip] = useState<ChangeChip | null>(null)
  const [washing, setWashing] = useState<ChangeBox[]>(NO_BOXES)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const undoing = useRef<"undo" | "redo" | null>(null)
  const settle = useCallback((why: string | null = null) => {
    undoing.current = null
    setProblem(why)
    setBusy(false)
  }, [])
  const dismiss = useCallback(() => {
    setChip(null)
    setWashing(NO_BOXES)
  }, [])
  const begin = (step: "undo" | "redo") => {
    // The marks belong to the page being undone: none stay on the page written back.
    setWashing(NO_BOXES)
    setBusy(true)
    setProblem(null)
    undoing.current = step
  }
  // Another page of a folder artifact: this page's chip and marks do not belong on it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page is what resets them
  useEffect(() => {
    dismiss()
    settle()
  }, [page])
  useExpiry(washing.length > 0, WASH_MS, () => setWashing(NO_BOXES), washing)
  useExpiry(chip !== null && !busy, CHIP_MS, () => setChip(null), chip)
  return { chip, setChip, washing, setWashing, busy, problem, undoing, settle, dismiss, begin }
}

type Marks = ReturnType<typeof useMarks>

async function undoOrRedo(marks: Marks, manager: ArtifactManager | undefined) {
  const { chip, busy, begin, settle } = marks
  if (!manager || busy || !chip) return
  const [from, to] = chip.undone ? [chip.before, chip.after] : [chip.after, chip.before]
  begin(chip.undone ? "redo" : "undo")
  try {
    // Busy until the page written back is drawn (onSnapshot), so a second click cannot race it.
    await writeBack(manager, from, to)
  } catch (cause) {
    settle(cause instanceof Error ? cause.message : "Could not undo.")
  }
}

export function useArtifactChanges({
  file,
  html,
  manager,
  isOwn,
}: {
  file: string | null
  html: string | null
  manager?: ArtifactManager
  /** Whether the person made this version of the page by hand. */
  isOwn?: (html: string) => boolean
}) {
  const page = file ?? ""
  const { compare, typed } = useSeen()
  const marks = useMarks(page)
  const { chip, washing, setChip, setWashing, undoing, settle } = marks

  // An Undo that brings a version of theirs back is told by its own snapshot.
  useEffect(() => {
    if (html !== null && undoing.current === null && isOwn?.(html)) typed(page, html)
  }, [html, page, isOwn, typed, undoing])

  const onSnapshot = useCallback(
    (items: ArtifactSnapshotItem[], document?: string) => {
      const before = html === null ? null : compare(page, { html, items, document })
      if (before === null || html === null) return
      const step = undoing.current
      settle()
      // Undo and Redo bring back a page the person already saw: the chip turns, nothing washes, and
      // the line stays the one of the revision undone.
      if (step !== null) {
        setWashing(NO_BOXES)
        setChip((shown) => shown && { ...shown, undone: step === "undo" })
        return
      }
      const boxes = changedParts(before.items, items)
      setChip((shown) => chipFor(before, html, boxes, shown))
      if (boxes.length > 0) setWashing(boxes)
    },
    [html, page, compare, settle, setChip, setWashing, undoing],
  )

  const pins = useMemo<ArtifactPinOverlay[]>(
    () => washing.map((box, index) => ({ num: index + 1, kind: "changed", ...box })),
    [washing],
  )
  const { busy, problem } = marks
  const shown: ShownChip | null = chip && {
    ...chip,
    canUndo: canUndoOf(manager, file),
    busy,
    problem,
  }
  return {
    pins,
    onSnapshot,
    chip: shown,
    show: () => setWashing(chip?.boxes.slice() ?? NO_BOXES),
    undo: () => void undoOrRedo(marks, manager),
    dismiss: marks.dismiss,
  }
}
