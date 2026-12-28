// What the card knows of a page's link, and how that changes with what is done to it.

import type { ShareReason, ShareState } from "../../core/share/types.ts"
import { type FoundKey, foundKey, type NewLink, shareReason } from "../api-share.ts"
import { shareProblem } from "../share-words.ts"
import type { Choices } from "./share-choices.ts"

export type Known = {
  state: ShareState | null
  /** `state` is of the last look, so the person sees what would go along now. */
  seen: boolean
  /** Why the last look failed. */
  unread: string | null
  doing: "reading" | "making" | "deleting" | null
  problem: string | null
  reason: ShareReason | null
  /** It was not made: the page seems to hold a key. */
  found: FoundKey | null
  /** The person is making another link; the one there is waits behind the form. */
  renewing: boolean
  /** The link that was here is deleted; `slow`: its address still opened a moment ago. */
  deleted: "gone" | "slow" | null
  /** The names of links being deleted whose address may still open. */
  going: readonly string[]
  /** Other comments would have gone along than those shown: the new ones are to be looked at. */
  changedComments: boolean
}

export const NOTHING: Known = {
  ...{ state: null, seen: false, unread: null, doing: null, problem: null, reason: null },
  ...{ found: null, renewing: false, deleted: null, going: [], changedComments: false },
}
export const SAID_NOTHING = { problem: null, reason: null, found: null, deleted: null } as const

export const failure = (cause: unknown, late: string) => {
  const found = foundKey(cause)
  return {
    found,
    problem: found === null ? shareProblem(cause, late) : null,
    reason: shareReason(cause),
  }
}

export type Put = (change: Partial<Known> | ((was: Known) => Partial<Known>)) => void

/** Their address is closed: they leave the card, which says so where the last one stood. */
export const closedNow =
  (ids: readonly string[]) =>
  ({ going, deleted }: Known): Partial<Known> => {
    const left = going.filter((id) => !ids.includes(id))
    return { going: left, deleted: deleted === "slow" && left.length === 0 ? "gone" : deleted }
  }
export const goingWith = (id: string, gone: boolean) => (was: Known) => ({
  going: gone || was.going.includes(id) ? was.going : [...was.going, id],
})
/** The page's state once its own link, or an earlier one, is on its way out. */
export const withoutLink = (state: ShareState | null, own: boolean): ShareState | null =>
  state && (own ? { ...state, link: null } : { ...state, earlier: Math.max(0, state.earlier - 1) })

/** None goes along that was not shown; without comments there is nothing to name. */
export const markOf = (
  { state, seen }: Known,
  { comments }: Choices,
): Pick<NewLink, "commentsMark"> =>
  comments && seen && state ? { commentsMark: state.commentsMark } : {}

/** Nothing goes along unseen. */
export const sightOf = ({ state, seen, unread, renewing }: Known, { comments }: Choices) => ({
  /** What would go along, once the person can see it. */
  preview: seen ? state : null,
  /** The comments are shown, or stay here. */
  ready: seen || (unread !== null && !comments),
  /** The person has to say how to go on. */
  asks: unread !== null && comments,
  /** The link to show, unless the person is making another one. */
  link: renewing ? null : (state?.link ?? null),
  /** The link that is there while the person makes another one. */
  old: renewing ? (state?.link ?? null) : null,
})
