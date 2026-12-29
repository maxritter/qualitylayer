import type { CanvasLayout, Placement } from "./canvas-types.ts"

const hasControlCharacter = (value: string) => Array.from(value).some((c) => c.charCodeAt(0) < 32)

/** One line of text; `key` is what the operation calls it. */
export function line(value: unknown, limit = 90, key = "value") {
  if (value === undefined) throw Error(`This operation needs "${key}": one line of text.`)
  if (typeof value !== "string" || value.length > limit)
    throw Error("Use a short, single-line value.")
  if (!value.trim() || hasControlCharacter(value)) throw Error("Use a short, single-line value.")
  return value.trim()
}

export const number = (n: unknown, min: number, max: number) => {
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max)
    throw Error("Choose a size or position within the canvas.")
  return Math.round(n)
}

export function placement(layout: CanvasLayout, id: unknown) {
  const f = layout.frames.find((x) => x.id === id)
  if (!f) throw Error("That view has changed. Select it again.")
  return f
}

/** Why a view cannot be removed, or null when it can: one linked view of the original always stays. */
export function removalProblem(frames: readonly Placement[], frame: Placement): string | null {
  const others = frames.filter((other) => other.id !== frame.id)
  if (frame.source === "original" && !others.some((other) => other.source === "original"))
    return "Keep one linked view of the original design."
  if (frame.source !== "note" && !others.some((other) => other.source !== "note"))
    return "Keep at least one design view."
  return null
}
