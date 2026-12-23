// plan export --out <folder> [--task <task>] · plan export --format html|pdf|markdown (document-export.ts)
// Thin wiring over core/plan-export: finds this machine's Chrome for the pictures and the Mermaid
// bundle the App serves for the diagrams. It reads the task and writes only the new folder.

import { geistFromStylesheet } from "../../core/docs/mermaid-style.ts"
import { NAMES } from "../../core/docs/names.ts"
import { exportPlan, type Renderer } from "../../core/plan-export.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import { findChrome, NO_CHROME, renderArtifacts } from "../../server/render.ts"
import { documentExportCmd, documentExportUsage } from "./document-export.ts"
import { parseArgs, requireTask } from "./shared.ts"

export const EXPORT_USAGE = `usage: qualitylayer plan export --out <folder> [--task <task>] (writes ${NAMES.plan} and assets/ with relative links for reading outside QualityLayer; lists every asset it could not capture) · ${documentExportUsage("plan")}`

/** Pictures drawn by Chrome; without one, every picture is the reason there is none. */
export function chromeRenderer(ctx: Ctx): Renderer {
  const chrome = findChrome((name) => ctx.env.get(name))
  return async (jobs) => {
    if (chrome === null) return jobs.map(() => new Error(NO_CHROME))
    const reported: string[] = jobs.map(() => "")
    const pictures = await renderArtifacts(
      chrome,
      jobs.map((job, index) => ({
        html: job.html,
        spec: {
          width: job.width,
          theme: "light" as const,
          ...(job.section !== undefined ? { section: job.section } : {}),
          requireVisibleContent: true,
          onDiagnostics: (found) => {
            reported[index] = found.errors[0] ?? ""
          },
        },
      })),
    )
    return pictures.map((picture, index) =>
      picture instanceof Error && reported[index]
        ? new Error(`${picture.message} (${reported[index]})`)
        : picture,
    )
  }
}

/** The App's Geist, from the stylesheet it ships; a checkout that has not built its UI has none. */
export async function appFont(): Promise<string | null> {
  try {
    const { UI_CSS_PATH } = await import("../../server/ui-assets.ts")
    return geistFromStylesheet(await Bun.file(UI_CSS_PATH).text())
  } catch {
    return null
  }
}

/** The App's Mermaid bundle; a checkout that has not built its UI has none. */
export async function mermaidBundle(): Promise<string | null> {
  try {
    const { UI_MERMAID_PATH } = await import("../../server/ui-assets.ts")
    return await Bun.file(UI_MERMAID_PATH).text()
  } catch {
    return null
  }
}

export async function exportCmd(ctx: Ctx, rest: string[]): Promise<Result<unknown>> {
  if (rest.some((arg) => /^--format(=|$)/.test(arg))) return documentExportCmd(ctx, "plan", rest)
  const { positional, flags } = parseArgs(rest, ["out"])
  if (typeof flags.out !== "string" || positional.length > 0 || Object.keys(flags).length !== 1)
    return err({ code: "bad_args", message: EXPORT_USAGE })
  const task = await requireTask(ctx)
  if (!task.ok) return task
  return exportPlan(ctx, task.data, {
    out: flags.out,
    render: chromeRenderer(ctx),
    mermaidScript: mermaidBundle,
    font: appFont,
  })
}
