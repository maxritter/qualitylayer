// The headings of a page's Markdown: which of them still have something under them.

/** Each block with its heading level: 0 for all that is no heading, code with a `#` line included. */
function levels(text: string): { block: string; level: number }[] {
  let code = false
  return text.split("\n\n").map((block) => {
    const inside = code
    for (const line of block.split("\n")) if (/^`{3,}/.test(line)) code = !code
    return { block, level: inside ? 0 : (/^(#{1,6}) /.exec(block)?.[1]?.length ?? 0) }
  })
}

/** Without the headings nothing stands under: a section that held only pictures leaves its name. */
export function withoutBareHeadings(text: string): string {
  const kept: { block: string; level: number }[] = []
  for (const each of levels(text).reverse()) {
    const below = kept.at(-1)
    const bare = below === undefined || (below.level > 0 && below.level <= each.level)
    if (each.level === 0 || !bare) kept.push(each)
  }
  return kept
    .reverse()
    .map(({ block }) => block)
    .join("\n\n")
}
