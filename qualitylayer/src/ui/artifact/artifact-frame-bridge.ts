import { ARTIFACT_PAGE_NAME, type ArtifactRect } from "../../core/artifact/format.ts"
import type {
  ArtifactColumn,
  ArtifactLayout,
  ArtifactMark,
  ArtifactScroll,
  ArtifactSnapshotItem,
  LocatedPlace,
} from "./ArtifactPageFrame.tsx"
import { isCodePath, num, readLayout, within } from "./artifact-frame-layout.ts"
import { readMarkOrSelection } from "./artifact-frame-mark.ts"
import { type EditSaid, readEditSaid } from "./edit/frame-edit.ts"

export type BridgeMessage =
  | { kind: "layout"; layout: ArtifactLayout }
  | { kind: "key"; key: string }
  | { kind: "scroll"; scroll: ArtifactScroll }
  | { kind: "anchor"; x: number; y: number }
  | { kind: "page"; page: string; section?: string }
  | { kind: "runtime-error"; message: string }
  | { kind: "mark"; mark: ArtifactMark }
  | { kind: "selection"; selection: ArtifactMark | null }
  | { kind: "snapshot"; items: ArtifactSnapshotItem[]; document?: string }
  | { kind: "code"; path: string }
  | { kind: "located"; places: LocatedPlace[] }
  | { kind: "column"; column: ArtifactColumn }
  | { kind: "edit"; said: EditSaid }

const inBounds = (value: number | null, max: number): value is number =>
  value !== null && value >= 0 && value <= max

function readRuntimeError(d: Record<string, unknown>): BridgeMessage | null {
  if (typeof d.message !== "string" || d.message.trim() === "") return null
  const message = Array.from(d.message.slice(0, 600))
    .map((char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char))
    .join("")
  return { kind: "runtime-error", message }
}

function readPageLink(d: Record<string, unknown>): BridgeMessage | null {
  if (typeof d.page !== "string" || !ARTIFACT_PAGE_NAME.test(d.page)) return null
  const validSection =
    d.section === undefined ||
    (typeof d.section === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,159}$/.test(d.section))
  if (!validSection) return null
  return {
    kind: "page",
    page: d.page,
    ...(typeof d.section === "string" ? { section: d.section } : {}),
  }
}

const PLACE_FOUND = new Set(["element", "section", "gone"])

const BOX_LIMITS = { x: 8_000, y: 200_000, width: 8_000, height: 200_000 }

function readBox(r: Record<string, unknown>): ArtifactRect | null {
  const sides = Object.entries(BOX_LIMITS).map(([side, most]) => [side, within(num(r[side]), most)])
  return sides.some(([, value]) => value === null) ? null : Object.fromEntries(sides)
}

function readPlace(raw: unknown): LocatedPlace[] {
  const r = (raw ?? {}) as Record<string, unknown>
  if (typeof r.key !== "string" || r.key === "" || typeof r.how !== "string") return []
  if (!PLACE_FOUND.has(r.how)) return []
  const key = r.key.slice(0, 200)
  if (r.how === "gone") return [{ key, how: "gone" }]
  const box = readBox(r)
  if (box === null) return []
  return [
    {
      key,
      how: r.how as "element" | "section",
      box: { ...box, width: Math.max(0, box.width), height: Math.max(0, box.height) },
      ...(r.hidden === true ? { hidden: true } : {}),
    },
  ]
}

function readSnapshotItem(raw: unknown): ArtifactSnapshotItem[] {
  const r = (raw ?? {}) as Record<string, unknown>
  if (typeof r.key !== "string" || r.key === "" || typeof r.text !== "string") return []
  const box = [r.x, r.y, r.width, r.height].map(num).filter((side) => side !== null)
  const [x, y, width, height] = box
  if (x === undefined || y === undefined || width === undefined || height === undefined) return []
  // A part a hidden state holds comes with no box (0 × 0): it is matched, never marked.
  const hidden = width === 0 && height === 0
  const sound = Math.min(width, height) > 0 && width <= 8_000 && height <= 200_000
  if (!hidden && !sound) return []
  return [
    {
      key: r.key.slice(0, 300),
      text: r.text.slice(0, 120),
      x: Math.min(Math.max(x, -8_000), 8_000),
      y: Math.min(Math.max(y, -200_000), 200_000),
      width,
      height,
      ...(r.leaf === true ? { leaf: true } : {}),
    },
  ]
}

function readSnapshot(d: Record<string, unknown>): BridgeMessage | null {
  if (!Array.isArray(d.items)) return null
  return {
    kind: "snapshot",
    items: d.items.slice(0, 1500).flatMap(readSnapshotItem),
    ...(typeof d.document === "string" ? { document: d.document.slice(0, 40) } : {}),
  }
}

function readAnchor(d: Record<string, unknown>): BridgeMessage | null {
  const x = num(d.x)
  const y = num(d.y)
  return inBounds(x, 8_000) && inBounds(y, 200_000) ? { kind: "anchor", x, y } : null
}

function readScroll(d: Record<string, unknown>): BridgeMessage | null {
  const x = num(d.x)
  const y = num(d.y)
  if (x === null || y === null || Math.abs(x) > 4096 || Math.abs(y) > 4096) return null
  if (d.unit !== 0 && d.unit !== 1 && d.unit !== 2 && d.unit !== 3) return null
  return { kind: "scroll", scroll: { x, y, unit: d.unit } }
}

function readColumn(d: Record<string, unknown>): BridgeMessage | null {
  const left = num(d.left)
  const width = num(d.width)
  if (!inBounds(left, 8_000) || !inBounds(width, 8_000) || width === 0) return null
  return { kind: "column", column: { left, width } }
}

function readEdit(d: Record<string, unknown>): BridgeMessage | null {
  const said = readEditSaid(d)
  return said === null ? null : { kind: "edit", said }
}

const BRIDGE_READERS: Record<string, (d: Record<string, unknown>) => BridgeMessage | null> = {
  "runtime-error": readRuntimeError,
  page: readPageLink,
  layout: readLayout,
  anchor: readAnchor,
  scroll: readScroll,
  mark: readMarkOrSelection,
  selection: readMarkOrSelection,
  snapshot: readSnapshot,
  code: (d) => (isCodePath(d.path) ? { kind: "code", path: d.path } : null),
  located: (d) =>
    Array.isArray(d.places)
      ? { kind: "located", places: d.places.slice(0, 200).flatMap(readPlace) }
      : null,
  column: readColumn,
  "edit-chosen": readEdit,
  "edit-text": readEdit,
  "edit-kept": readEdit,
  key: (d) =>
    typeof d.key === "string" && d.key.length <= 12 ? { kind: "key", key: d.key } : null,
}

/** What the bridge said, checked: anything malformed is dropped. */
export function readBridge(data: unknown): BridgeMessage | null {
  if (typeof data !== "object" || data === null) return null
  const d = data as Record<string, unknown>
  if (d.type !== "ql:artifact" || typeof d.kind !== "string") return null
  return BRIDGE_READERS[d.kind]?.(d) ?? null
}

/** Where a mark's boxes, said in the frame's own viewport pixels, are on the App's screen. */
export function onScreen(
  frame: HTMLIFrameElement,
  boxes: ArtifactMark["boxes"],
): ArtifactMark["boxes"] {
  const at = frame.getBoundingClientRect()
  const scale = at.width / (frame.offsetWidth || at.width) || 1
  return boxes.map((b) => ({
    x: at.left + b.x * scale,
    y: at.top + b.y * scale,
    width: b.width * scale,
    height: b.height * scale,
  }))
}
