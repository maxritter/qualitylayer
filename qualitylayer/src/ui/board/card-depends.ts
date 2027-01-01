import type { BoardCard } from "../../core/board/types.ts"

function wouldCycle(cards: BoardCard[], cardId: string | undefined, candidateId: string) {
  if (!cardId) return false
  const seen = new Set<string>()
  const leadsBack = (id: string): boolean => {
    if (id === cardId) return true
    if (seen.has(id)) return false
    seen.add(id)
    return cards.find((entry) => entry.id === id)?.dependsOn?.some(leadsBack) ?? false
  }
  return leadsBack(candidateId)
}

/** The cards this one may wait for in one field; the one chosen there always stays listed. */
export function dependencyChoices(
  cards: BoardCard[],
  cardId: string | undefined,
  chosen: string,
  elsewhere: readonly string[] = [],
) {
  return cards.filter((entry) => {
    if (entry.id === cardId || elsewhere.includes(entry.id)) return false
    if (entry.id === chosen) return true
    if (entry.state === "archived" || entry.state === "shipped") return false
    return !wouldCycle(cards, cardId, entry.id)
  })
}
