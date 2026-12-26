// The picture or the printed file of a page that is loaded and settled.

import type { Send } from "./render-chrome.ts"
import type { ShotDiagnostics, ShotSpec } from "./render-diagnostics.ts"
import type { EvalFn } from "./render-probes.ts"
import { PDF_IMAGE_PAGES_SCRIPT } from "./render-scripts.ts"

/** The tallest picture drawn; a longer page is cut there. */
const MAX_HEIGHT = 16_000
export type TargetBox = { x: number; y: number; w: number; h: number }

export async function capturePdf(
  send: Send,
  sessionId: string,
  evaluate: EvalFn,
  imagePages: boolean | undefined,
): Promise<Uint8Array> {
  if (imagePages && !(await evaluate<boolean>(PDF_IMAGE_PAGES_SCRIPT)))
    throw new Error("The export page exceeds the PDF size limit")
  const printed = (await send(
    "Page.printToPDF",
    {
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: false,
      marginTop: 0,
      marginBottom: 0,
      marginLeft: 0,
      marginRight: 0,
    },
    sessionId,
  )) as { data: string }
  return Uint8Array.from(Buffer.from(printed.data, "base64"))
}

export async function capturePng(
  send: Send,
  sessionId: string,
  spec: ShotSpec,
  box: TargetBox,
): Promise<{ png: Uint8Array; clipped?: ShotDiagnostics["clipped"] }> {
  if (spec.refuseClipped && (box.h > MAX_HEIGHT || box.w > 8_000)) {
    throw new Error("This page is too large for a complete image export; use a paginated document")
  }
  const height = Math.max(
    1,
    Math.min(spec.height ?? Math.ceil(box.h), MAX_HEIGHT, Math.ceil(box.h) || 1),
  )
  const clipped =
    spec.height === undefined && height < Math.ceil(box.h)
      ? { pageHeight: Math.ceil(box.h), capturedHeight: height }
      : undefined
  const shot = (await send(
    "Page.captureScreenshot",
    {
      format: "png",
      captureBeyondViewport: true,
      clip: {
        x: Math.max(0, box.x),
        y: Math.max(0, box.y),
        width: Math.max(1, Math.min(Math.ceil(box.w), 8_000)),
        height,
        scale: spec.scale ?? 1,
      },
    },
    sessionId,
  )) as { data: string }
  return { png: Uint8Array.from(Buffer.from(shot.data, "base64")), clipped }
}
