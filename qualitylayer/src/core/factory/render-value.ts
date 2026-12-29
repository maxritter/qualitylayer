// One value of component data as Markdown text, in the format its render node asks for. Browser-safe.

import type { RenderValueFormat } from "../../factory-contracts.ts"
import { ownValue } from "../own-value.ts"
import { escapeMark } from "../text-boundaries.ts"
import { isRecord } from "./plain-record.ts"

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return String(ms)
  if (ms < 1000) return `${Math.round(ms)} ms`
  const secs = ms / 1000
  if (secs < 60) return `${secs.toFixed(secs < 10 ? 1 : 0)} s`
  const mins = Math.floor(secs / 60)
  const rem = Math.round(secs % 60)
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return String(bytes)
  const units = ["B", "KiB", "MiB", "GiB"]
  let val = bytes
  let idx = 0
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024
    idx++
  }
  return `${idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`
}

const NUMBER_FORMATS: Partial<Record<RenderValueFormat, (value: number) => string>> = {
  number: (value) => (Number.isFinite(value) ? value.toLocaleString("en-US") : String(value)),
  percent: (value) => {
    if (!Number.isFinite(value)) return String(value)
    return `${Number.isInteger(value) ? value : value.toFixed(1)}%`
  },
  "duration-ms": formatDurationMs,
  bytes: formatBytes,
}

function plainText(value: unknown): string {
  if (typeof value === "string") return value
  const isPlain = typeof value === "number" || typeof value === "boolean"
  return isPlain ? String(value) : JSON.stringify(value)
}

/** A code span whose fence is longer than any run of backticks inside: nothing in there can end it. */
function codeSpan(raw: string): string {
  const fence = "`".repeat(1 + Math.max(0, ...(raw.match(/`+/g) ?? []).map((run) => run.length)))
  const space = raw.startsWith("`") || raw.endsWith("`") ? " " : ""
  return `${fence}${space}${raw}${space}${fence}`
}

export function formatRenderValue(value: unknown, format?: RenderValueFormat): string {
  if (value === null || value === undefined) return ""
  const raw = plainText(value)
  if (format === "code" || format === "file") {
    return raw ? codeSpan(raw) : ""
  }
  const formatNumber = format && ownValue(NUMBER_FORMATS, format)
  return typeof value === "number" && formatNumber ? formatNumber(value) : raw
}

export const escapeCell = (text: string): string =>
  escapeMark(text, "|").replace(/\r?\n/g, " ").trim()

export function fieldOf(item: unknown, field: string): unknown {
  return isRecord(item) && Object.hasOwn(item, field) ? item[field] : undefined
}
