import { lstat, realpath } from "node:fs/promises"
import { basename, dirname, resolve } from "node:path"
import { err, ok, type Result } from "../../ctx.ts"
import { ARTIFACT_NAME } from "../artifact/format.ts"
import type { DesignModel } from "../design/schema.ts"
import { readDesignDir } from "../design/store.ts"
import type { MakekitPreview } from "./library-types.ts"
import { hash } from "./makekit-entries.ts"
import {
  authoredPrd,
  makekitText,
  readAuthoredPrd,
  readMakekitInitiatives,
  readMakekitResearch,
  record,
} from "./makekit-records.ts"
import { generatePrdFromDesign } from "./prd.ts"
import {
  type MakeKitPrdRecord,
  type PrdDocument,
  type ProductInitiative,
  type ProductPrinciple,
  parsePrinciplesMarkdown,
  parseProductJson,
} from "./schema.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

export const emptyPrd: PrdDocument = { v: 1, fingerprint: "", epics: [], stories: [] }

export function slugifyName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
  return ARTIFACT_NAME.test(slug) ? slug : "product-design"
}

/** The PRD a MakeKit folder describes: its own records, or one derived from its design. */
export function prdFrom(
  records: MakeKitPrdRecord[],
  initiatives: ProductInitiative[],
  design: { model: DesignModel; principles: ProductPrinciple[] },
  legacy: PrdDocument,
) {
  return records.length > 0
    ? authoredPrd(records, initiatives, design.model, legacy)
    : generatePrdFromDesign(design.model, legacy, design.principles)
}

async function assertRealFolder(source: string) {
  let current = source
  while (true) {
    const stat = await lstat(current)
    const systemAlias = current !== source && stat.uid === 0 && ["/var", "/tmp"].includes(current)
    if (!stat.isDirectory() && !(systemAlias && stat.isSymbolicLink()))
      throw new Error("Choose a MakeKit folder without a symbolic link.")
    const parent = dirname(current)
    if (parent === current) return
    current = parent
  }
}

export async function readSource(requested: string) {
  await assertRealFolder(resolve(requested))
  const folder = await realpath(resolve(requested))
  const raw = record(JSON.parse((await makekitText(folder, "product.json")) ?? "{}"))
  const parsed = parseProductJson(raw)
  if (!parsed.ok) throw new Error(parsed.message)
  const [design, principles, records, research] = await Promise.all([
    readDesignDir(folder, folder),
    makekitText(folder, "principles.md"),
    readAuthoredPrd(folder),
    readMakekitResearch(folder),
  ])
  if (!design.ok) throw new Error(design.error.message)
  const model = design.data.model
  for (const flow of Object.values(model.flows)) {
    const parentFlowId = record(record(flow).parent).flowId
    if (typeof parentFlowId === "string" && !flow.parentFlowId) flow.parentFlowId = parentFlowId
  }
  const revision = hash({ folder, raw, model, principles, records, research })
  return { folder, raw, parsed: parsed.data, model, principles, records, research, revision }
}

export async function readMakekitProduct(sourceDir: string) {
  const { folder, raw, parsed, model, principles, records, research, revision } =
    await readSource(sourceDir)
  const artifact = slugifyName(`${parsed.name || basename(folder)}-app`)
  const initiatives = readMakekitInitiatives(raw.initiatives, artifact)
  const principlesMd = principles ?? "# Principles\n"
  const design = { model, principles: parsePrinciplesMarkdown(principlesMd) }
  const prd = prdFrom(records, initiatives, design, emptyPrd)
  return {
    sourceDir: folder,
    revision,
    product: parsed,
    prd,
    research,
    principlesMd,
    initiatives,
    design: model,
    screens: Object.keys(model.screens).length,
    flows: Object.keys(model.flows).length,
  }
}

export async function previewMakekit(sourceDir: string): Promise<Result<MakekitPreview>> {
  try {
    const {
      design: _design,
      initiatives: _initiatives,
      ...preview
    } = await readMakekitProduct(sourceDir)
    return ok(preview)
  } catch (error) {
    return bad(error instanceof Error ? error.message : String(error))
  }
}
