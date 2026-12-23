import { useEffect, useState } from "react"
import type { BoardCard, BoardContext } from "../../core/board/types.ts"
import {
  type CardDraft,
  cardFingerprint,
  type DialogBoard,
  draftOf,
  isEdited,
  newDraft,
} from "./card-draft.ts"

/** The person's edits, and whether the saved card moved on underneath them. */
export function useCardDraft(
  card: BoardCard | undefined,
  board: DialogBoard,
  initialContext: BoardContext[] = [],
) {
  const saved = card ? draftOf(card) : newDraft(board, initialContext)
  const [draft, setDraft] = useState<CardDraft>(saved)
  const [revision, setRevision] = useState(board.revision)
  const [baseline, setBaseline] = useState(() => cardFingerprint(card))
  const [externallyChanged, setExternallyChanged] = useState(false)
  // Keep revision synchronized when unrelated cards update in the background.
  const currentFingerprint = cardFingerprint(card)
  useEffect(() => {
    if (currentFingerprint === baseline) {
      setRevision(board.revision)
      setExternallyChanged(false)
    } else if (card) {
      setExternallyChanged(true)
    }
  }, [board.revision, currentFingerprint, baseline, card])
  function loadLatest() {
    if (!card) return
    setDraft(draftOf(card))
    setRevision(board.revision)
    setBaseline(cardFingerprint(card))
    setExternallyChanged(false)
  }
  return {
    draft,
    edit: (change: Partial<CardDraft>) => setDraft((now) => ({ ...now, ...change })),
    edited: isEdited(draft, saved, !card),
    revision,
    externallyChanged,
    loadLatest,
  }
}
