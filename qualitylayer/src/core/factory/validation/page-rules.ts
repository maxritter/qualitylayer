import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import type { ComponentReferenceSite } from "../components/expand.ts"
import { EXT, type Fields } from "../document-values.ts"
import { parsePageOutline } from "../page-outline.ts"
import { pageSites } from "../page-sources.ts"
import { isRecord } from "../plain-record.ts"
import { decodeJsonPointer } from "../yaml-position.ts"
import { addDiag } from "./diagnostics.ts"
import type { LoadedFactoryTree } from "./tree.ts"

/** What the factory's own factory.yaml says at `path`, without what it inherits. */
function ownAt(model: LoadedFactoryTree, path: string): Fields {
  let at: unknown = (model.overlayFactoryParsed ?? model.factoryParsed)?.value
  for (const key of decodeJsonPointer(path)) at = isRecord(at) ? at[String(key)] : undefined
  return isRecord(at) ? at : {}
}

/** A stage's page: the file is there, its outline reads without an error, and its blocks exist. */
export function checkPage(
  model: LoadedFactoryTree,
  file: string,
  at: { surface: unknown; path: string; promptExt: Fields | null },
  out: FactoryDiagnostic[],
  componentSites: ComponentReferenceSite[],
): void {
  const { surface } = at
  const where = `factory.yaml#${at.path}`
  const own = ownAt(model, `${at.path}/${EXT}`)
  const replaced = [
    ...(own.sections !== undefined || at.promptExt?.sections !== undefined ? ["sections"] : []),
    ...(surface === "plan" && own.blocks !== undefined ? ["blocks"] : []),
  ]
  if (replaced.length > 0)
    out.push({
      severity: "warning",
      code: "ql.page",
      file: where,
      message: `"page" takes the place of ${replaced.map((key) => `"${key}"`).join(" and ")} on this stage. Name them in ${file} and take them out here.`,
    })
  const text = model.pages[file]
  if (text === undefined) {
    addDiag(out, "ql.page", where, `no ${file} in this factory`)
    return
  }
  if (surface !== "plan" && surface !== "build" && surface !== "verify") return
  const outline = parsePageOutline(text, surface)
  for (const { line, message } of outline.problems)
    out.push({ severity: "error", code: "ql.page", file, line, message })
  componentSites.push(...pageSites(outline, file))
}
