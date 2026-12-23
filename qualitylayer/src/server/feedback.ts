// The App's side of a report: the diagnostics the sheet shows, and puts at the foot of the GitHub issue
// the person opens. They are built here from what the page names (its kind of page, its error counts)
// and this machine; the page never sends a version or a system of its own, and never a free-form page.

import { buildDiagnostics } from "../core/feedback/diagnostics.ts"
import type { Diagnostics } from "../core/feedback/words.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"

/** The diagnostics as the issue would carry them. */
export async function diagnosticsPreview(
  ctx: Ctx,
  body: Record<string, unknown>,
): Promise<Result<{ diagnostics: Diagnostics }>> {
  return ok({ diagnostics: await buildDiagnostics(ctx, body) })
}
