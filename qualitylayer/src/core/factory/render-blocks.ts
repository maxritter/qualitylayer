// The Tier 1 primitives that show one block: diffs, diagrams, callouts and image galleries.
// Browser-safe.

import { escapeMark } from "../text-boundaries.ts"
import { isRecord } from "./plain-record.ts"
import { fieldOf, formatRenderValue } from "./render-value.ts"

export function renderDiff(value: unknown): string {
  if (typeof value === "string") return value ? `\`\`\`diff\n${value.trimEnd()}\n\`\`\`` : ""
  if (isRecord(value)) {
    if (typeof value.unified === "string") return `\`\`\`diff\n${value.unified.trimEnd()}\n\`\`\``
    const before = typeof value.before === "string" ? value.before : ""
    const after = typeof value.after === "string" ? value.after : ""
    const lines = [
      ...before.split("\n").map((l) => `- ${l}`),
      ...after.split("\n").map((l) => `+ ${l}`),
    ]
    return `\`\`\`diff\n${lines.join("\n")}\n\`\`\``
  }
  return ""
}

function safeImageSrc(src: string): string | null {
  const trimmed = src.trim()
  if (!trimmed) return null
  if (/^(?:javascript|vbscript|file):/i.test(trimmed)) return null
  return trimmed
}

export function renderGallery(
  value: unknown,
  itemSpec: { src: string; caption?: string; theme?: string },
): string {
  if (!Array.isArray(value) || value.length === 0) return ""
  return value
    .flatMap((entry) => {
      const rawSrc = formatRenderValue(fieldOf(entry, itemSpec.src))
      const src = safeImageSrc(rawSrc)
      if (!src) return []
      const caption = itemSpec.caption ? formatRenderValue(fieldOf(entry, itemSpec.caption)) : ""
      return [`![${escapeMark(caption, "]")}](${src})`]
    })
    .join("\n\n")
}

export function renderDiagram(value: unknown, syntax: string): string {
  const text = typeof value === "string" ? value.trim() : ""
  return text ? `\`\`\`${syntax}\n${text}\n\`\`\`` : ""
}

export function renderCallout(value: unknown, tone: string): string {
  const text = formatRenderValue(value)
  if (!text) return ""
  const prefix = tone && tone !== "neutral" ? `**${tone.toUpperCase()}**: ` : ""
  return text
    .split("\n")
    .map((line, i) => `> ${i === 0 ? prefix : ""}${line}`)
    .join("\n")
}
