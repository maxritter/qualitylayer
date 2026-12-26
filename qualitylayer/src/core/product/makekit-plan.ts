import { join } from "node:path"
import { err, ok, type Result } from "../../ctx.ts"
import { LASTING_CONFIG } from "../artifact/format.ts"
import type { DesignModel } from "../design/schema.ts"
import { designRevisionOf } from "../design/store.ts"
import { validateDesignModel } from "../design/validate-model.ts"
import { buildAgentDocs } from "./dual-doc.ts"
import type { Prepared } from "./import-makekit.ts"
import { collections, type Entry, hash } from "./makekit-entries.ts"
import { makekitText } from "./makekit-records.ts"
import { emptyPrd, prdFrom } from "./makekit-source.ts"
import {
  type MakeKitPrdRecord,
  type ProductDoc,
  type ProductInitiative,
  type ProductPrinciple,
  parsePrinciplesMarkdown,
} from "./schema.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })
const encode = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

/** The records after the selection, over the local ones, and the hashes the next import compares. */
function selectEntries(imported: Prepared, select: Set<string>) {
  const entries = new Map(imported.local)
  const hashes = { ...imported.baseline?.hashes }
  for (const [id, item] of imported.incoming) {
    if (select.has(id) || hash(entries.get(id)?.value ?? null) === hash(item.value)) {
      entries.set(id, item)
      hashes[id] = hash(item.value)
    }
  }
  return { entries, hashes }
}

const entryValue = <T>(entries: Map<string, Entry>, id: string, fallback: T): T =>
  (entries.get(id)?.value as T | undefined) ?? fallback

const valuesUnder = (entries: Map<string, Entry>, prefix: string) =>
  [...entries].filter(([id]) => id.startsWith(`${prefix}/`)).map(([, entry]) => entry.value)

function selectedProduct(imported: Prepared, entries: Map<string, Entry>) {
  return {
    ...entryValue(entries, "product", imported.current?.product ?? imported.product),
    ...entryValue(entries, "brief", { brief: "", targetUsers: "" }),
    goals: entryValue(entries, "goals", []),
    personas: entryValue(entries, "personas", []),
    productPrinciples: entryValue(entries, "product-principles", ""),
    designRules: entryValue(entries, "design-rules", ""),
  }
}

function selectedDesign(entries: Map<string, Entry>) {
  const design: DesignModel = {
    tokens: entryValue(entries, "tokens", { radius: 8, spacing: 4 }),
    fixtures: entryValue(entries, "fixtures", {}),
    screens: {},
    flows: {},
    components: {},
  }
  for (const kind of collections)
    for (const [id, entry] of entries)
      if (id.startsWith(`${kind}/`))
        Object.assign(design[kind], { [id.slice(kind.length + 1)]: entry.value })
  return design
}

async function designFiles(
  imported: Prepared,
  design: DesignModel,
  entries: Map<string, Entry>,
  select: Set<string>,
  name: string,
) {
  const { root, designDir } = imported.directives
  const files = new Map<string, unknown>()
  for (const kind of collections)
    for (const [id, entry] of entries)
      if (id.startsWith(`${kind}/`) && select.has(id))
        files.set(join(designDir, kind, `${id.slice(kind.length + 1)}.json`), entry.value)
  files.set(join(designDir, "tokens.json"), design.tokens)
  files.set(join(designDir, "fixtures.json"), design.fixtures)
  files.set(join(designDir, "design.json"), {
    v: 1,
    kind: "design",
    revision: designRevisionOf(design),
  })
  const lasting = `.qualitylayer/artifacts/${imported.artifact}/${LASTING_CONFIG}`
  if (imported.fresh || !(await makekitText(root, lasting)))
    files.set(join(designDir, LASTING_CONFIG), {
      v: 1,
      kind: "design",
      title: `${name} Design`,
      purpose: `Imported MakeKit product prototype for ${name}`,
    })
  return files
}

function selectedPrd(
  imported: Prepared,
  entries: Map<string, Entry>,
  select: Set<string>,
  design: { model: DesignModel; principles: ProductPrinciple[] },
  linkedDesign: string | undefined,
) {
  const legacy = imported.current?.prd ?? emptyPrd
  const records = valuesUnder(entries, "prd").map(
    (value) => (value as { item: MakeKitPrdRecord }).item,
  )
  const initiatives = valuesUnder(entries, "initiative") as ProductInitiative[]
  const prd =
    linkedDesign !== imported.artifact && imported.current
      ? { ...legacy }
      : prdFrom(records, initiatives, design, legacy)
  for (const story of prd.stories) {
    if (select.has(`prd/${story.id}`)) continue
    const previous = legacy.stories.find((item) => item.id === story.id)
    if (previous) Object.assign(story, previous)
  }
  // Existing IDs stay addressable and missing imported records can still link to their work.
  prd.orphaned = imported.comparison.changes
    .filter(({ state }) => state === "missing")
    .map(({ id }) => id)
  return prd
}

function textFiles(
  pDir: string,
  principlesMd: string,
  docs: ReturnType<typeof buildAgentDocs>,
): [string, string][] {
  return [
    [join(pDir, "principles.md"), principlesMd],
    [join(pDir, "agent", "brief.md"), docs.brief],
    [join(pDir, "agent", "principles.md"), docs.principles],
    [join(pDir, "agent", "design-rules.md"), docs.designRules],
    [join(pDir, "agent", "personas.md"), docs.personas],
  ]
}

export async function planSelection(imported: Prepared, select: Set<string>) {
  const { pDir, statePath } = imported.directives
  const { entries, hashes } = selectEntries(imported, select)
  const product: ProductDoc = selectedProduct(imported, entries)
  const principlesMd = entryValue(entries, "principles", "# Principles\n")
  const principles = parsePrinciplesMarkdown(principlesMd)
  const model = selectedDesign(entries)
  const issue = validateDesignModel(model)[0]
  if (issue) return bad(`Design validation failed: ${issue.path}: ${issue.message}`)
  const values = await designFiles(imported, model, entries, select, product.name)
  const linkedDesign = product.defaultDesignArtifact
  const prd = selectedPrd(imported, entries, select, { model, principles }, linkedDesign)
  values.set(join(pDir, "product.json"), product)
  values.set(join(pDir, "prd.json"), prd)
  for (const initiative of valuesUnder(entries, "initiative") as ProductInitiative[])
    if (select.has(`initiative/${initiative.id}`))
      values.set(join(pDir, "initiatives", `${initiative.id}.json`), initiative)
  values.set(join(pDir, "research.json"), valuesUnder(entries, "research"))
  const docs = buildAgentDocs(product, principles, principlesMd)
  values.set(join(pDir, "agent", "manifest.json"), docs.manifest)
  values.set(statePath, { product: imported.product.id, artifact: imported.artifact, hashes })
  const files = new Map([
    ...Array.from(values, ([path, value]) => [path, encode(value)] as const),
    ...textFiles(pDir, principlesMd, docs),
  ])
  const { changes: _, revision: _revision, ...counts } = imported.comparison
  return ok({ files, counts })
}
