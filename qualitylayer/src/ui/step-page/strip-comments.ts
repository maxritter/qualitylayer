/**
 * Remove HTML comments using an iterative index-based scan rather than a regex,
 * avoiding incomplete multi-character sanitization on nested or crafted sequences.
 */
export function stripHtmlComments(input: string, stripUnclosed = false): string {
  let current = input
  for (;;) {
    const start = current.indexOf("<!--")
    if (start === -1) return current
    const end = current.indexOf("-->", start + 4)
    if (end === -1) return stripUnclosed ? current.slice(0, start) : current
    current = `${current.slice(0, start)}${current.slice(end + 3)}`
  }
}
