// What changed, with Undo (App Model artifact-feedback, "What changed"). When the agent's revision
// lands while the page is open, the parts that differ get a soft wash for six seconds and one chip at
// the canvas bottom says how many and the revision's own line (`ql:changed`). Show replays the
// marks; Undo writes back the page exactly as it was before that revision (the one the person saw,
// kept in history like any write), then reads Redo. There is no accept step: the agent's edit stands
// until the person undoes it. An artifact this App only reads has no Undo here.

import {
  CheckIcon,
  CircleAlertIcon,
  EyeIcon,
  RotateCcwIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { artifactMeta } from "../../core/artifact/format.ts"
import { withoutBridge } from "../../server/artifact-bridge.ts"
import type { ArtifactManager } from "./ArtifactManage.tsx"
import type { ArtifactPinOverlay, ArtifactSnapshotItem } from "./ArtifactPageFrame.tsx"
import { type ChangeBox, changedParts } from "./artifact-change-marks.ts"

/** A page as it reported itself, and the document in the frame that did. */
type Seen = { html: string; items: ArtifactSnapshotItem[]; document: string | undefined }

/** The page before this one still reports after the next one arrived: its words are its own. */
const speaksLate = (before: Seen | undefined, html: string, document: string | undefined) =>
  before !== undefined &&
  before.html !== html &&
  document !== undefined &&
  before.document === document

const WASH_MS = 6_500
const CHIP_MS = 20_000

type Chip = {
  count: number
  line: string | null
  boxes: ChangeBox[]
  undone: boolean
  /** The page before the agent's revision and the page it made: Undo and Redo write one back. */
  before: string
  after: string
}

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

export function useArtifactChanges({
  file,
  html,
  manager,
}: {
  file: string | null
  html: string | null
  manager?: ArtifactManager
}) {
  const seen = useRef(new Map<string, Seen>())
  const [chip, setChip] = useState<Chip | null>(null)
  const [washing, setWashing] = useState<ChangeBox[]>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const undoing = useRef<"undo" | "redo" | null>(null)
  const page = file ?? ""

  // Another page of a folder artifact: this page's chip and marks do not belong on it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page is what resets them
  useEffect(() => {
    setChip(null)
    setWashing([])
    setProblem(null)
    setBusy(false)
    undoing.current = null
  }, [page])

  const onSnapshot = useCallback(
    (items: ArtifactSnapshotItem[], document?: string) => {
      if (html === null) return
      let before = seen.current.get(page)
      // A page drawn before its artifact's details arrived was kept under no name: it is this one.
      if (!before && page !== "") {
        before = seen.current.get("")
        seen.current.delete("")
      }
      if (before && speaksLate(before, html, document)) {
        seen.current.set(page, { ...before, items })
        return
      }
      seen.current.set(page, { html, items, document })
      if (!before || before.html === html) return
      const boxes = changedParts(before.items, items)
      const step = undoing.current
      undoing.current = null
      setProblem(null)
      setBusy(false)
      // Undo and Redo bring back a page the person already saw: the chip turns, nothing washes, and
      // the line stays the one of the revision undone.
      if (step) {
        setWashing([])
        setChip((shown) => (shown ? { ...shown, undone: step === "undo" } : shown))
        return
      }
      const line = artifactMeta(html).changed
      // `artifact show --changed` writes its line as a second revision with nothing else changed: it
      // names the change already on the chip instead of replacing it.
      if (boxes.length === 0) {
        setChip((shown) =>
          shown && !shown.undone && shown.count > 0
            ? { ...shown, line: line ?? shown.line, after: withoutBridge(html) }
            : {
                count: 0,
                line,
                boxes: [],
                undone: false,
                before: withoutBridge(before.html),
                after: withoutBridge(html),
              },
        )
        return
      }
      // The pages as their file holds them, without the App's bridge, so Undo writes back nothing else.
      setChip({
        count: boxes.length,
        line,
        boxes,
        undone: false,
        before: withoutBridge(before.html),
        after: withoutBridge(html),
      })
      setWashing(boxes)
    },
    [html, page],
  )

  useEffect(() => {
    if (washing.length === 0) return
    const timer = setTimeout(() => setWashing([]), WASH_MS)
    return () => clearTimeout(timer)
  }, [washing])
  useEffect(() => {
    if (!chip || busy) return
    const timer = setTimeout(() => setChip(null), CHIP_MS)
    return () => clearTimeout(timer)
  }, [chip, busy])

  const pins = useMemo<ArtifactPinOverlay[]>(
    () => washing.map((box, index) => ({ num: index + 1, kind: "changed", ...box })),
    [washing],
  )
  const canUndo =
    manager !== undefined &&
    !manager.readOnly &&
    manager.file === file &&
    file !== null &&
    !manager.fixed &&
    Boolean(manager.api.artifactMutate && manager.api.artifactSource)

  const undo = async () => {
    if (!manager || busy || !chip) return
    const step = chip.undone ? "redo" : "undo"
    // The marks belong to the page being undone: none stay on the page written back.
    setWashing([])
    setBusy(true)
    setProblem(null)
    undoing.current = step
    try {
      // Busy until the page written back is drawn (onSnapshot), so a second click cannot race it.
      if (step === "undo") await writeBack(manager, chip.after, chip.before)
      else await writeBack(manager, chip.before, chip.after)
    } catch (cause) {
      undoing.current = null
      setBusy(false)
      setProblem(cause instanceof Error ? cause.message : "Could not undo.")
    }
  }

  return {
    pins,
    onSnapshot,
    chip: chip ? { ...chip, canUndo, busy, problem } : null,
    show: () => setWashing(chip?.boxes.slice() ?? []),
    undo: () => void undo(),
    dismiss: () => {
      setChip(null)
      setWashing([])
    },
  }
}

export function ArtifactChangeChip({
  chip,
  onShow,
  onUndo,
  onDismiss,
}: {
  chip: Chip & { canUndo: boolean; busy: boolean; problem: string | null }
  onShow: () => void
  onUndo: () => void
  onDismiss: () => void
}) {
  const count = chip.count === 1 ? "1 change" : `${chip.count} changes`
  const head = chip.undone ? "Undone" : chip.count > 0 ? count : "Updated"
  return (
    <div className="ac-chip" role="status" data-testid="artifact-change-chip">
      {chip.problem ? (
        <CircleAlertIcon size={14} aria-hidden="true" className="ac-problem-icon" />
      ) : chip.undone ? (
        <RotateCcwIcon size={14} aria-hidden="true" />
      ) : (
        <CheckIcon size={14} aria-hidden="true" />
      )}
      <b>{head}</b>
      {chip.problem ? (
        <span className="ac-line ac-problem" role="alert">
          {chip.problem}
        </span>
      ) : chip.line ? (
        <span className="ac-line" title={chip.line}>
          {chip.line}
        </span>
      ) : null}
      {chip.count > 0 && !chip.undone ? (
        <button type="button" className="q-btn quiet sm" onClick={onShow}>
          <EyeIcon size={13} aria-hidden="true" />
          Show
        </button>
      ) : null}
      {chip.canUndo ? (
        <button type="button" className="q-btn sm" disabled={chip.busy} onClick={onUndo}>
          {chip.undone ? (
            <RotateCwIcon size={13} aria-hidden="true" />
          ) : (
            <RotateCcwIcon size={13} aria-hidden="true" />
          )}
          {chip.undone ? "Redo" : "Undo"}
        </button>
      ) : null}
      <button type="button" className="ac-close" aria-label="Close" onClick={onDismiss}>
        <XIcon size={13} aria-hidden="true" />
      </button>
    </div>
  )
}
