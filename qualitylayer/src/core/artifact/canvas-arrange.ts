import { line, number, placement, removalProblem } from "./canvas-placement.ts"
import type { CanvasLayout, Placement } from "./canvas-types.ts"

type Op = Record<string, unknown>

const randomUUID = () => globalThis.crypto.randomUUID()

function pageFor(layout: CanvasLayout, value: unknown) {
  const page = line(value)
  if (!layout.pages.includes(page)) layout.pages.push(page)
  return page
}

/** Where a new view goes on its page: after the last row's views, four to a row. */
function nextSlot(layout: CanvasLayout, page: string) {
  const peers = layout.frames.filter((f) => f.page === page)
  if (!peers.length) return { x: 0, y: 0 }
  const y = Math.max(...peers.map((f) => f.y))
  const row = peers.filter((f) => f.y === y)
  if (row.length >= 4) return { x: 0, y: Math.max(...peers.map((f) => f.y + f.height)) + 256 }
  return { x: Math.max(...row.map((f) => f.x + f.width)) + 56, y }
}

function placeView(layout: CanvasLayout, op: Op, forkId?: string) {
  const base = placement(layout, op.from)
  const page = pageFor(layout, op.page ?? base.page)
  const next: Placement = {
    ...base,
    id: randomUUID(),
    source: forkId ?? base.source,
    ...nextSlot(layout, page),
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
}

function addNote(layout: CanvasLayout, op: Op) {
  const image = op.image === undefined ? undefined : line(op.image, 2_000_000)
  const page = pageFor(layout, op.page ?? "Explore")
  layout.frames.push({
    id: randomUUID(),
    name: image ? "Reference" : "Note",
    page,
    source: "note",
    theme: "light",
    ...nextSlot(layout, page),
    width: 380,
    height: 260,
    note: line(op.text, 1200, "text"),
    image,
  })
}

function orderView(layout: CanvasLayout, op: Op) {
  const f = placement(layout, op.frame)
  if (op.direction !== "front" && op.direction !== "back") throw Error("Choose a layer position.")
  layout.frames = layout.frames.filter((item) => item !== f)
  if (op.direction === "front") layout.frames.push(f)
  else layout.frames.unshift(f)
}

function alignViews(layout: CanvasLayout, op: Op) {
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
}

function moveViews(layout: CanvasLayout, op: Op) {
  if (!Array.isArray(op.frames) || op.frames.length > 200 || !op.frames.length)
    throw Error("Select views to move.")
  for (const id of new Set(op.frames)) {
    const f = placement(layout, id)
    f.x += number(op.dx, -100000, 100000)
    f.y += number(op.dy, -100000, 100000)
  }
}

function removeView(layout: CanvasLayout, f: Placement) {
  const problem = removalProblem(layout.frames, f)
  if (problem) throw Error(problem)
  layout.frames = layout.frames.filter((a) => a.id !== f.id)
  layout.links = layout.links.filter((l) => l.frame !== f.id && l.target !== f.id)
}

function resizeView(_layout: CanvasLayout, f: Placement, op: Op) {
  f.width = number(op.width, 240, 4000)
  f.height = number(op.height, 100, 8000)
}

function themeView(_layout: CanvasLayout, f: Placement, op: Op) {
  if (op.value !== "light" && op.value !== "dark") throw unsupported()
  f.theme = op.value
  delete f.followsTheme
}

function linkView(layout: CanvasLayout, f: Placement, op: Op) {
  const element = line(op.element, 160, "element")
  layout.links = layout.links.filter((l) => l.frame !== f.id || l.element !== element)
  if (op.target !== "")
    layout.links.push({ frame: f.id, element, target: placement(layout, op.target).id })
}

const unsupported = () => Error("Choose a supported canvas operation.")

/** Operations that name their views themselves, and those on the one view in `frame`. */
const ON_LAYOUT = new Map<unknown, (layout: CanvasLayout, op: Op, forkId?: string) => void>([
  ["place", placeView],
  ["fork", placeView],
  ["note", addNote],
  ["order", orderView],
  ["align", alignViews],
  ["move", moveViews],
])
const ON_VIEW = new Map<unknown, (layout: CanvasLayout, frame: Placement, op: Op) => void>([
  ["remove", removeView],
  ["resize", resizeView],
  [
    "rename",
    (_layout, f, op) => {
      f.name = line(op.value)
    },
  ],
  [
    "page",
    (layout, f, op) => {
      f.page = pageFor(layout, op.value)
    },
  ],
  [
    "group",
    (_layout, f, op) => {
      f.group = op.value === "" ? undefined : line(op.value)
    },
  ],
  ["theme", themeView],
  ["link", linkView],
])

export function arrange(layout: CanvasLayout, op: Op, forkId?: string) {
  const onLayout = ON_LAYOUT.get(op.kind)
  if (onLayout) {
    onLayout(layout, op, forkId)
    return
  }
  const frame = placement(layout, op.frame)
  const onView = ON_VIEW.get(op.kind)
  if (!onView) throw unsupported()
  onView(layout, frame, op)
}
