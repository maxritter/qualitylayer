// The pictures of `artifact check --render` in one: each width in light and dark, side by side, so the
// agent that drew the page looks once.

import { basename, dirname, join } from "node:path"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import type { Ctx } from "../../ctx.ts"
import { writePicture } from "../../server/render.ts"
import type { drawViews } from "./artifact-render.ts"
import { drawViews as draw, shotOutputPath } from "./artifact-render.ts"
import type { Where } from "./artifact-shared.ts"

type Drawn = Awaited<ReturnType<typeof drawViews>>

const GAP = 24
/** Wider than this an agent's own reader shrinks the picture until its text is gone. */
const SHEET_WIDTH = 2000

function sheetHtml(drawn: Drawn, width: number): string {
  const parts = drawn.flatMap(({ png, width: each, theme }) =>
    png instanceof Error
      ? []
      : [
          `<figure style="flex:${each}"><figcaption>${each} px, ${theme}</figcaption><img src="data:image/png;base64,${Buffer.from(png).toString("base64")}"></figure>`,
        ],
  )
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sheet</title><style>body{margin:0;padding:${GAP}px;width:${width}px;box-sizing:border-box;display:flex;gap:${GAP}px;align-items:flex-start;background:#7a7a7a;font:600 15px/1.6 system-ui;color:#fff}figure{margin:0;min-width:0}img{display:block;width:100%}</style></head><body>${parts.join("")}</body></html>`
}

/** Every drawn view in one picture; its path, or null when nothing could be drawn. */
export async function saveSheet(
  ctx: Ctx,
  chrome: string,
  of: { at: Where; home: ArtifactHome; entry: ArtifactFile },
  drawn: Drawn,
): Promise<string | null> {
  const whole = drawn.reduce((sum, { width }) => sum + width, 0) + GAP * (drawn.length + 1)
  const width = Math.min(whole, SHEET_WIDTH)
  const [sheet] = await draw(chrome, sheetHtml(drawn, width), [{ width, theme: "light" }], {})
  if (sheet === undefined || sheet.png instanceof Error) return null
  const beside = shotOutputPath(ctx, { ...of, flags: {}, view: { width, theme: "light" } })
  const page = basename(of.entry.path, ".html")
  const path = join(
    dirname(beside),
    `${of.entry.name}${page === "index" || page === of.entry.name ? "" : `-${page}`}-sheet.png`,
  )
  await ctx.fs.mkdir(dirname(path))
  await writePicture(path, sheet.png)
  return path
}
