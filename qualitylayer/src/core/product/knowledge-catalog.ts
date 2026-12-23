import type { ActiveProductKnowledge } from "./knowledge-active.ts"
import { designEntries } from "./knowledge-catalog-design.ts"
import {
  type AddItem,
  type CatalogEntry,
  definition,
  joinText,
  keyOf,
} from "./knowledge-catalog-item.ts"
import { string, strings } from "./makekit-records.ts"
import {
  type PrdDocument,
  type ProductDoc,
  type ProductInitiative,
  type ProductPersona,
  type ProductPrinciple,
  type ProductResearchEntry,
  parseDesignRulesMarkdown,
} from "./schema.ts"

export type { CatalogEntry } from "./knowledge-catalog-item.ts"

function personaEntry(add: AddItem, persona: ProductPersona, productKey: string) {
  add({
    kind: "persona",
    id: persona.id,
    title: persona.name,
    text: joinText(
      persona.context,
      ...persona.goals,
      ...persona.needs,
      ...persona.painPoints,
      persona.dimensions?.length ? definition(persona.dimensions) : undefined,
    ),
    links: [productKey, ...(persona.research?.basedOn ?? [])],
  })
}

function productEntries(add: AddItem, product: ProductDoc) {
  const productKey = add({
    kind: "statement",
    id: product.id,
    title: product.name,
    text: product.brief,
    links: [product.defaultMasterId ?? ""],
  })
  if (product.targetUsers)
    add({
      kind: "audience",
      id: product.id,
      title: "Target users",
      text: product.targetUsers,
      links: [productKey],
    })
  for (const { id, goal, measure } of product.goals) {
    const key = add({
      kind: "goal",
      id,
      title: goal,
      text: joinText(goal, measure),
      links: [productKey],
    })
    if (measure)
      add({ kind: "measure", id, fragment: "measure", title: goal, text: measure, links: [key] })
  }
  for (const persona of product.personas) personaEntry(add, persona, productKey)
  return productKey
}

type CheckedRule = { kind: string; id: string; title: string; text: string; check?: string }

function ruleEntry(add: AddItem, { check, ...rule }: CheckedRule, productKey: string) {
  const { id, title } = rule
  const key = add({ ...rule, links: [productKey] })
  if (check) add({ kind: "check", id, fragment: "check", title, text: check, links: [key] })
}

function ruleEntries(
  add: AddItem,
  product: ProductDoc,
  principles: ProductPrinciple[],
  productKey: string,
) {
  const { id: productId, productPrinciples, designRules } = product
  if (productPrinciples && !principles.length)
    add({
      kind: "principle",
      id: productId,
      title: "Product principles",
      text: productPrinciples,
      links: [productKey],
    })
  for (const { id, rule, why, check } of principles) {
    const text = joinText(rule, why, check)
    ruleEntry(add, { kind: "principle", id, title: rule, text, check }, productKey)
  }
  const rules = parseDesignRulesMarkdown(designRules)
  if (designRules && !rules.length)
    add({
      kind: "design-rule",
      id: productId,
      title: "Design rules",
      text: designRules,
      links: [productKey],
    })
  for (const { number, title, appliesTo, check } of rules) {
    const text = joinText(title, appliesTo, check)
    ruleEntry(add, { kind: "design-rule", id: `rule-${number}`, title, text, check }, productKey)
  }
}

function initiativeEntry(add: AddItem, initiative: ProductInitiative, productKey: string) {
  const { id, name, problem, impact, brief } = initiative
  const key = add({
    kind: "initiative",
    id,
    title: name,
    text: joinText(problem, impact, string(brief?.measure), string(brief?.notPart)),
    links: [
      ...initiative.personaIds,
      ...initiative.epicIds,
      ...strings(brief?.evidence),
      ...strings(brief?.goalIds),
      productKey,
    ],
  })
  const capabilities = string(brief?.capabilities)
  if (capabilities)
    add({
      kind: "feature",
      id,
      fragment: "capabilities",
      title: `${name} capabilities`,
      text: capabilities,
      links: [key],
    })
}

type AuthoredRecord = NonNullable<PrdDocument["records"]>[number]

function authoredLinks(row: AuthoredRecord | undefined) {
  const fields = row?.frontMatter
  return [
    string(fields?.parent),
    ...strings(fields?.sources),
    ...strings(fields?.evidence),
    ...strings(fields?.ruleRefs),
  ]
}

function storyEntry(
  add: AddItem,
  story: PrdDocument["stories"][number],
  row: AuthoredRecord | undefined,
  researchLinks: string[],
) {
  const key = add({
    kind: "story",
    id: story.id,
    title: story.title,
    aliases: story.aliases,
    text: row?.body.trim() || joinText(story.summary, story.userStory, ...story.acceptanceCriteria),
    links: [
      story.epicId,
      story.flowId ?? "",
      story.stepId ?? "",
      ...story.screenIds,
      ...story.ruleRefs,
      ...authoredLinks(row),
      ...researchLinks,
    ],
  })
  for (const [index, criterion] of story.acceptanceCriteria.entries())
    add({
      kind: "criterion",
      id: story.id,
      fragment: `criterion-${index + 1}`,
      title: story.title,
      text: criterion,
      links: [key],
    })
}

function prdEntries(add: AddItem, knowledge: ActiveProductKnowledge, productKey: string) {
  const { product, prd, researchLinks } = knowledge
  const authored = new Map(prd.records?.map((row) => [row.id, row]))
  const prdKey = add({
    kind: "prd",
    id: product.id,
    title: "Product requirements",
    text: joinText(...prd.epics.map(({ name }) => name)),
    links: [productKey],
  })
  for (const epic of prd.epics) {
    const row = authored.get(epic.id)
    add({
      kind: "epic",
      id: epic.id,
      title: epic.name,
      text: row?.body.trim() || epic.summary,
      links: [
        prdKey,
        epic.initiativeId ?? "",
        epic.flowId ?? "",
        ...epic.storyIds,
        ...authoredLinks(row),
      ],
    })
  }
  for (const story of prd.stories)
    storyEntry(add, story, authored.get(story.id), researchLinks[story.id] ?? [])
  for (const row of authored.values()) {
    if (row.kind !== "task" && row.kind !== "subtask") continue
    const text = row.body.trim()
    add({
      kind: row.kind,
      id: row.id,
      title: text.split("\n")[0]?.replace(/^#\s+/, "") || row.id,
      text,
      links: authoredLinks(row),
    })
  }
}

function researchEntry(add: AddItem, item: ProductResearchEntry) {
  const key = add({
    kind: item.kind === "insight" ? "finding" : item.kind,
    id: item.id,
    title: item.title,
    text: item.description,
    links: item.references,
  })
  for (const claim of item.claims ?? [])
    add({
      kind: "claim",
      id: item.id,
      fragment: claim.id,
      title: item.title,
      text: claim.text,
      links: [key, ...claim.sources, ...claim.journey],
    })
}

/** Collects entries by key; a name several entries share resolves to none of them. */
class CatalogBuilder {
  private readonly entries = new Map<string, CatalogEntry>()
  private readonly byAlias = new Map<string, string | null>()
  private readonly links = new Map<string, string[]>()

  readonly add: AddItem = ({ links: incoming = [], aliases: named = [], ...entry }) => {
    const key = keyOf(entry.kind, entry.id, entry.fragment)
    if (this.entries.has(key)) return key
    const own = entry.fragment ? `${entry.id}#${entry.fragment}` : entry.id
    const aliases = [...new Set([own, ...named])]
    this.entries.set(key, { ...entry, key, aliases, related: [], backlinks: [] })
    this.links.set(key, incoming)
    for (const alias of aliases) this.byAlias.set(alias, this.byAlias.has(alias) ? null : key)
    return key
  }

  private relate(from: CatalogEntry, candidate: string) {
    const target =
      this.entries.get(candidate) ?? this.entries.get(this.byAlias.get(candidate) ?? "")
    if (!target || target === from || from.related.includes(target.key)) return
    from.related.push(target.key)
    target.backlinks.push(from.key)
  }

  connect() {
    for (const [key, candidates] of this.links) {
      const from = this.entries.get(key)
      if (from) for (const candidate of new Set(candidates)) this.relate(from, candidate)
    }
    return this.entries
  }
}

export function buildProductCatalog(knowledge: ActiveProductKnowledge) {
  const catalog = new CatalogBuilder()
  const { add } = catalog
  const { product, principles, research, initiatives, design } = knowledge
  const productKey = productEntries(add, product)
  ruleEntries(add, product, principles, productKey)
  for (const initiative of initiatives) initiativeEntry(add, initiative, productKey)
  prdEntries(add, knowledge, productKey)
  for (const item of research) researchEntry(add, item)
  if (design) designEntries(design, add)
  return catalog.connect()
}
