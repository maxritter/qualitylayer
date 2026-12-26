// Value formatting and gallery source checks for the QL Component Protocol v1.0.0 renderer.

import { ownValue } from "../../core/own-value.ts"
import type { RenderValueFormat } from "../../factory-contracts.ts"

function formatDurationMs(value: number): string {
  if (value < 1000) return `${Math.round(value)} ms`
  const seconds = value / 1000
  if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`
  const minutes = Math.floor(seconds / 60)
  const rem = Math.round(seconds % 60)
  return rem === 0 ? `${minutes} m` : `${minutes} m ${rem} s`
}

function formatBytes(value: number): string {
  const units = ["B", "KiB", "MiB", "GiB"]
  let n = Math.abs(value)
  let unit = 0
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024
    unit += 1
  }
  const sign = value < 0 ? "-" : ""
  return `${sign}${unit === 0 ? Math.round(n) : n.toFixed(n < 10 ? 1 : 0)} ${units[unit]}`
}

function formatDateValue(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString().slice(0, 10)
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? value : new Date(parsed).toISOString().slice(0, 10)
  }
  return ""
}

function formatPercent(value: number): string {
  const pct = value >= 0 && value <= 1 ? value * 100 : value
  return `${Number.isInteger(pct) ? pct : Number(pct.toFixed(1))}%`
}

const NUMBER_FORMATS: Partial<Record<RenderValueFormat, (value: number) => string>> = {
  number: (value) => value.toLocaleString("en-US"),
  percent: formatPercent,
  "duration-ms": formatDurationMs,
  bytes: formatBytes,
}

function stringifyOrEmpty(value: object): string {
  try {
    return JSON.stringify(value)
  } catch {
    return ""
  }
}

/** Format a scalar value according to a RenderValueFormat. */
export function formatRenderValue(value: unknown, format: RenderValueFormat = "text"): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "object") return stringifyOrEmpty(value)
  if (format === "date") return formatDateValue(value)
  const formatNumber = ownValue(NUMBER_FORMATS, format)
  if (formatNumber === undefined) return String(value)
  const n = Number(value)
  return Number.isFinite(n) ? formatNumber(n) : String(value)
}

const INLINE_IMAGE = /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=\s]+$/i

function isRelativeImagePath(path: string): boolean {
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(path)
  if (hasScheme || path.startsWith("/")) return false
  if (path.includes("\\") || path.includes("\0")) return false
  if (path.split("/").includes("..")) return false
  return /\.(?:png|jpe?g|webp|gif|avif|svg)$/i.test(path)
}

/** Validate a gallery image src: allow data:image/* (not SVG scripts) or safe relative paths only. */
export function isSafeGallerySrc(src: unknown): src is string {
  if (typeof src !== "string") return false
  const trimmed = src.trim()
  if (trimmed === "" || trimmed.length > 512 * 1024) return false
  return INLINE_IMAGE.test(trimmed) || isRelativeImagePath(trimmed)
}
