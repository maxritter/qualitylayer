// The link of one page: read when the card opens, made when the person says so. It lives with the
// card's button, so a link that is still being made is there when the card opens again.

import { type RefObject, useEffect, useRef, useState } from "react"
import { SHARE_PASSWORD_MIN } from "../../core/share/limits.ts"
import { newPassword } from "../../core/share/new-password.ts"
import type { ShareState } from "../../core/share/types.ts"
import { type SharePlace, shareApi } from "../api-share.ts"
import { shareProblem } from "../share-words.ts"

const READ_LATE = "Reading this page took too long. Try again."
const MADE_LATE =
  "This took too long. The page may be online already, and trying again makes a second link."

/** What the person chooses before a link is made. */
function useChoices() {
  const [locked, setLocked] = useState(true)
  const [password, setPassword] = useState(newPassword)
  const [comments, setComments] = useState(true)
  const short = locked && password.trim().length < SHARE_PASSWORD_MIN
  return {
    ...{ locked, setLocked, password, setPassword, comments, setComments, short },
    suggest: () => setPassword(newPassword()),
  }
}

type Known = {
  state: ShareState | null
  doing: "reading" | "making" | null
  problem: string | null
  /** The person is making another link; the one there is waits behind the form. */
  renewing: boolean
}

const NOTHING: Known = { state: null, doing: null, problem: null, renewing: false }

/** Reads the page each time the card opens, unless its link is being made. */
function useRead(place: SharePlace | undefined, open: boolean, making: RefObject<boolean>) {
  const [known, setKnown] = useState(NOTHING)
  const [attempt, setAttempt] = useState(0)
  const put = (change: Partial<Known>) => setKnown((was) => ({ ...was, ...change }))
  const key = place === undefined ? null : JSON.stringify(place)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` reads the page once more
  useEffect(() => {
    if (key === null || !open || making.current) return
    const stop = new AbortController()
    const settle = (change: Partial<Known>) => {
      if (!stop.signal.aborted) put({ ...change, doing: null })
    }
    put({ doing: "reading", problem: null, renewing: false })
    shareApi.state(JSON.parse(key) as SharePlace, stop.signal).then(
      (state) => settle({ state }),
      (cause: unknown) => settle({ problem: shareProblem(cause, READ_LATE) }),
    )
    return () => stop.abort()
  }, [key, open, attempt])
  return { known, put, readAgain: () => setAttempt((n) => n + 1) }
}

export function useShareLink(place: SharePlace | undefined, open: boolean) {
  const choices = useChoices()
  const making = useRef(false)
  const { known, put, readAgain } = useRead(place, open, making)
  const { state, doing, problem, renewing } = known

  const make = async () => {
    if (place === undefined || making.current || choices.short) return
    const { locked, password, comments } = choices
    making.current = true
    put({ doing: "making", problem: null })
    try {
      const made = await shareApi.link(place, { comments, ...(locked ? { password } : {}) })
      put({ state: made, renewing: false })
    } catch (cause) {
      put({ problem: shareProblem(cause, MADE_LATE) })
    } finally {
      making.current = false
      put({ doing: null })
    }
  }
  return {
    ...{ choices, state, doing, problem, make, renewing, readAgain },
    /** The link to show, unless the person is making another one. */
    link: renewing ? null : (state?.link ?? null),
    renew: () => put({ renewing: true }),
    keepLink: () => put({ renewing: false }),
  }
}

export type SharedLink = ReturnType<typeof useShareLink>
