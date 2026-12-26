import { ICON_NAMES } from "./icon-names.ts"

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, at) => at)
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= b.length; j += 1)
      next[j] = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    row = next
  }
  return row[b.length] ?? 0
}

function near<T extends string>(word: string, from: readonly T[], by: number): T | undefined {
  if (word.length < 5) return undefined
  const apart = (each: T) => distance(word, each) + Math.abs(word.length - each.length) / 100
  return from
    .filter((each) => distance(word, each) <= by)
    .toSorted((a, b) => apart(a) - apart(b))[0]
}

/** What to say about an icon name the App has no drawing for. */
export function unknownIcon(name: string): string {
  const meant = near(name, ICON_NAMES, 2)
  return meant === undefined
    ? `"${name}" is not in the icon set. Some that are: shield, flag, target, bug, database, terminal.`
    : `"${name}" is not in the icon set. Did you mean "icon: ${meant}"?`
}
