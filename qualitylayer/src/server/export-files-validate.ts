import { createHash } from "node:crypto"
import type { ExportInput } from "../core/export/types.ts"
import { crc32 } from "../core/export/zip.ts"

export const MAX_BYTES = 20 * 1024 * 1024
export const MAX_PIXELS = 64_000_000

export const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

export const utf8Bytes = (value: string) => new TextEncoder().encode(value)
export const sha256Hex = (value: Uint8Array | string) =>
  createHash("sha256").update(value).digest("hex")

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)

const EXPORT_FORMATS = new Set(["pdf", "png", "html", "markdown"])

function validateHeader(value: Record<string, unknown>): void {
  const format = String(value.format)
  const validFormat = EXPORT_FORMATS.has(format)
  const validTitle = typeof value.title === "string" && value.title.length <= 500
  const validName = typeof value.name === "string" && value.name.length <= 180
  const validPages =
    Array.isArray(value.pages) &&
    value.pages.length <= 16 &&
    (format === "markdown" || value.pages.length > 0)
  if (!validFormat || !validTitle || !validName || !validPages)
    throw new Error("Choose up to 16 pages and a supported export format")
}

const validWidth = (width: unknown) =>
  typeof width === "number" && Number.isInteger(width) && width >= 240 && width <= 4000

const validSection = (page: Record<string, unknown>) =>
  page.section === undefined ||
  (typeof page.section === "string" &&
    /^[A-Za-z][A-Za-z0-9_-]{0,159}$/.test(page.section) &&
    page.kind !== "document")

function validState(page: Record<string, unknown>): boolean {
  const { state } = page
  if (state === undefined) return true
  const named = typeof state === "string" && state.trim().length > 0 && state.length <= 40
  return named && page.kind !== "document"
}

const validFile = (file: unknown) =>
  file === undefined || (typeof file === "string" && /^[\w.-]{1,160}\.html?$/i.test(file))

function validatePage(page: unknown): void {
  if (!isRecord(page)) throw new Error("Invalid export page")
  const validStrings =
    typeof page.title === "string" && page.title.length <= 500 && typeof page.html === "string"
  const validKind = page.kind === undefined || page.kind === "document"
  const checks = [
    validState(page),
    validStrings,
    validWidth(page.width),
    validKind,
    validSection(page),
    validFile(page.file),
  ]
  if (!checks.every(Boolean)) throw new Error("Invalid export page")
}

function isValidExportAsset(asset: unknown, maxBase64: number): asset is { name: string } {
  if (!isRecord(asset) || typeof asset.name !== "string" || typeof asset.base64 !== "string")
    return false
  if (asset.type !== "image/png" || asset.base64.length > maxBase64) return false
  return /^[a-z0-9][a-z0-9._-]{0,120}\.png$/i.test(asset.name)
}

function validateAssets(assets: unknown): void {
  if (assets === undefined) return
  if (!Array.isArray(assets) || assets.length > 128) throw new Error("Too many export pictures")
  const maxBase64 = Math.ceil(MAX_BYTES / 3) * 4
  const names = new Set<string>()
  for (const asset of assets) {
    if (!isValidExportAsset(asset, maxBase64))
      throw new Error("Export pictures must be named PNG files")
    const key = asset.name.toLowerCase()
    if (names.has(key)) throw new Error("Duplicate export picture name")
    names.add(key)
  }
}

export function parseExportInput(value: unknown): ExportInput {
  if (!isRecord(value)) throw new Error("Choose up to 16 pages and a supported export format")
  validateHeader(value)
  for (const page of value.pages as unknown[]) validatePage(page)
  if (value.markdown !== undefined && typeof value.markdown !== "string")
    throw new Error("Invalid Markdown document")
  // Without a document of their own, the pages are written out as text.
  const written = typeof value.markdown === "string" && value.markdown.trim() !== ""
  if (value.format === "markdown" && !written && (value.pages as unknown[]).length === 0)
    throw new Error("The export has no Markdown document")
  if (value.copy !== undefined && (value.copy !== true || value.format !== "markdown" || written))
    throw new Error("Only a page is copied as formatted text")
  if (
    value.revision !== undefined &&
    (typeof value.revision !== "string" || !/^[a-f0-9]{64}$/.test(value.revision))
  )
    throw new Error("Invalid export revision")
  validateAssets(value.assets)
  if (utf8Bytes(JSON.stringify(value)).length > MAX_BYTES)
    throw new Error("Export input exceeds 20 MiB")
  return value as ExportInput
}

export function pngSize(picture: Uint8Array): { width: number; height: number } {
  if (
    picture.length < 24 ||
    Buffer.from(picture.subarray(0, 8)).toString("hex") !== "89504e470d0a1a0a" ||
    Buffer.from(picture.subarray(12, 16)).toString() !== "IHDR"
  )
    throw new Error("An export picture is not a PNG")
  const view = new DataView(picture.buffer, picture.byteOffset, picture.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (!width || !height || width * height > MAX_PIXELS)
    throw new Error("An export picture is too large")
  verifyPngChunks(picture, view)
  return { width, height }
}

function verifyPngChunks(picture: Uint8Array, view: DataView): void {
  let image = false
  let ended = false
  for (let at = 8; at < picture.length; ) {
    if (at + 12 > picture.length) throw new Error("An export PNG is incomplete")
    const length = view.getUint32(at)
    const end = at + length + 12
    if (
      end > picture.length ||
      crc32(picture.subarray(at + 4, end - 4)) !== view.getUint32(end - 4)
    )
      throw new Error("An export PNG is damaged")
    const kind = Buffer.from(picture.subarray(at + 4, at + 8)).toString()
    if (kind === "IDAT") image = true
    if (kind === "IEND") {
      ended = length === 0 && end === picture.length
      break
    }
    at = end
  }
  if (!image || !ended) throw new Error("An export PNG is incomplete")
}

export function suppliedAssets(input: ExportInput) {
  let pixels = 0
  return (input.assets ?? []).map((asset) => {
    const picture = Buffer.from(asset.base64, "base64")
    if (picture.toString("base64") !== asset.base64)
      throw new Error("Invalid export picture encoding")
    const size = pngSize(picture)
    pixels += size.width * size.height
    if (pixels > MAX_PIXELS) throw new Error("Export pictures exceed the pixel limit")
    return { name: `assets/${asset.name}`, bytes: picture }
  })
}
