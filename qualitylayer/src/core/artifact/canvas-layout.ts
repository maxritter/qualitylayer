import { line, number } from "./canvas-placement.ts"
import type { CanvasLayout, Placement } from "./canvas-types.ts"

export { arrange } from "./canvas-arrange.ts"
export { line, placement, removalProblem } from "./canvas-placement.ts"

const isListUpTo = (value: unknown, limit: number) => Array.isArray(value) && value.length <= limit

function validateFrame(f: Placement) {
  line(f.id)
  line(f.name)
  line(f.source)
  line(f.page)
  number(f.x, -100000, 100000)
  number(f.y, -100000, 100000)
  number(f.width, 160, 4000)
  number(f.height, 100, 8000)
  if (f.image && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(f.image))
    throw Error("Choose a local PNG, JPEG or WebP reference.")
}

export function validateLayout(layout: CanvasLayout) {
  const framed = isListUpTo(layout.frames, 200) && layout.frames.length > 0
  if (!framed || !isListUpTo(layout.links, 500) || !isListUpTo(layout.pages, 32))
    throw Error("The workspace has an invalid layout or exceeds its limits.")
  for (const f of layout.frames) validateFrame(f)
}
