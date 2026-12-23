/** A React key for `base`, numbered from its second use within one list. */
export function nextKey(counts: Map<string, number>, base: string): string {
  const seen = (counts.get(base) ?? 0) + 1
  counts.set(base, seen)
  return seen === 1 ? base : `${base}#${seen}`
}
