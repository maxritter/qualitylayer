// A page that opens and shows nothing: `artifact check --render` reports it, `artifact open` and
// `artifact show` say it in their reply.

import { artifactMeta } from "../../core/artifact/format.ts"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import type { Ctx } from "../../ctx.ts"
import { findChrome, RenderTimeout, type ShotDiagnostics } from "../../server/render.ts"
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
/** An agent waits for the reply. A blank page is looked at for 2 s in each theme, so this is not less. */
export const LOOKS_WITHIN_S = 10

const unknown = (name: string, why: string) =>
  ` ${why}, so whether it shows anything is not known. Look with qualitylayer artifact check ${name} --render.`

/** What the drawn views tell of the page: "" when it shows something in both. */
function drawnWords(name: string, drawn: readonly (Pick<View, "theme"> & ShotDiagnostics)[]) {
  if (drawn.some((view) => view.unresponsive)) return unknown(name, "The page stopped answering")
  const blank = drawn.filter((view) => view.blank !== undefined)
  const [first] = blank
  if (first === undefined) return ""
  const where = blank.length === drawn.length ? "in light and dark" : `in ${first.theme}`
  return ` It shows nothing ${where}: ${blankWords(first)}. Fix it, then run qualitylayer artifact check ${name} --render.`
}

/**
 * The page drawn as the App shows it, in both themes: a sentence for the reply when nothing shows or
 * no answer came in time, else "". Without a browser, or when it cannot be drawn, nothing is said.
 */
export async function blankNotice(
  ctx: Ctx,
  at: Where,
  { home, entry }: { home: ArtifactHome; entry: ArtifactFile },
  /** One command waits once, however often it draws. */
  until = Date.now() + LOOKS_WITHIN_S * 1000,
): Promise<string> {
  const chrome = findChrome((name) => ctx.env.get(name))
  if (chrome === null || isDesign(entry)) return ""
  const late = `Chrome did not draw the page within ${LOOKS_WITHIN_S} s`
  const timeoutMs = until - Date.now()
  if (timeoutMs <= 0) return unknown(entry.name, late)
  try {
    const page = await loadShotHtml(ctx, entry, undefined, taskOfHome(at, home))
    if (!page.ok) return ""
    const width = artifactMeta(page.data.html).width ?? 1280
    const views: View[] = THEMES.map((theme) => ({ width, theme }))
    const drawn = await drawViews(chrome, page.data.html, views, {
      ...{ height: 900, probeBlank: true },
      budget: { timeoutMs },
    })
    return drawnWords(entry.name, drawn)
  } catch (cause) {
    return cause instanceof RenderTimeout ? unknown(entry.name, late) : ""
  }
}
