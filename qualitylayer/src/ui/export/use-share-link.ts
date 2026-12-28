// The link of one page: read when the card opens, made and deleted when the person says so. It lives
// with the card's button, so what is under way goes on when the card closes and is there when it opens.

import { type RefObject, useEffect, useRef, useState } from "react"
import { linkId } from "../../core/share/link.ts"
import { type SharePlace, shareApi, shareReason } from "../api-share.ts"
import { useClosing } from "../settings/sharing/closing.ts"
import { shareProblem } from "../share-words.ts"
import { DELETED_LATE, removeAll, type Told, withoutOld } from "./remove-links.ts"
import { asked, forNext, useChoices } from "./share-choices.ts"
import {
  closedNow,
  failure,
  goingWith,
  type Known,
  markOf,
  NOTHING,
  type Put,
  SAID_NOTHING,
  sightOf,
  withoutLink,
} from "./share-link-state.ts"
import { linksChanged } from "./share-record.ts"

const READ_LATE = "Reading this page took too long. Try again."
const MADE_LATE =
  "This took too long. The page may be online already, and trying again makes a second link."

/** Reads the page each time the card opens, unless something is being done to its link. */
function useRead(place: SharePlace | undefined, open: boolean, busy: RefObject<boolean>) {
  const [known, setKnown] = useState(NOTHING)
  const [attempt, setAttempt] = useState(0)
  const put: Put = (change) =>
    setKnown((was) => ({ ...was, ...(typeof change === "function" ? change(was) : change) }))
  const key = place === undefined ? null : JSON.stringify(place)
  const readOf = useRef(key)
  const reads = useRef(attempt)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` reads the page once more
  useEffect(() => {
    if (key === null || !open || busy.current) return
    const stop = new AbortController()
    const settle = (change: Partial<Known>) => {
      if (!stop.signal.aborted) put({ ...change, doing: null })
    }
    // Another page's link and comments are not this one's.
    const other = readOf.current !== key
    // A second look goes on where the person is; opening the card starts anew.
    const again = reads.current !== attempt && !other
    readOf.current = key
    reads.current = attempt
    put({
      ...{ doing: "reading", seen: false, unread: null, ...SAID_NOTHING },
      ...(again ? {} : { renewing: false, changedComments: false }),
      ...(other ? { state: null, going: [] } : {}),
    })
    shareApi.state(JSON.parse(key) as SharePlace, stop.signal).then(
      (state) => settle({ state, seen: true, going: state.deleting ?? [] }),
      (cause: unknown) => settle({ unread: shareProblem(cause, READ_LATE) }),
    )
    return () => stop.abort()
  }, [key, open, attempt])
  return { known, put, readAgain: () => setAttempt((n) => n + 1) }
}

/** One thing at a time is done to a link; its failure stays in the card. */
function useWork(busy: RefObject<boolean>, put: Put, lookAgain: () => void) {
  return async (doing: "making" | "deleting", late: string, work: () => Promise<void>) => {
    if (busy.current) return
    busy.current = true
    put({ doing, ...SAID_NOTHING })
    try {
      await work()
    } catch (cause) {
      if (shareReason(cause) === "comments_changed") lookAgain()
      else put(failure(cause, late))
    } finally {
      linksChanged()
      busy.current = false
      put({ doing: null })
    }
  }
}

type Work = ReturnType<typeof useWork>

/** Deleting this card's link, and looking on until its address is closed. */
function useRemoving(
  { state, going }: Known,
  { put, work }: { put: Put; work: Work },
  open: boolean,
) {
  // The state's setter never changes, so neither does this.
  const [drop] = useState(() => (ids: readonly string[]) => put(closedNow(ids)))
  // Only while the card is there to say it, and only with the key that deletes.
  useClosing(open && state?.key ? going : [], drop)
  /** `earlier` ones of the page go first when they are named. */
  return async (earlier: readonly string[] = []) => {
    if (!state?.link) return
    const own = linkId(state.link.url)
    const told: Told = (id, gone) =>
      put((was) => ({ ...goingWith(id, gone)(was), state: withoutLink(was.state, id === own) }))
    await work("deleting", DELETED_LATE, async () => {
      const closed = await removeAll([...earlier, own], told)
      put({ deleted: closed ? "gone" : "slow" })
    })
  }
}

export function useShareLink(place: SharePlace | undefined, open: boolean) {
  const choices = useChoices()
  const busy = useRef(false)
  const { known, put, readAgain } = useRead(place, open, busy)
  /** Other comments would go along than those on show. */
  const lookAgain = () => {
    put({ changedComments: true })
    readAgain()
  }
  const work = useWork(busy, put, lookAgain)
  const remove = useRemoving(known, { put, work }, open)
  const { state } = known

  /** `confirm`: the key that was found goes along, as the person said. */
  const make = async (confirm?: string) => {
    if (place === undefined || choices.short) return
    const old = choices.dropOld && state?.link?.deletable ? state.link : null
    put({ changedComments: false })
    await work("making", MADE_LATE, async () => {
      const made = await shareApi.link(place, {
        ...asked(choices, state?.key === true),
        ...markOf(known, choices),
        ...(confirm ? { confirm } : {}),
      })
      const now = await withoutOld(made, old, (id, gone) => put(goingWith(id, gone)))
      put({ state: now, renewing: false, seen: true, unread: null })
      forNext(choices)
    })
  }
  return {
    ...known,
    ...sightOf(known, choices),
    ...{ choices, make, remove, readAgain, lookAgain },
    /** Names the comments on show, for what is about to leave. */
    mark: markOf(known, choices),
    lookedAgain: () => put({ changedComments: false }),
    renew: () => put({ renewing: true, ...SAID_NOTHING }),
    keepLink: () => put({ renewing: false, ...SAID_NOTHING }),
    hush: () => put(SAID_NOTHING),
  }
}

export type CardLink = ReturnType<typeof useShareLink>
