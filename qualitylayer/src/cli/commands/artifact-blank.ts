// A page that opens and shows nothing: `artifact check --render` reports it, `artifact open` and
// `artifact show` say it in their reply.

import { artifactMeta } from "../../core/artifact/format.ts"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import type { Ctx } from "../../ctx.ts"
import { findChrome, type ShotDiagnostics } from "../../server/render.ts"
import { isDesign } from "./artifact-design.ts"
import { drawViews, loadShotHtml, type View } from "./artifact-render.ts"
import type { Where } from "./artifact-shared.ts"
import { taskOfHome } from "./artifact-stop-page.ts"

export function blankWords({ blank, errors }: Pick<ShotDiagnostics, "blank" | "errors">): string {
  const causes = [blank, errors[0] && `a script failed (${errors[0]})`].filter(Boolean)
  const likely = causes.length > 0 ? `; likely cause: ${causes.join(", and ")}` : ""
  return `the page has content and shows nothing a person can see${likely}`
}

const THEMES = ["light", "dark"] as const

/**
 * The page drawn as the App shows it, in both themes: a sentence for the reply when nothing shows, else
 * "". Without a browser, or when it cannot be drawn, nothing is known and nothing is said.
 */
export async function blankNotice(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  entry: ArtifactFile,
): Promise<string> {
  const chrome = findChrome((name) => ctx.env.get(name))
  if (chrome === null || isDesign(entry)) return ""
  try {
    const page = await loadShotHtml(ctx, entry, undefined, taskOfHome(at, home))
    if (!page.ok) return ""
    const width = artifactMeta(page.data.html).width ?? 1280
    const views: View[] = THEMES.map((theme) => ({ width, theme }))
    const drawn = await drawViews(chrome, page.data.html, views, { height: 900, probeBlank: true })
    const blank = drawn.filter((view) => view.blank !== undefined)
    const [first] = blank
    if (first === undefined) return ""
    const where = blank.length === views.length ? "in light and dark" : `in ${first.theme}`
    return ` It shows nothing ${where}: ${blankWords(first)}. Fix it, then run qualitylayer artifact check ${entry.name} --render.`
  } catch {
    return ""
  }
}
