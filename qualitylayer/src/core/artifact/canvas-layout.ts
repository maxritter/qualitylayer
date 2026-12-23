const randomUUID = () => globalThis.crypto.randomUUID()

import type { CanvasLayout, Placement } from "./canvas-types.ts"

export function line(value: unknown, limit = 90) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > limit ||
    Array.from(value).some((c) => c.charCodeAt(0) < 32)
  )
    throw Error("Use a short, single-line value.")
  return value.trim()
}
const number = (n: unknown, min: number, max: number) => {
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max)
    throw Error("Choose a size or position within the canvas.")
  return Math.round(n)
}
export function placement(layout: CanvasLayout, id: unknown) {
  const f = layout.frames.find((x) => x.id === id)
  if (!f) throw Error("That view has changed. Select it again.")
  return f
}
export function validateLayout(layout: CanvasLayout) {
  if (
    !Array.isArray(layout.frames) ||
    !layout.frames.length ||
    layout.frames.length > 200 ||
    !Array.isArray(layout.links) ||
    layout.links.length > 500 ||
    !Array.isArray(layout.pages) ||
    layout.pages.length > 32
  )
    throw Error("The workspace has an invalid layout or exceeds its limits.")
  for (const f of layout.frames) {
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
}
function pageFor(layout: CanvasLayout, value: unknown) {
  const page = line(value)
  if (!layout.pages.includes(page)) layout.pages.push(page)
  return page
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
export function arrange(layout: CanvasLayout, op: Record<string, unknown>, forkId?: string) {
  function nextSlot(page: string) {
    const peers = layout.frames.filter((f) => f.page === page)
    if (!peers.length) return { x: 0, y: 0 }
    const y = Math.max(...peers.map((f) => f.y))
    const row = peers.filter((f) => f.y === y)
    if (row.length >= 4) return { x: 0, y: Math.max(...peers.map((f) => f.y + f.height)) + 256 }
    return { x: Math.max(...row.map((f) => f.x + f.width)) + 56, y }
  }
  if (op.kind === "place" || op.kind === "fork") {
    const base = placement(layout, op.from)
    const page = pageFor(layout, op.page ?? base.page)
    const next: Placement = {
      ...base,
      id: randomUUID(),
      source: forkId ?? base.source,
      ...nextSlot(page),
      name: forkId ? "Variation" : base.name,
      page,
    }
    if (op.section !== undefined) {
      next.section = op.section === "" ? "" : line(op.section, 160)
      delete next.state
    }
    if (op.state !== undefined) next.state = line(op.state, 40)
    layout.frames.push(next)
    layout.links.push(
      ...layout.links.filter((l) => l.frame === base.id).map((l) => ({ ...l, frame: next.id })),
    )
    return
  }
  if (op.kind === "note") {
    const image = op.image === undefined ? undefined : line(op.image, 2_000_000)
    const page = pageFor(layout, op.page ?? "Explore")
    layout.frames.push({
      id: randomUUID(),
      name: image ? "Reference" : "Note",
      page,
      source: "note",
      theme: "light",
      ...nextSlot(page),
      width: 380,
      height: 260,
      note: line(op.text, 1200),
      image,
    })
    return
  }
  if (op.kind === "order") {
    const f = placement(layout, op.frame)
    if (op.direction !== "front" && op.direction !== "back") throw Error("Choose a layer position.")
    layout.frames = layout.frames.filter((item) => item !== f)
    if (op.direction === "front") layout.frames.push(f)
    else layout.frames.unshift(f)
    return
  }
  if (op.kind === "align") {
    if (
      !Array.isArray(op.frames) ||
      op.frames.length < 2 ||
      op.frames.length > 200 ||
      !["left", "top"].includes(String(op.edge))
    )
      throw Error("Select at least two views to align.")
    const frames = op.frames.map((id) => placement(layout, id))
    const axis = op.edge === "left" ? "x" : "y"
    const position = Math.min(...frames.map((f) => f[axis]))
    for (const frame of frames) frame[axis] = position
    return
  }
  if (op.kind === "move") {
    if (!Array.isArray(op.frames) || op.frames.length > 200 || !op.frames.length)
      throw Error("Select views to move.")
    for (const id of new Set(op.frames)) {
      const f = placement(layout, id)
      f.x += number(op.dx, -100000, 100000)
      f.y += number(op.dy, -100000, 100000)
    }
    return
  }
  const f = placement(layout, op.frame)
  switch (op.kind) {
    case "remove": {
      const problem = removalProblem(layout.frames, f)
      if (problem) throw Error(problem)
      layout.frames = layout.frames.filter((a) => a.id !== f.id)
      layout.links = layout.links.filter((l) => l.frame !== f.id && l.target !== f.id)
      return
    }
    case "resize":
      f.width = number(op.width, 240, 4000)
      f.height = number(op.height, 100, 8000)
      return
    case "rename":
      f.name = line(op.value)
      return
    case "page":
      f.page = pageFor(layout, op.value)
      return
    case "group":
      f.group = op.value === "" ? undefined : line(op.value)
      return
    case "theme":
      if (op.value === "light" || op.value === "dark") {
        f.theme = op.value
        delete f.followsTheme
        return
      }
      break
    case "link": {
      const element = line(op.element, 160)
      layout.links = layout.links.filter((l) => l.frame !== f.id || l.element !== element)
      if (op.target !== "")
        layout.links.push({ frame: f.id, element, target: placement(layout, op.target).id })
      return
    }
  }
  throw Error("Choose a supported canvas operation.")
}
