// How one field of a permission request stands on the card: never mistaken for another value, nothing hidden.

/** Whether a text would be read as another value without its quotes: nothing, `null`, `0`, a list. */
function needsQuotes(text: string): boolean {
  if (text.trim() !== text) return !text.includes("\n")
  try {
    JSON.parse(text)
    return true
  } catch {
    return text === ""
  }
}

/** One field of a request, in a line of its own. */
export function fieldLine([key, value]: [string, unknown]): string {
  const name = /^[\w@$.-]+$/.test(key) ? key : JSON.stringify(key)
  const text = typeof value === "string" && !needsQuotes(value) ? value : JSON.stringify(value)
  return `${name}:${text.includes("\n") ? "\n" : " "}${text}`
}

/** Characters that would hide or reorder what stands there are written out. */
export const visible = (text: string) =>
  text
    .replaceAll("\r\n", "\n")
    .replace(/[\p{Cc}\p{Cf}]/gu, (char) =>
      char === "\n" || char === "\t" ? char : `\\u{${char.codePointAt(0)?.toString(16)}}`,
    )
