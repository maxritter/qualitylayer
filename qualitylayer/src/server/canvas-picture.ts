import { runCanvas } from "../core/artifact/canvas.ts"
import type { ArtifactHome } from "../core/artifact/store.ts"
import { readArtifactSource, sourceRevision } from "../core/artifact/workspace.ts"
import { pictureProblem } from "../core/plan-export-picture.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { withoutBridge } from "./artifact-bridge.ts"
import { artifactPage } from "./artifacts-locate.ts"
import { findChrome, NO_CHROME, renderArtifacts } from "./render.ts"

/** The artifact page a canvas shows. */
type CanvasTarget = { home: ArtifactHome; id: string; file: string }

// A closed tab can abort its HTTP request before its renderer exits. Keep the
// worker slot until Chrome has really finished, across every workspace.
type Waiting = { cancel: () => void; start: () => void }
const waiting = new Set<Waiting>()
let drawing = 0
export async function captureSlot<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw Error("Capture cancelled.")
  if (drawing >= 2) {
    if (waiting.size >= 24) throw Error("Captures are busy. Refresh the preview in a moment.")
    await new Promise<void>((resolve, reject) => {
      const job = {
        start: () => {
          signal?.removeEventListener("abort", job.cancel)
          resolve()
        },
        cancel: () => {
          waiting.delete(job)
          reject(Error("Capture cancelled."))
        },
      }
      waiting.add(job)
      signal?.addEventListener("abort", job.cancel, { once: true })
    })
  } else drawing++
  try {
    if (signal?.aborted) throw Error("Capture cancelled.")
    return await work()
  } finally {
    const next = waiting.values().next().value
    if (next) {
      waiting.delete(next)
      next.start()
    } else drawing--
  }
}

export async function canvasPicture(
  ctx: Ctx,
  target: CanvasTarget,
  input: URLSearchParams,
  options: { full?: boolean; signal?: AbortSignal } = {},
) {
  try {
    return await captureSlot(
      () => drawCanvas(ctx, target, input, options.full ?? false),
      options.signal,
    )
  } catch (cause) {
    return err({
      code: "bad_args",
      message: cause instanceof Error ? cause.message : "Refresh this preview.",
    })
  }
}

const fail = (message: string) => err({ code: "bad_args", message })

const inRange = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max

/** The frame and size the query asks for, or null when one of them is out of bounds. */
function parseCanvasQuery(input: URLSearchParams) {
  const viewportHeight = input.has("viewportHeight")
    ? Number(input.get("viewportHeight"))
    : undefined
  const width = Number(input.get("width")),
    section = input.get("section") || undefined,
    state = input.get("state") || undefined
  const validSize =
    inRange(width, 240, 4000) &&
    (viewportHeight === undefined || inRange(viewportHeight, 100, 1200))
  const validFrame =
    (!section || /^[A-Za-z][A-Za-z0-9_-]{0,159}$/.test(section)) && (!state || state.length <= 40)
  return validSize && validFrame ? { viewportHeight, width, section, state } : null
}

type Source = Result<{ html: string; revision: string }>

async function originalSource(ctx: Ctx, target: CanvasTarget): Promise<Source> {
  const { home, id, file } = target
  const read = await readArtifactSource(ctx, target.home, target.file)
  if (!read.ok) return read
  const page = await artifactPage(ctx, home.scope, id, file)
  if (!page.ok) return page
  return ok({ html: withoutBridge(page.data.html), revision: read.data.revision })
}

async function variationSource(
  ctx: Ctx,
  { home, file }: CanvasTarget,
  variant: string,
): Promise<Source> {
  const result = await runCanvas(ctx, home, file)
  if (!result.ok) return result
  const v = result.data.variations.find((v) => v.id === variant)
  if (!v) return fail("Select a saved variation.")
  return ok({ html: v.html, revision: v.revision })
}

/** The packed page of the original or a saved variation, at the revision the query names. */
async function canvasSource(
  ctx: Ctx,
  target: CanvasTarget,
  variant: string,
  revision: string | null,
): Promise<Source> {
  const source =
    variant === "original"
      ? await originalSource(ctx, target)
      : await variationSource(ctx, target, variant)
  return source.ok && source.data.revision !== revision
    ? fail("The design changed. Refresh the canvas.")
    : source
}

async function renderPicture(
  chrome: string,
  html: string,
  query: NonNullable<ReturnType<typeof parseCanvasQuery>>,
  theme: string | null,
  full: boolean,
): Promise<Result<Uint8Array>> {
  const { viewportHeight, width, section, state } = query
  const scale = full ? 1 : Math.min(1, 560 / width)
  const [png] = await renderArtifacts(
    chrome,
    [
      {
        html,
        spec: {
          state,
          section,
          width,
          scale,
          theme: theme === "dark" ? "dark" : "light",
          requireVisibleContent: true,
          ...(full ? { refuseClipped: true } : { height: viewportHeight ?? 1200 }),
        },
      },
    ],
    { maxPixels: full ? 24000000 : 6000000, maxBytes: full ? 7200000 : 4000000, timeoutMs: 15000 },
  )
  if (!png || png instanceof Error || pictureProblem(png))
    return fail(
      png instanceof Error ? png.message : "This preview is empty. Open the source to check it.",
    )
  return ok(png)
}

/** Why the original changed while it was captured, or null when it held still. */
async function changedDuringCapture(
  ctx: Ctx,
  target: CanvasTarget,
  captured: { html: string; revision: string },
  full: boolean,
): Promise<string | null> {
  const { home, id, file } = target
  const after = await readArtifactSource(ctx, target.home, target.file)
  if (!after.ok || after.data.revision !== captured.revision)
    return "The design changed during capture. Refresh the canvas."
  if (!full) return null
  const page = await artifactPage(ctx, home.scope, id, file)
  return !page.ok || withoutBridge(page.data.html) !== captured.html
    ? "A linked file changed during capture. Refresh the design."
    : null
}

async function drawCanvas(ctx: Ctx, target: CanvasTarget, input: URLSearchParams, full: boolean) {
  const chrome = findChrome((key) => ctx.env.get(key))
  if (!chrome) return fail(NO_CHROME)
  const query = parseCanvasQuery(input)
  if (!query) return fail("Choose an existing frame and size.")
  const variant = input.get("source") ?? "original"
  const source = await canvasSource(ctx, target, variant, input.get("revision"))
  if (!source.ok) return source
  const { html } = source.data
  const png = await renderPicture(chrome, html, query, input.get("theme"), full)
  if (!png.ok) return png
  const changed =
    variant === "original" ? await changedDuringCapture(ctx, target, source.data, full) : null
  const base64 = Buffer.from(png.data).toString("base64")
  return changed
    ? fail(changed)
    : ok({
        ...(full ? { packedHtml: html } : {}),
        packedRevision: sourceRevision(html),
        image: `data:image/png;base64,${base64}`,
        digest: sourceRevision(base64),
      })
}
