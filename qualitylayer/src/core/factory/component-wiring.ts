// Wires a component into a repo factory with comment-preserving YAML edits, one writer per kind.
import { type Document, isMap, isScalar, isSeq, parse as parseYaml, Scalar } from "yaml"
import type { Ctx } from "../../ctx.ts"
import {
  type ComponentRef,
  type FactoryDraftPayload,
  type FactoryRef,
  type FactorySpec,
  STANDARD_FACTORY_ID,
  type StagePage,
} from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { headingSlug } from "../docs/anchor.ts"
import { computeRecordTreeDigest, type RawTreeFile, sha256Text } from "./components/digest.ts"
import type { ParsedComponent } from "./components/manifest.ts"
import { resolveComponent } from "./components/resolve.ts"
import { loadFactoryForCheckout } from "./discovery.ts"
import { parsePageOutline } from "./page-outline.ts"
import { personalDir } from "./personal-dir.ts"
import { isRecord, recordOrEmpty } from "./plain-record.ts"
import { stageWithoutRetired } from "./retired-keys.ts"
import { titleCase } from "./title-case.ts"
import {
  appendYamlSeqAt,
  editYamlPreservingCst,
  ensureYamlMapPath,
  setYamlKeyAt,
  splitFrontmatterCst,
} from "./yaml-cst.ts"

const YAML11_WORDS = /^(?:y|n|yes|no|on|off|true|false)$/i

/**
 * Quotes strings a YAML 1.1 reader would turn into booleans (`off`, `on`, `yes`, `no`), so a
 * wired-in entry passes the `ql.yaml11` lint the same as hand-written YAML.
 */
function yaml11Safe(value: unknown): unknown {
  if (typeof value === "string" && YAML11_WORDS.test(value)) {
    const scalar = new Scalar(value)
    scalar.type = Scalar.QUOTE_DOUBLE
    return scalar
  }
  if (Array.isArray(value)) return value.map(yaml11Safe)
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, yaml11Safe(v)]))
  }
  return value
}

/** The outline with one more section: beside the section the anchor names, else at its end. */
function withPageBlock(
  page: StagePage,
  heading: string,
  anchor: { side: "after" | "before"; target: string } | undefined,
): string {
  if (anchor === undefined) return `${page.text.trimEnd()}\n\n${heading}\n`
  const { sections } = parsePageOutline(page.text, "plan")
  const target = headingSlug(anchor.target)
  const found = sections.find((section) =>
    [section.title, section.part ?? ""].some((name) => headingSlug(name) === target),
  )
  if (found === undefined)
    throw new Error(
      `"${anchor.target}" is not a section of ${page.file}. It has ${sections.map(({ title }) => title).join(", ")}.`,
    )
  const lines = page.text.split(/\r?\n/)
  const added = anchor.side === "after" ? ["", heading] : [heading, ""]
  return lines
    .toSpliced(anchor.side === "after" ? found.end : found.line - 1, 0, ...added)
    .join("\n")
}

type SectionAnchor = { side: "after" | "before"; target: string }

type WiringInput = {
  ref: FactoryRef
  component: ComponentRef
  as?: string
  anchor?: SectionAnchor
  with?: Readonly<Record<string, string | boolean | number>>
}

/** One component on its way into one factory; `rawFiles` is the factory as it will be written. */
type Wiring = {
  input: WiringInput
  componentRef: ComponentRef
  comp: ParsedComponent
  spec: FactorySpec
  rawFiles: Record<string, RawTreeFile>
  factoryYaml: string
  aliasId: string
}

function putFile({ rawFiles }: Wiring, relPath: string, content: string): void {
  rawFiles[relPath] = { content, sha256: sha256Text(content) }
}

function editFactoryYaml(wiring: Wiring, edit: (doc: Document) => void): void {
  putFile(wiring, "factory.yaml", editYamlPreservingCst(wiring.factoryYaml, edit))
}

/** Where the component itself asks to stand in the Plan. */
function ownAnchor({ planBlock }: ParsedComponent): SectionAnchor {
  if (planBlock?.before) return { side: "before", target: planBlock.before }
  return { side: "after", target: planBlock?.after ?? "approach" }
}

function withPromptSection(prompt: string, file: string, entry: unknown): string {
  const split = splitFrontmatterCst(prompt, file, [], false)
  const nextFm = editYamlPreservingCst(
    split.frontmatter
      ? prompt.slice(4, prompt.indexOf("\n---", 3) + 1)
      : "x-qualitylayer:\n  sections: []\n",
    (doc) => {
      appendYamlSeqAt(doc, ["x-qualitylayer"], "sections", entry)
    },
  )
  return `---\n${nextFm}---\n${split.body.replace(/^\n/, "")}`
}

/** A Plan block goes where the plan stage keeps its sections: its page, its prompt or the factory. */
function wirePlanBlock(wiring: Wiring): void {
  const { input, componentRef, comp, spec, rawFiles } = wiring
  const planStage = Object.values(spec.blueprint.stages).find((s) => s.surface === "plan")
  if (!planStage) throw new Error(`Factory "${input.ref.factoryId}" has no plan stage`)
  const { page, promptFile } = planStage
  if (page !== undefined) {
    const title = input.as ? titleCase(input.as) : comp.descriptor.title
    const heading = `## ${title} (block: ${componentRef})`
    putFile(wiring, page.file, withPageBlock(page, heading, input.anchor))
    return
  }

  const anchor = input.anchor ?? ownAnchor(comp)
  const entry = yaml11Safe({
    component: componentRef,
    ...(input.as ? { title: titleCase(input.as) } : {}),
    [anchor.side]: anchor.target,
  })
  const prompt = promptFile ? rawFiles[promptFile] : undefined
  if (promptFile && prompt) {
    putFile(wiring, promptFile, withPromptSection(prompt.content, promptFile, entry))
    return
  }
  editFactoryYaml(wiring, (doc) => {
    const stagePath = ["blueprint", "stages", planStage.id, "x-qualitylayer"]
    appendYamlSeqAt(doc, stagePath, "sections", entry)
  })
}

const suppliedParams = ({ with: params }: WiringInput) =>
  params && Object.keys(params).length > 0 ? { with: params } : {}

function wireCheck(wiring: Wiring): void {
  const firstSuiteId = Object.keys(wiring.spec.suites)[0] ?? "verify"
  const step = yaml11Safe({
    id: wiring.aliasId,
    component: wiring.componentRef,
    ...suppliedParams(wiring.input),
    required: true,
    onFail: "evidence-only",
    onUnavailable: "warn",
  })
  editFactoryYaml(wiring, (doc) => {
    appendYamlSeqAt(doc, ["x-qualitylayer", "checks", "suites", firstSuiteId], "steps", step)
  })
}

/** Lets the stage run the review beside its others, once. */
function addParallelReview(doc: Document, stageId: string, reviewId: string): void {
  const stage = ensureYamlMapPath(doc, ["blueprint", "stages", stageId, "x-qualitylayer"])
  if (!isMap(stage)) return
  const parallel = stage.get("parallel", true)
  if (!isSeq(parallel)) {
    stage.set("parallel", doc.createNode([reviewId]))
    return
  }
  const listed = parallel.items.some((item) => isScalar(item) && item.value === reviewId)
  if (!listed) parallel.add(doc.createNode(reviewId))
}

function wireReview(wiring: Wiring): void {
  const { comp, aliasId } = wiring
  const review = yaml11Safe({
    component: wiring.componentRef,
    ...(comp.command ? { kind: "command" } : {}),
    label: comp.descriptor.title,
    ...suppliedParams(wiring.input),
    required: true,
  })
  const stages = Object.values(wiring.spec.blueprint.stages)
  const targetStage =
    stages.find((s) => s.surface === "reviews") ?? stages.find((s) => s.surface === "verify")
  editFactoryYaml(wiring, (doc) => {
    setYamlKeyAt(doc, ["x-qualitylayer", "reviews"], aliasId, review)
    if (targetStage) addParallelReview(doc, targetStage.id, aliasId)
  })
}

function wireStage(wiring: Wiring): void {
  const { input, comp, aliasId } = wiring
  const promptPath = `stages/${aliasId}.md`
  putFile(wiring, promptPath, comp.rawFiles["prompt.md"]?.content ?? `# ${comp.descriptor.title}\n`)
  // A stage component's own stage.yaml says how it runs (session, writes, loop);
  // carry that over so e.g. a writing docs stage can still write once wired in.
  const stageDoc = parseYaml(comp.rawFiles["stage.yaml"]?.content ?? "") as unknown
  const stageExt = recordOrEmpty(stageWithoutRetired(recordOrEmpty(stageDoc))["x-qualitylayer"])
  const carried = Object.fromEntries(
    ["icon", "session", "loop", "memory"]
      .filter((key) => stageExt[key] !== undefined)
      .map((key) => [key, stageExt[key]]),
  )
  const stage = yaml11Safe({
    displayName: comp.descriptor.title,
    worker: wiring.spec.blueprint.foreman,
    prompt: { file: promptPath },
    to: input.anchor?.target ?? "verify",
    "x-qualitylayer": {
      memory: "read-only",
      ...carried,
      surface: "stage",
      component: wiring.componentRef,
    },
  })
  editFactoryYaml(wiring, (doc) => {
    setYamlKeyAt(doc, ["blueprint", "stages"], aliasId, stage)
  })
}

const WIRE_BY_KIND: Readonly<Record<string, (wiring: Wiring) => void>> = {
  "plan-block": wirePlanBlock,
  check: wireCheck,
  review: wireReview,
  stage: wireStage,
}

async function resolveUsableComponent(
  ctx: Ctx,
  checkoutRoot: string,
  { projectId, checkoutId }: FactoryRef,
  ref: ComponentRef,
): Promise<ParsedComponent> {
  const comp = await resolveComponent(ctx, checkoutRoot, { projectId, checkoutId }, ref)
  if (!comp) throw new Error(`Component "${ref}" not found`)
  if (!comp.descriptor.valid) {
    throw new Error(
      `Component "${ref}" is invalid: ${comp.descriptor.diagnostics[0]?.message ?? "fix errors first"}`,
    )
  }
  return comp
}

/**
 * Safely wires a component into a repo factory via comment-preserving YAML 1.2 CST edits.
 * Supports `plan-block`, `check`, `review`, and `stage` components cleanly.
 */
export async function useComponentInFactory(
  ctx: Ctx,
  checkoutRoot: string,
  input: WiringInput,
): Promise<FactoryDraftPayload> {
  if (input.ref.factoryId === STANDARD_FACTORY_ID) {
    throw new Error(
      `Cannot mutate read-only ${STANDARD_FACTORY_ID}: eject or create an overlay factory first.`,
    )
  }
  const componentRef = (
    input.component.includes("/") ? input.component : `local/${input.component}`
  ) as ComponentRef
  const loaded = await loadFactoryForCheckout(ctx, checkoutRoot, input.ref)
  if (personalDir(loaded.spec.relDir) !== undefined)
    throw new Error(
      `${input.ref.factoryId} is yours for every repository. Add ${componentRef} in ${loaded.spec.relDir}/factory.yaml.`,
    )
  const comp = await resolveUsableComponent(ctx, checkoutRoot, input.ref, componentRef)
  const rawFiles = { ...loaded.rawFiles }
  const factoryYaml = rawFiles["factory.yaml"]?.content
  if (factoryYaml === undefined) throw new Error("Factory missing factory.yaml")

  const { kind, name } = comp.descriptor
  const wire = WIRE_BY_KIND[kind]
  if (!wire) throw new Error(`Unsupported component kind "${kind}" for factory wiring`)
  const aliasId = input.as ?? name
  wire({ input, componentRef, comp, spec: loaded.spec, rawFiles, factoryYaml, aliasId })

  return {
    ref: input.ref,
    baseTreeDigest: computeRecordTreeDigest(loaded.rawFiles),
    files: Object.entries(rawFiles)
      .sort(([a], [b]) => byCode(a, b))
      .map(([relPath, file]) => ({
        relPath,
        expectedDigest: loaded.rawFiles[relPath]?.sha256 ?? null,
        content: file.content,
      })),
  }
}
