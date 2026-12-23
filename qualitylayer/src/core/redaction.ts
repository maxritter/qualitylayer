// A secret key as Settings shows it: enough to tell which key is in use, never the key. The first
// group (the product's name) and the last four characters stay; everything between is dots.

const DOT = "•"
/** Never more dots than this for an ungrouped key: its length is no information worth showing. */
const DOTS_MAX = 12

export function maskKey(key: string): string {
  const trimmed = key.trim()
  if (trimmed.length < 8) return DOT.repeat(trimmed.length)
  const groups = trimmed.split("-")
  if (groups.length < 3) {
    return DOT.repeat(Math.min(DOTS_MAX, trimmed.length - 4)) + trimmed.slice(-4)
  }
  const first = groups[0] ?? ""
  const named = /^[A-Za-z]{2,14}$/.test(first) ? first : DOT.repeat(4)
  const middle = groups.slice(1, -1).map(() => DOT.repeat(4))
  return [named, ...middle, (groups.at(-1) ?? "").slice(-4)].join("-")
}
