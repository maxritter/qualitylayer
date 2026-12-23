// `qualitylayer feedback "<description>" --title "<title>" [--idea]`: the address of a prefilled
// GitHub issue, with this machine's App and system details at its foot. The person opens it and
// submits it on GitHub themselves; QualityLayer sends nothing.

import { buildDiagnostics } from "../../core/feedback/diagnostics.ts"
import { issueUrl } from "../../core/feedback/issue.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"

const USAGE = 'usage: qualitylayer feedback "<description>" --title "<title>" [--idea]'

export async function feedbackCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const words: string[] = []
  let title = ""
  let kind: "bug" | "idea" = "bug"
  for (let index = 0; index < args.length; index++) {
    const value = args[index] ?? ""
    if (value === "--title") {
      const next = args[++index]
      if (next === undefined)
        return err({ code: "bad_args", message: `--title needs a value. ${USAGE}` })
      title = next
    } else if (value === "--idea") kind = "idea"
    else if (value.startsWith("--"))
      return err({ code: "bad_args", message: `unknown option ${value}. ${USAGE}` })
    else words.push(value)
  }
  const description = words.join(" ")
  if (title.trim() === "" && description.trim() === "")
    return err({ code: "bad_args", message: USAGE })
  const url = issueUrl({ kind, title, description, diagnostics: await buildDiagnostics(ctx, {}) })
  return ok({
    url,
    printed: `Opening this address sends GitHub your text, the QualityLayer, OS and agent versions and the recent error count, before you submit the issue there:\n${url}`,
  })
}
