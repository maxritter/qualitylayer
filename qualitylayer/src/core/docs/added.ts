// A scope fact learned in a later stage is written into the earlier document
// where it belongs, as a Markdown alert block:
//
//   > [!ADDED] artifact · from your feedback in the Cockpit
//   > 9. **The Cockpit works one way.** …
//
// The block belongs to the gate of the stage it names: that gate lists the
// document it sits in among its review targets, and the document's own earlier
// approval is not disturbed by it.

export type AddedBlock = {
  /** The stage that added it: artifact, research, diagnose, outline or build. */
  stage: string
  reason: string
  /** The block's lines as written, marker line included. */
  text: string
}

const MARKER = /^>\s*\[!ADDED\]\s+([A-Za-z-]+)(?:\s*·\s*((?:\S.*)?))?$/

/** A stage word as the task's stage is spelled. */
const stageWord = (word: string) => word.toLowerCase()

type Located = AddedBlock & { first: number; end: number }

function locate(lines: string[]): Located[] {
  const blocks: Located[] = []
  let i = 0
  while (i < lines.length) {
    const marker = (lines[i] ?? "").match(MARKER)
    let end = i + 1
    if (marker?.[1] === undefined) {
      i = end
      continue
    }
    while (end < lines.length && (lines[end] ?? "").startsWith(">")) end++
    blocks.push({
      stage: stageWord(marker[1]),
      reason: marker[2]?.trim() ?? "",
      text: lines.slice(i, end).join("\n"),
      first: i,
      end,
    })
    i = end
  }
  return blocks
}

/** Every `[!ADDED]` block of a document's body: a marker line and the quote lines that follow it. */
export function addedBlocks(body: string): AddedBlock[] {
  return locate(body.split("\n")).map(({ stage, reason, text }) => ({ stage, reason, text }))
}

/** The current scope, including later additions in place, without their alert wrapper. */
export function includingAdded(body: string): string {
  const lines = body.split("\n")
  for (const block of locate(lines)) {
    lines[block.first] = ""
    for (let i = block.first + 1; i < block.end; i++)
      lines[i] = (lines[i] ?? "").replace(/^> ?/, "")
  }
  return lines.join("\n")
}

/**
 * The body without its added blocks, and the one blank line that set each
 * block apart: what the document's own approval covers. A document written
 * with a block on its own paragraph reads exactly as it did before the block.
 */
export function withoutAdded(body: string): string {
  const lines = body.split("\n")
  const blocks = locate(lines)
  if (blocks.length === 0) return body
  const drop = new Set<number>()
  for (const block of blocks) {
    for (let i = block.first; i < block.end; i++) drop.add(i)
    if (lines[block.end] === "") drop.add(block.end)
    else if (block.first > 0 && lines[block.first - 1] === "") drop.add(block.first - 1)
  }
  return lines.filter((_, i) => !drop.has(i)).join("\n")
}
