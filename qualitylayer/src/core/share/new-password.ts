// The password Share suggests, made where it is shown: by the App in the browser, by a command here.

/** Letters and digits nobody mixes up when they read them out. */
const LETTERS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const GROUPS = 4
const LENGTH = GROUPS * 6
/** Bytes above the last whole round of the letters would make some letters more likely. */
const EVEN = 256 - (256 % LETTERS.length)

/** A password no one can guess: 24 characters in groups of six. */
export function newPassword(): string {
  let text = ""
  while (text.length < LENGTH)
    for (const byte of crypto.getRandomValues(new Uint8Array(LENGTH)))
      if (byte < EVEN && text.length < LENGTH) text += LETTERS[byte % LETTERS.length]
  return text.replace(/(.{6})(?=.)/g, "$1-")
}
