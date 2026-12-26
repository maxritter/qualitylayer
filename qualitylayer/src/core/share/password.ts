import { randomInt } from "node:crypto"
import { ok, type Result } from "../../ctx.ts"
import { SHARE_PASSWORD_MAX, SHARE_PASSWORD_MIN } from "./limits.ts"
import { shareRefused } from "./refusal.ts"

/** Letters and digits nobody mixes up when they read them out. */
const LETTERS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"

/** A password no one can guess: 24 characters in groups of six. */
export const newPassword = (): string =>
  Array.from({ length: 4 }, () =>
    Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join(""),
  ).join("-")

/** The password as ShipStatic will take it, or what is wrong with it. */
export function checkPassword(value: string): Result<string> {
  const password = value.trim()
  const plain = [...password].every(
    (char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127,
  )
  return plain && password.length >= SHARE_PASSWORD_MIN && password.length <= SHARE_PASSWORD_MAX
    ? ok(password)
    : shareRefused(
        "refused",
        `A password has ${SHARE_PASSWORD_MIN} to ${SHARE_PASSWORD_MAX} characters on one line.`,
      )
}
