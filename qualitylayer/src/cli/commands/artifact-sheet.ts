// The pictures of `artifact check --render` side by side: each width in light and dark, the page's whole
// height, so the agent that drew the page looks once. A long page comes in parts, one below the other:
// scaled into one picture nobody could read it.

import { basename, dirname, join } from "node:path"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import type { Ctx } from "../../ctx.ts"
import { writePicture } from "../../server/render.ts"
import { drawViews, shotOutputPath } from "./artifact-render.ts"
import type { Where } from "./artifact-shared.ts"

type View = Awaited<ReturnType<typeof drawViews>>[number]
type Column = { label: string; source: string; width: number; height: number }

const GAP = 24
const LABEL = 24
/** About what a model sees of a picture on its longer side; more is scaled down until the text is gone. */
const SIDE = 2000
const PARTS_MAX = 6

/** A PNG's size stands in its header: the layout knows the height before the picture is decoded. */
const sizeOf = (png: Uint8Array): { width: number; height: number } => {
  const header = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return { width: header.getUint32(16), height: header.getUint32(20) }
}

/** The views as columns that fill the sheet's width together, each in its own proportions. */
function columnsOf(drawn: readonly View[]): Column[] {
  const views = drawn.flatMap(({ png, width, theme }) =>
    png instanceof Error ? [] : [{ png, theme, asked: width, ...sizeOf(png) }],
  )
  const whole = views.reduce((sum, { width }) => sum + width, 0)
  const scale = Math.min(1, (SIDE - GAP * (views.length + 1)) / whole)
  return views.map(({ png, theme, asked, width, height }) => ({
    label: `${asked} px, ${theme}`,
    source: `data:image/png;base64,${Buffer.from(png).toString("base64")}`,
    width: Math.floor(width * scale),
    height: Math.floor(height * scale),
  }))
}

/** Part `at` of `parts`: every column shows the same share of its own height. */
function partHtml(columns: readonly Column[], at: number, parts: number): string {
  const figures = columns.map(({ label, source, width, height }) => {
    const share = height / parts
    return `<figure style="width:${width}px"><figcaption>${label}${parts > 1 ? `, part ${at + 1} of ${parts}` : ""}</figcaption><div style="height:${Math.ceil(share)}px"><img src="${source}" style="width:${width}px;height:${height}px;margin-top:${-Math.floor(share * at)}px"></div></figure>`
  })
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sheet</title><style>body{margin:0;padding:${GAP}px;display:flex;gap:${GAP}px;align-items:flex-start;background:#7a7a7a;font:600 15px/${LABEL}px system-ui;color:#fff}figure{margin:0;flex:none}div{overflow:hidden}img{display:block}</style></head><body>${figures.join("")}</body></html>`
}

/** The page of a folder as `--page` names it; null for the page the artifact opens with. */
function innerPage({ name, path, folder }: ArtifactFile): string | null {
  const page = basename(path, ".html")
  return folder === undefined || ["index", name].includes(page) ? null : page
}

/** The command that draws this page alone, at full size. */
export function shotCommand(entry: ArtifactFile): string {
  const page = innerPage(entry)
  return `qualitylayer artifact shot ${entry.name}${page === null ? "" : ` --page ${page}`}`
}

/** Earlier pictures of the page would be read as the present one: its sheets, and whole-page shots older than its source. */
async function dropEarlier(ctx: Ctx, folder: string, stem: string, source: string): Promise<void> {
  const changed = (await ctx.fs.stat?.(source))?.mtimeMs ?? 0
  for (const file of await ctx.fs.readdir(folder)) {
    if (!file.startsWith(`${stem}-`)) continue
    const rest = file.slice(stem.length)
    const path = join(folder, file)
    const stale =
      /^-sheet(-\d+)?\.png$/.test(rest) ||
      (/^-(light|dark)-\d+\.png$/.test(rest) &&
        ((await ctx.fs.stat?.(path))?.mtimeMs ?? changed) < changed)
    if (stale) await ctx.fs.remove(path)
  }
}

/** The drawn views in as few pictures as stay readable; their paths, none when nothing was drawn. */
export async function saveSheets(
  ctx: Ctx,
  chrome: string,
  of: { at: Where; home: ArtifactHome; entry: ArtifactFile },
  drawn: readonly View[],
): Promise<string[]> {
  const columns = columnsOf(drawn)
  if (columns.length === 0) return []
  const tallest = Math.max(...columns.map(({ height }) => height))
  const parts = Math.min(PARTS_MAX, Math.max(1, Math.ceil(tallest / (SIDE - GAP * 2 - LABEL))))
  const width = columns.reduce((sum, column) => sum + column.width + GAP, GAP)
  const height = Math.ceil(tallest / parts) + GAP * 2 + LABEL
  const page = innerPage(of.entry)
  const stem = `${of.entry.name}${page === null ? "" : `-${page}`}`
  const view = { width, theme: "light" as const }
  const folder = dirname(shotOutputPath(ctx, { ...of, flags: {}, view }))
  await ctx.fs.mkdir(folder)
  await dropEarlier(ctx, folder, stem, of.entry.path)
  const paths: string[] = []
  for (let at = 0; at < parts; at++) {
    const [sheet] = await drawViews(chrome, partHtml(columns, at, parts), [view], { height })
    if (sheet === undefined || sheet.png instanceof Error) continue
    const path = join(folder, `${stem}-sheet${parts > 1 ? `-${at + 1}` : ""}.png`)
    await writePicture(path, sheet.png)
    paths.push(path)
  }
  return paths
}
