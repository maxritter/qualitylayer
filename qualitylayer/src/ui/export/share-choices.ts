// What the person chooses before a link is made, and what is asked of the server for it.

import { useState } from "react"
import { SHARE_PASSWORD_MIN } from "../../core/share/limits.ts"
import { newPassword } from "../../core/share/new-password.ts"
import type { NewLink } from "../api-share.ts"

/** How long a link works, in days; null until it is deleted. */
export type Days = 1 | 7 | 30 | null

/** What the person chooses before a link is made. */
export function useChoices() {
  const [locked, setLocked] = useState(true)
  const [password, setPassword] = useState(newPassword)
  const [comments, setComments] = useState(true)
  const [days, setDays] = useState<Days>(7)
  const [dropOld, setDropOld] = useState(false)
  const short = locked && password.trim().length < SHARE_PASSWORD_MIN
  return {
    ...{ locked, setLocked, password, setPassword, comments, setComments, short },
    ...{ days, setDays, dropOld, setDropOld },
    suggest: () => setPassword(newPassword()),
  }
}

export type Choices = ReturnType<typeof useChoices>

export const asked = ({ locked, password, comments, days }: Choices, key: boolean): NewLink => ({
  comments,
  ...(locked ? { password } : {}),
  ...(key ? { days } : {}),
})

/** A page anyone can read for good is chosen each time, never what the next link starts with. */
export function forNext({ locked, days, setLocked, setDays, setDropOld }: Choices): void {
  setDropOld(false)
  if (locked || days !== null) return
  setLocked(true)
  setDays(7)
}
