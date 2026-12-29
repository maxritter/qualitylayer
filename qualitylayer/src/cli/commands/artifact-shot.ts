// Artifact rendering (`drawViews`), `artifact shot`, and `readArtifactPage`.

import { dirname } from "node:path"
import { artifactMeta } from "../../core/artifact/format.ts"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import { screenAddress } from "../../core/design/screens.ts"
import { capFolder, SCREEN_ROWS_KEPT } from "../../core/home-caps.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { declaresViews, withAllViews } from "../../server/export-views.ts"
import { findChrome, NO_CHROME, type RenderBudget, writePicture } from "../../server/render.ts"
import { isDesign } from "./artifact-design.ts"
import { drawViews, matrixViews, shotOutputPath, type View } from "./artifact-render.ts"
import {
  type ArtifactFlags,
  badArgs,
  locateArtifact,
  pageOf,
  registeredSource,
  type Where,
  whereArtifact,
} from "./artifact-shared.ts"
import { buildShotResult, type SavedShotPicture } from "./artifact-shot-format.ts"
import { loadAskedHtml } from "./artifact-shot-source.ts"
import { taskOfHome } from "./artifact-stop-page.ts"

export { drawViews, matrixViews }

function validateShotParams(flags: ArtifactFlags): Result<{
  matrix: boolean
  theme: "light" | "dark"
  askedWidth: number
}> {
  const matrix = flags.matrix === true
  const badMatrix =
    flags.matrix !== undefined &&
    (!matrix || flags.width !== undefined || flags.theme !== undefined)
  if (badMatrix || (flags.matrix !== undefined && flags.out !== undefined))
    return badArgs(
      "--matrix draws the authored and compact widths, each light and dark; it does not combine with --width, --theme or --out",
    )
  if (flags.theme !== undefined && flags.theme !== "light" && flags.theme !== "dark")
    return err({ code: "bad_args", message: "--theme is light or dark" })
  const askedWidth = typeof flags.width === "string" ? Number(flags.width) : Number.NaN
  if (
    flags.width !== undefined &&
    !(Number.isInteger(askedWidth) && askedWidth >= 320 && askedWidth <= 4000)
  )
    return err({
      code: "bad_args",
      message: "--width is a whole number of pixels from 320 to 4000",
    })
  return ok({ matrix, theme: flags.theme === "dark" ? "dark" : "light", askedWidth })
}

async function saveShotPictures(
  ctx: Ctx,
  input: {
    at: Where
    home: ArtifactHome
    entry: ArtifactFile
    flags: ArtifactFlags
    drawn: Awaited<ReturnType<typeof drawViews>>
  },
): Promise<Result<SavedShotPicture[]>> {
  const { at, home, entry, flags, drawn } = input
  const matrix = flags.matrix === true
  const failed = drawn.find((each) => each.png instanceof Error)
  if (failed && failed.png instanceof Error)
    return badArgs(
      `the artifact could not be drawn${matrix ? ` at ${failed.width}px ${failed.theme}` : ""}: ${failed.png.message}`,
    )
  const pictures: SavedShotPicture[] = []
  for (const each of drawn) {
    if (each.png instanceof Error) continue
    const out = shotOutputPath(ctx, { at, entry, flags, view: each, home })
    await ctx.fs.mkdir(dirname(out))
    await writePicture(out, each.png)
    pictures.push({
      picture: out,
      width: each.width,
      theme: each.theme,
      errors: each.errors,
      blocked: each.blocked,
      ...(each.clipped ? { clipped: each.clipped } : {}),
    })
  }
  const [first] = drawn
  if (flags.out === undefined && first !== undefined)
    await capFolder(
      ctx,
      dirname(shotOutputPath(ctx, { at, entry, flags, view: first, home })),
      SCREEN_ROWS_KEPT,
      (n) => n.endsWith(".png"),
    )
  return ok(pictures)
}

/** Who hears of the page as it was drawn, and what drawing it may cost. */
type Drawing = { onRendered?: (html: string) => void; budget?: RenderBudget }

export async function shotCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
  drawing: Drawing = {},
): Promise<Result<unknown>> {
  const params = validateShotParams(flags)
  if (!params.ok) return params
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  const entryPage = pageOf(found.data.entry, flags.page)
  if (!entryPage.ok) return entryPage
  const chrome = findChrome((n) => ctx.env.get(n))
  if (chrome === null) return err({ code: "bad_args", message: NO_CHROME })
  return renderAndSaveShot(ctx, at, found.data.home, entryPage.data, {
    chrome,
    flags,
    params: params.data,
    ...drawing,
  })
}

/** The pictures asked for. A structured design's page has one look, light, so none is drawn dark. */
function shotViews(
  entry: ArtifactFile,
  params: { matrix: boolean; theme: "light" | "dark" },
  width: number,
  html: string,
): View[] {
  const views: View[] = params.matrix
    ? matrixViews(width, html, entry.file)
    : [{ width, theme: params.theme }]
  return isDesign(entry) ? views.filter((view) => view.theme === "light") : views
}

async function renderAndSaveShot(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  entry: ArtifactFile,
  input: {
    chrome: string
    flags: ArtifactFlags
    params: { matrix: boolean; theme: "light" | "dark"; askedWidth: number }
  } & Drawing,
): Promise<Result<unknown>> {
  const { chrome, flags, params, onRendered, budget } = input
  if (isDesign(entry) && params.theme === "dark")
    return err({
      code: "bad_args",
      message: "A structured design is drawn in light only. Leave out --theme.",
    })
  const section = typeof flags.section === "string" ? flags.section : undefined
  const shot = { home, entry, task: taskOfHome(at, home) }
  const loaded = await loadAskedHtml(ctx, shot, flags, section)
  if (!loaded.ok) return loaded
  const { packing } = loaded.data
  if (flags.views !== undefined && (flags.views !== true || !declaresViews(loaded.data.html)))
    return badArgs(
      `--views takes no value and shows every side of a switch; ${entry.name} marks none with data-ql-view="<caption>"`,
    )
  const shown = flags.views === true ? withAllViews(loaded.data.html) : loaded.data.html
  const html = flags.clean === true ? withoutPrototypeControls(shown) : shown
  const width = Number.isFinite(params.askedWidth)
    ? params.askedWidth
    : (artifactMeta(html).width ?? 1280)
  // A design's screen address already chose what its page holds.
  const part = isDesign(entry) && section && screenAddress(section) ? undefined : section
  const query = typeof flags.query === "string" ? flags.query : undefined
  const views = shotViews(entry, params, width, html)
  const drawn = await drawViews(
    chrome,
    html,
    views,
    {
      ...(query !== undefined ? { query } : {}),
      ...(part !== undefined ? { section: part } : {}),
      ...(budget !== undefined ? { budget } : {}),
    },
    onRendered,
  )
  const saved = await saveShotPictures(ctx, { at, home, entry, flags, drawn })
  if (!saved.ok) return saved
  return buildShotResult({
    entry,
    scope: home.scope,
    saved: saved.data,
    matrix: params.matrix,
    packing,
    hasPage: flags.page !== undefined,
    query,
    section,
    ...(flags.views !== true && declaresViews(loaded.data.html) ? { note: ONE_SIDE } : {}),
  })
}

const ONE_SIDE =
  "The picture shows each switch as the page opens. --views shows every side of its switches in one picture."

/** `--clean`: parts the page marks `data-ql-controls` (prototype switches, not the design) stay out of the picture. */
export function withoutPrototypeControls(html: string): string {
  const style = "<style data-ql-shot-clean>[data-ql-controls]{display:none!important}</style>"
  return /<\/head>/i.test(html) ? html.replace(/<\/head>/i, `${style}</head>`) : `${style}${html}`
}

/** Resolve an artifact page without showing it, changing its revision or opening the App. */
export async function readArtifactPage(ctx: Ctx, name: string, page?: string) {
  const at = await whereArtifact(ctx, false)
  if (!at.ok) return at
  const found = await locateArtifact(ctx, at.data, name, false)
  if (!found.ok) return found
  const selected = pageOf(found.data.entry, page)
  if (!selected.ok) return selected
  const source = await registeredSource(ctx, selected.data)
  if (!source.ok || !/<script\b/i.test(source.data.html)) return source
  let html = source.data.html
  const drawn = await shotCmd(ctx, at.data, name, page === undefined ? {} : { page }, {
    onRendered: (rendered) => {
      html = rendered
    },
  })
  return drawn.ok ? ok({ ...source.data, html }) : drawn
}
