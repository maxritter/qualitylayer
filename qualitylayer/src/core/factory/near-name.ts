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

/** ` Did you mean "x"?` behind a sentence that names a word nobody knows; empty when none is near. */
export function didYouMean(word: string, from: readonly string[]): string {
  const meant = near(word, from, word.length < 8 ? 2 : 3)
  return meant === undefined ? "" : ` Did you mean "${meant}"?`
}

/** The name that was probably meant, at most `by` letters away; none for a short word. */
export function near<T extends string>(
  word: string,
  from: readonly T[],
  by: number,
): T | undefined {
  return word.length < 5
    ? undefined
    : nearest(
        word,
        from.filter((each) => distance(word, each) <= by),
      )
}

/** The name that is least away, however far that is. */
export function nearest<T extends string>(word: string, from: readonly T[]): T | undefined {
  const apart = (each: T) => distance(word, each) + Math.abs(word.length - each.length) / 100
  return from.toSorted((a, b) => apart(a) - apart(b))[0]
}
