import { createHash } from "node:crypto"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { err, ok, type Result } from "../../ctx.ts"
import { isSafeId } from "../design/schema.ts"
import { isAgentDocsStale } from "./dual-doc.ts"
import { CONTEXT_PATH, parseContext, readWorkspaceFile } from "./library-files.ts"
import { readProductSnapshot } from "./lock.ts"
import { assertSafePath, safeReadText } from "./safe-fs.ts"
import {
  type AgentDocManifest,
  type PrdDocument,
  type ProductDoc,
  type ProductInitiative,
  type ProductPrinciple,
  type ProductResearchEntry,
  parsePrinciplesMarkdown,
  parseProductJson,
} from "./schema.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

const PRODUCT_DIR = ".qualitylayer/product"

export type LoadedProduct = {
  contextId?: string
  dir: string
  revision: string
  product: ProductDoc
  principles: ProductPrinciple[]
  principlesMd: string
  initiatives: ProductInitiative[]
  research: ProductResearchEntry[]
  researchLinks: Record<string, string[]>
  prd: PrdDocument
  agentDocs: {
    stale: boolean
    manifest: AgentDocManifest | null
    brief: string
    principles: string
    designRules: string
    personas: string
  }
}

export function productDirOf(repoRoot: string): string {
  return join(repoRoot, PRODUCT_DIR)
}

function productRevisionOf(
  product: ProductDoc,
  principlesMd: string,
  prd: PrdDocument,
  collections: unknown,
): string {
  return createHash("sha256")
    .update(JSON.stringify({ product, principlesMd, prd, collections }))
    .digest("hex")
    .slice(0, 16)
}

async function readInitiatives(
  repoRoot: string,
  dir: string,
): Promise<Result<ProductInitiative[]>> {
  const initDir = join(dir, "initiatives")
  const checked = await assertSafePath(repoRoot, initDir)
  if (!checked.ok) return checked
  let names: string[]
  try {
    names = (await readdir(checked.data))
      .filter((n) => n.endsWith(".json"))
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return ok([])
  }
  const out: ProductInitiative[] = []
  for (const name of names) {
    const textRes = await safeReadText(repoRoot, join(checked.data, name))
    if (!textRes.ok) return textRes
    if (textRes.data === null) continue
    try {
      const parsed = JSON.parse(textRes.data) as ProductInitiative
      if (parsed && isSafeId(parsed.id)) out.push(parsed)
    } catch {
      // skip invalid
    }
  }
  return ok(out)
}

export async function readProductWorkspace(repoRoot: string): Promise<Result<LoadedProduct>> {
  return readProductSnapshot(repoRoot, () => readProductWorkspaceFiles(repoRoot))
}

type LoadedRecords = Pick<
  LoadedProduct,
  "principlesMd" | "prd" | "initiatives" | "research" | "researchLinks"
>

/** The text of each file, or the first refusal in the order asked. */
async function readTexts(repoRoot: string, paths: string[]): Promise<Result<(string | null)[]>> {
  const texts: (string | null)[] = []
  for (const text of await Promise.all(paths.map((path) => safeReadText(repoRoot, path)))) {
    if (!text.ok) return text
    texts.push(text.data)
  }
  return ok(texts)
}

function parsedOr<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

async function readContextId(repoRoot: string): Promise<Result<string | undefined>> {
  try {
    const context = parseContext(await readWorkspaceFile(repoRoot, CONTEXT_PATH))
    if (context?.mode === "linked")
      return err({
        code: "held",
        message:
          "Open the linked Product to read MakeKit records. Switch to an editable copy to change them.",
      })
    return ok(context?.id ?? undefined)
  } catch {
    return bad("The Product identity is unavailable. Check product-context.json.")
  }
}

async function readProductDoc(repoRoot: string, dir: string): Promise<Result<ProductDoc>> {
  const raw = await safeReadText(repoRoot, join(dir, "product.json"))
  if (!raw.ok) return raw
  if (raw.data === null || raw.data === "")
    return err({ code: "no_product", message: "Product workspace is not initialized" })
  let json: unknown
  try {
    json = JSON.parse(raw.data)
  } catch {
    return bad("product.json is not valid JSON")
  }
  const parsed = parseProductJson(json)
  return parsed.ok ? ok(parsed.data) : bad(parsed.message)
}

function parseResearch(
  research: string | null | undefined,
  links: string | null | undefined,
): Result<Pick<LoadedProduct, "research" | "researchLinks">> {
  try {
    const entries = JSON.parse(research ?? "[]") as ProductResearchEntry[]
    const researchLinks = JSON.parse(links ?? "{}") as Record<string, string[]>
    if (!Array.isArray(entries) || !researchLinks || typeof researchLinks !== "object")
      return bad("Invalid Product research records")
    return ok({ research: entries, researchLinks })
  } catch {
    return bad("Invalid Product research JSON")
  }
}

async function readRecords(repoRoot: string, dir: string): Promise<Result<LoadedRecords>> {
  const authored = await readTexts(repoRoot, [join(dir, "principles.md"), join(dir, "prd.json")])
  if (!authored.ok) return authored
  const initiatives = await readInitiatives(repoRoot, dir)
  if (!initiatives.ok) return initiatives
  const evidence = await readTexts(repoRoot, [
    join(dir, "research.json"),
    join(dir, "research-links.json"),
  ])
  if (!evidence.ok) return evidence
  const research = parseResearch(evidence.data[0], evidence.data[1])
  if (!research.ok) return research
  return ok({
    principlesMd: authored.data[0] ?? "",
    prd: parsedOr<PrdDocument>(authored.data[1], {
      v: 1,
      fingerprint: "",
      epics: [],
      stories: [],
    }),
    initiatives: initiatives.data,
    ...research.data,
  })
}

async function readAgentDocs(
  repoRoot: string,
  dir: string,
  product: ProductDoc,
  principlesMd: string,
): Promise<Result<LoadedProduct["agentDocs"]>> {
  const names = ["manifest.json", "brief.md", "principles.md", "design-rules.md", "personas.md"]
  const texts = await readTexts(
    repoRoot,
    names.map((name) => join(dir, "agent", name)),
  )
  if (!texts.ok) return texts
  const [manifestText, brief, principles, designRules, personas] = texts.data
  const manifest = parsedOr<AgentDocManifest | null>(manifestText, null)
  return ok({
    stale: isAgentDocsStale(product, principlesMd, manifest),
    manifest,
    brief: brief ?? "",
    principles: principles ?? "",
    designRules: designRules ?? "",
    personas: personas ?? "",
  })
}

/** Opens the workspace: its identity, that its folder is safe, and its product.json. */
async function openWorkspace(
  repoRoot: string,
  dir: string,
): Promise<Result<{ contextId?: string; product: ProductDoc }>> {
  const contextId = await readContextId(repoRoot)
  if (!contextId.ok) return contextId
  const safe = await assertSafePath(repoRoot, dir)
  if (!safe.ok) return safe
  const product = await readProductDoc(repoRoot, dir)
  return product.ok ? ok({ contextId: contextId.data, product: product.data }) : product
}

async function readProductWorkspaceFiles(repoRoot: string): Promise<Result<LoadedProduct>> {
  const dir = productDirOf(repoRoot)
  const opened = await openWorkspace(repoRoot, dir)
  if (!opened.ok) return opened
  const { contextId, product } = opened.data
  const records = await readRecords(repoRoot, dir)
  if (!records.ok) return records
  const { principlesMd, prd, initiatives, research, researchLinks } = records.data
  const agentDocs = await readAgentDocs(repoRoot, dir, product, principlesMd)
  if (!agentDocs.ok) return agentDocs
  return ok({
    dir,
    contextId,
    revision: productRevisionOf(product, principlesMd, prd, [
      ...(contextId ? [contextId] : []),
      initiatives,
      research,
      researchLinks,
    ]),
    product,
    principles: parsePrinciplesMarkdown(principlesMd),
    principlesMd,
    initiatives,
    research,
    researchLinks,
    prd,
    agentDocs: agentDocs.data,
  })
}
