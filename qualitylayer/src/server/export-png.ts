// The PNG pictures an export carries: whole, undamaged and small enough to decode.
import type { ExportInput } from "../core/export/types.ts"
import { crc32 } from "../core/export/zip.ts"

export const MAX_PIXELS = 64_000_000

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
