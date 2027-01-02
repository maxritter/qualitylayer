import { AGENT_NAMES, isNativeAgent } from "../agents/ids.ts"
import { pullOf } from "./progress-pull.ts"
import type { BoardCard, BoardState } from "./types.ts"

export const agentName = (agent: string) => (isNativeAgent(agent) ? AGENT_NAMES[agent] : agent)

export function dependency(board: BoardState, id?: string) {
  return id ? board.cards.find((card) => card.id === id) : undefined
}

export function cardMachine(card: Pick<BoardCard, "machine" | "remote">): string | undefined {
  return card.remote?.machine ?? card.machine
}

/** A part of a large change builds in a copy of its own, or another repository. */
const apart = ({ partOf, repository }: BoardCard) => (partOf ?? repository) !== undefined

const together = (card: BoardCard, parent: BoardCard) =>
  (cardMachine(parent) ?? "local") === (cardMachine(card) ?? "local")

/** The name of a repository, from its project id or as the part says it. */
export const repositoryName = (repository: string) => repository.replace(/-[0-9a-f]{12}$/, "")

/** Both build in one repository here, so a part starts from the commit of what it waits for, merged or not. */
export function fromCommit(board: BoardState, part: BoardCard, parent: BoardCard): boolean {
  const projectOf = (card?: BoardCard) => card?.task?.split("~")[0] ?? ""
  const there = projectOf(parent)
  const own = part.repository ?? projectOf(dependency(board, part.partOf))
  return together(part, parent) && there !== "" && [there, repositoryName(there)].includes(own)
}

/** Nothing of it is still on its way: it landed, or it changed nothing that could. */
const settled = ({ landed, remote, change }: BoardCard) =>
  landed === true || remote?.landed === true || change === "none"

/** One commit has to hold all a part waits for: the last of them, built on the others, or a merge of them. */
function holdsAll(board: BoardState, { dependsOn = [] }: BoardCard, parent: BoardCard) {
  return dependsOn.every((id) => {
    const other = dependency(board, id)
    if (other === undefined || other === parent || settled(other)) return true
    return parent.dependsOn?.includes(id) || other.dependsOn?.includes(parent.id)
  })
}

/** Whether what shipped is where the card starts from. */
function there(board: BoardState, card: BoardCard, parent: BoardCard): boolean {
  if (card.task !== undefined || (together(card, parent) && !apart(card))) return true
  if (settled(parent)) return true
  const committed = parent.change !== "uncommitted" && fromCommit(board, card, parent)
  return committed && holdsAll(board, card, parent)
}

/** The parts that cannot start before this approved one is a commit: its pull request is the person's next step. */
export function heldUp(cards: readonly BoardCard[], part: BoardCard): BoardCard[] {
  if (part.state !== "shipped" || part.change !== "uncommitted") return []
  return cards.filter((card) => {
    const waits = card.state === "idea" || card.state === "scheduled"
    return waits && counts(card) && card.partOf === part.partOf && card.dependsOn?.includes(part.id)
  })
}

/** A card that waits for the person; an approved part does by its pull request, one to create or one that asks. */
export function asksPerson(cards: readonly BoardCard[], card: BoardCard): boolean {
  if (card.dropped !== undefined && !counts(card)) return false
  if (card.state === "needs-you" || card.state === "failed") return true
  if (card.state !== "shipped" || card.partOf === undefined) return false
  return pullOf(card)?.asks !== undefined || heldUp(cards, card).length > 0
}

/** How many of a large change's parts shipped. One that holds up another is the person's move first. */
export function shippedOf(cards: readonly BoardCard[]) {
  const counted = cards.filter(counts)
  const shipped = counted.filter((card) => card.state === "shipped" && !heldUp(cards, card).length)
  return { shipped: shipped.length, of: counted.length }
}

/** Whether the large change still counts this part: one put away or dropped is over, unless it shipped. */
export const counts = ({ state, dropped }: BoardCard) =>
  state === "shipped" || (state !== "archived" && dropped === undefined)

/** Two labels are the same whatever their case. */
export const hasLabel = ({ label }: Pick<BoardCard, "label">, wanted: string) =>
  label?.toLowerCase() === wanted.trim().toLowerCase()

/** True while one of the cards has not shipped. */
export function blocked(board: BoardState, ids: readonly string[] = []) {
  return ids.some((id) => dependency(board, id)?.state !== "shipped")
}

/** The cards one still waits for: those to ship, else those not yet where it starts from. */
export function unmet(board: BoardState, card: BoardCard): string[] {
  return (card.dependsOn ?? []).filter((id) => {
    const parent = dependency(board, id)
    return parent?.state !== "shipped" || !there(board, card, parent)
  })
}

/** What each idea or queued start waits for, by its own ID. */
export function waitingFor(board: BoardState): Map<string, string> {
  const waits = new Map<string, string>()
  for (const card of board.cards) {
    if (card.state !== "idea" && card.state !== "scheduled") continue
    const ids = unmet(board, card)
    if (ids.length) waits.set(card.id, ids.join(", "))
  }
  return waits
}

const titleWords = (title: string) => new Set(title.toLowerCase().match(/[\p{L}\p{N}]+/gu))

/** The ideas not started yet whose title says nearly the same: three in four words are shared. */
export function similarIdeas(board: BoardState, card: BoardCard): BoardCard[] {
  const words = titleWords(card.title)
  return board.cards.filter((other) => {
    if (other.id === card.id || (other.state !== "idea" && other.state !== "scheduled"))
      return false
    const others = titleWords(other.title)
    const shared = [...words].filter((word) => others.has(word)).length
    return shared > 0 && (2 * shared) / (words.size + others.size) >= 0.75
  })
}

export function matchingCards(
  board: BoardState,
  search: string,
  filter: string,
  includeArchived = false,
) {
  const match = search.trim().toLowerCase()
  return board.cards.filter((card) => {
    if (card.state === "archived" && !includeArchived && filter !== "archived") return false
    const targetMachine = cardMachine(card)
    const text = [
      card.id,
      card.title,
      card.label,
      card.agent,
      agentName(card.agent),
      card.status,
      targetMachine,
      card.remote?.branch ?? card.branch,
      ...card.context.flatMap(({ text, source, ref }) => [text, source, ref]),
    ]
      .join(" ")
      .toLowerCase()
    if (!text.includes(match)) return false
    switch (filter) {
      case "all":
        return true
      case "archived":
        return card.state === "archived"
      case "needs-you":
        return asksPerson(board.cards, card)
      case "blocked":
        return unmet(board, card).length > 0
      case "high":
        return card.priority === "high"
      default:
        if (filter === "machine:local") return targetMachine === undefined
        if (filter.startsWith("machine:")) return targetMachine === filter.slice(8)
        if (filter.startsWith("label:")) return hasLabel(card, filter.slice(6))
        return card.agent === filter
    }
  })
}
