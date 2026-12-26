// The words on the canvas of a page someone else shared: names, notes and links reach the agent
// quoted, apart from the ids and places it works with.

import type { CanvasDocument, CanvasLink, Placement } from "../../core/artifact/canvas-types.ts"
import { quotedBlock } from "../../core/quoted.ts"

type Shown = Omit<Placement, "image">
type Canvas = Pick<CanvasDocument, "pages" | "screens" | "variations"> & {
  frames: Shown[]
  links: CanvasLink[]
}

/** Each view keeps what a command needs; everything it is called or says stands in one quoted block. */
function theirWords({ frames, links, pages, screens, variations }: Canvas) {
  const said = frames.map(({ id, name, page, section, state, group, reference, note }) => ({
    ...{ id, name, page, section, state, group, reference, note },
  }))
  return {
    from_someone_else: true,
    frames: frames.map(({ id, source, x, y, width, height, theme }) => ({
      ...{ id, source, x, y, width, height, theme },
    })),
    variations: variations.map(({ screens: _, ...variation }) => variation),
    words: quotedBlock(
      JSON.stringify({
        ...{ frames: said, links, pages, screens },
        variations: variations.map(({ id, screens: states }) => ({ id, screens: states })),
      }),
    ),
  }
}

/** The canvas as an agent reads it: without its pictures, and with someone else's words quoted. */
export function shownCanvas(doc: CanvasDocument, received: boolean) {
  const { frames, links, pages, screens, variations, ...rest } = doc
  const shown = {
    ...{ links, pages, screens, variations },
    frames: frames.map(({ image: _image, ...frame }) => frame),
  }
  return { ...rest, ...(received ? theirWords(shown) : shown) }
}
