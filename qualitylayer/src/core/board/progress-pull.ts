// A part's pull request, read with the rest of its live facts and never saved with the card.

import type { BoardCard, BoardLive } from "./types.ts"

export type PartPull = { url: string; number: number | null; state: "open" | "merged" | "closed" }
export type PartLive = BoardLive & { pull?: PartPull }

export const pullOf = ({ live }: Pick<BoardCard, "live">): PartPull | undefined =>
  (live as PartLive | undefined)?.pull
