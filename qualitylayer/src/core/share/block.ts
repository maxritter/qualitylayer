// The data block in a shared or exported page: a script element no browser runs, holding JSON, packed
// with gzip and written as base64, so nothing in it can close the element. It is added after the page
// is finished and taken out before the page is stored.

import { createGunzip, gzipSync } from "node:zlib"
import { ok, type Result } from "../../ctx.ts"
import { beforeBodyEnd } from "../export/theme-toggle.ts"
import { type Span, spansOf, withoutSpans } from "../spans.ts"
import { withoutCommentLayer } from "./comment-layer.ts"
import { SHARE_PACKED_MAX_BYTES, SHARE_UNPACKED_MAX_BYTES } from "./limits.ts"
import { BUNDLE_TYPE } from "./link.ts"
import { damaged, shareRefused } from "./refusal.ts"

export { BUNDLE_TYPE }

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

/** The block for `value`, or null when it is larger than a page may carry. */
export function packBlock(value: unknown): string | null {
  const text = Buffer.from(JSON.stringify(value))
  if (text.length > SHARE_UNPACKED_MAX_BYTES) return null
  const packed = gzipSync(text, { level: 9 })
  return packed.length > SHARE_PACKED_MAX_BYTES
    ? null
    : `<script type="${BUNDLE_TYPE}">${packed.toString("base64")}</script>`
}

export const withBlock = (html: string, block: string): string => beforeBodyEnd(html, block)

/** As `packBlock` writes it, and as a page keeps it that another program saved again. */
const BLOCK = new RegExp(
  `<script\\s[^<>]{0,200}?${BUNDLE_TYPE.replaceAll(".", "\\.")}["']?[^<>]{0,200}>`,
  "i",
)
const END = "</script>"

/**
 * The page as it was before it was shared, and the text of each block it had. They are found by their
 * text: what a block holds has no `<`, and the page around it is somebody else's, not to be parsed for it.
 */
export function splitBlocks(shared: string): { page: string; blocks: string[] } {
  const html = withoutCommentLayer(shared)
  if (!html.toLowerCase().includes(BUNDLE_TYPE)) return { page: html, blocks: [] }
  const inside = ({ from, to }: Span) => html.slice(html.indexOf(">", from) + 1, to - END.length)
  // One that a comment, a script or an attribute holds as text has more of that text in it or behind it.
  const places = spansOf(html, BLOCK, END).filter(
    (span) => !inside(span).includes("<") && /^\s*(?:<|$)/.test(html.slice(span.to, span.to + 200)),
  )
  const blocks = places.map(inside)
  return { page: withoutSpans(html, places), blocks }
}

/** Unpacks up to the limit and stops there: a small block can claim to hold gigabytes. */
function unpack(packed: Buffer): Promise<Buffer | "too_large" | "damaged"> {
  return new Promise((resolve) => {
    const gunzip = createGunzip({ chunkSize: 64 * 1024 })
    const chunks: Buffer[] = []
    let size = 0
    gunzip.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size <= SHARE_UNPACKED_MAX_BYTES) {
        chunks.push(chunk)
        return
      }
      chunks.length = 0
      gunzip.destroy()
      resolve("too_large")
    })
    gunzip.on("error", () => resolve("damaged"))
    gunzip.on("end", () => resolve(Buffer.concat(chunks)))
    gunzip.end(packed)
  })
}

const tooLarge = () => shareRefused("too_large", "This page holds more than QualityLayer opens.")

function parsed(json: Buffer): Result<unknown> {
  try {
    return ok(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json)) as unknown)
  } catch {
    return damaged("it cannot be read")
  }
}

/** What a block holds, as plain data nobody has checked yet. */
export async function readBlock(text: string): Promise<Result<unknown>> {
  const base64 = text.trim()
  if (base64.length > (SHARE_PACKED_MAX_BYTES * 4) / 3 + 4) return tooLarge()
  const json = BASE64.test(base64) ? await unpack(Buffer.from(base64, "base64")) : "damaged"
  if (json === "too_large") return tooLarge()
  return json === "damaged" ? damaged("it cannot be unpacked") : parsed(json)
}
