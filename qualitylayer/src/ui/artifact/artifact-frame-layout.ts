// What a page says of its own layout, checked before the App uses it.

import type {
  ArtifactCodePlace,
  ArtifactHeading,
  ArtifactLayout,
  ArtifactPart,
} from "./ArtifactPageFrame.tsx"
import { plainLine } from "./artifact-frame-mark.ts"

export const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null

export const within = (value: number | null, most: number) =>
  value === null ? null : Math.min(Math.max(value, -most), most)

const stateName = (v: unknown): v is string =>
  typeof v === "string" && v.trim() !== "" && v.length <= 40 && plainLine(v) === v

function readStates(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const names = [...new Set(raw.slice(0, 12).filter(stateName))]
  return names.length ? names : undefined
}

export const isCodePath = (v: unknown): v is string =>
  typeof v === "string" && v !== "" && v.length <= 400

function readCode(raw: unknown): ArtifactCodePlace[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw.slice(0, 200).flatMap((each) => {
    const { path, top } = (each ?? {}) as Record<string, unknown>
    const at = within(num(top), 200_000)
    return isCodePath(path) && at !== null ? [{ path, top: Math.max(0, at) }] : []
  })
}

function readPartFocus(raw: unknown): ArtifactPart["focus"] | undefined {
  const f = (raw ?? {}) as Record<string, unknown>
  const top = within(num(f.top), 200_000)
  const left = within(num(f.left), 8_000)
  const width = within(num(f.width), 8_000)
  const height = within(num(f.height), 200_000)
  if (top === null || left === null) return undefined
  if (width === null || height === null || width <= 0 || height <= 0) return undefined
  return { top, left, width, height }
}

function readPartInk(raw: unknown): ArtifactPart["ink"] | undefined {
  const k = (raw ?? {}) as Record<string, unknown>
  const left = within(num(k.left), 8_000)
  const width = within(num(k.width), 8_000)
  return left !== null && width !== null && width > 0 ? { left, width } : undefined
}

function readLayoutPart(raw: unknown): ArtifactPart[] {
  const s = (raw ?? {}) as Record<string, unknown>
  const top = num(s.top)
  if (typeof s.id !== "string" || typeof s.label !== "string" || top === null) return []
  const ink = readPartInk(s.ink)
  const focus = readPartFocus(s.focus)
  return [
    {
      id: s.id.slice(0, 200),
      label: s.label.slice(0, 200),
      ...(stateName(s.state) ? { state: s.state } : {}),
      top,
      left: num(s.left) ?? 0,
      width: num(s.width) ?? 0,
      height: num(s.height) ?? 0,
      ...(ink ? { ink } : {}),
      ...(focus ? { focus } : {}),
    },
  ]
}

/** The page's size and what it says of itself: its parts, headings, states and the files it names. */
export function readLayout(
  d: Record<string, unknown>,
): { kind: "layout"; layout: ArtifactLayout } | null {
  const size = (d.size ?? {}) as Record<string, unknown>
  const width = num(size.width)
  const height = num(size.height)
  if (width === null || height === null) return null
  const parts = (Array.isArray(d.sections) ? d.sections : []).slice(0, 200).flatMap(readLayoutPart)
  const contentHeight = num(size.contentHeight)
  const headings = readHeadings(d.headings)
  const code = readCode(d.code)
  const states = readStates(d.states)
  const state =
    states && typeof d.state === "string" && states.includes(d.state) ? d.state : undefined
  return {
    kind: "layout",
    layout: {
      width: Math.min(Math.max(1, width), 8_000),
      height: Math.min(Math.max(1, height), 200_000),
      ...(contentHeight !== null && contentHeight > 0
        ? { contentHeight: Math.min(height, contentHeight) }
        : {}),
      parts,
      ...(headings ? { headings } : {}),
      ...(code ? { code } : {}),
      ...(states ? { states } : {}),
      ...(state ? { state } : {}),
    },
  }
}

function readHeadings(raw: unknown): ArtifactHeading[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw.slice(0, 60).flatMap((each) => {
    const { text, level, top } = (each ?? {}) as Record<string, unknown>
    const at = within(num(top), 200_000)
    if (typeof text !== "string" || text.trim() === "" || at === null) return []
    if (level !== 1 && level !== 2 && level !== 3) return []
    return [{ text: text.slice(0, 120), level, top: Math.max(0, at) }]
  })
}
