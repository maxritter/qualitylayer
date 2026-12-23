// Every factory and component YAML block we print has to work as printed. A block with
// `schemaVersion` is a whole factory.yaml and is validated alone; any other block is merged into a
// built-in blueprint at the path it shows, as a reader would paste it, and validated there.
import { afterAll, describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { parse, stringify } from "yaml"
import {
  readBuiltinBlueprintFiles,
  scaffoldComponentDraft,
  sha256Text,
  validateComponentTree,
  validateFactoryDraftPayload,
} from "../../src/core/factory/index.ts"
import { realCtx } from "../../src/ctx.ts"

const REPO = join(import.meta.dir, "../../..")
const FACTORY_KEYS = [
  "schemaVersion",
  "name",
  "description",
  "repositories",
  "workerDefaults",
  "x-qualitylayer",
  "blueprint",
]
type Tree = Record<string, unknown>
/** `json` is the example data printed right after a component's YAML. */
type Block = { where: string; text: string; json?: string }

const isTree = (value: unknown): value is Tree =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Pastes `patch` into `base`: maps merge, a suite's steps are appended, anything else replaces. */
function paste(base: unknown, patch: unknown, key = ""): unknown {
  if (Array.isArray(base) && Array.isArray(patch) && key === "steps") return [...base, ...patch]
  if (!isTree(base) || !isTree(patch)) return patch
  const out: Tree = { ...base }
  for (const [name, value] of Object.entries(patch))
    out[name] = name in base ? paste(base[name], value, name) : value
  return out
}

function markdownBlocks(folder: string): Block[] {
  return readdirSync(join(REPO, folder), { recursive: true, encoding: "utf8" })
    .filter((name) => /\.mdx?$/.test(name))
    .sort()
    .flatMap((name) => {
      const file = `${folder}/${name.replaceAll("\\", "/")}`
      const text = readFileSync(join(REPO, file), "utf8")
      return [...text.matchAll(/^```ya?ml[^\n]*\n([\s\S]*?)^```/gm)].map((match) => ({
        where: `${file}:${text.slice(0, match.index).split("\n").length}`,
        text: match[1] ?? "",
        json: /^[^`#]*`example\.json`[^#]*?^```json\n([\s\S]*?)^```/m.exec(
          text.slice(match.index + match[0].length),
        )?.[1],
      }))
    })
}

/** The homepage's code explorer prints its YAML from template strings. */
function homepageBlocks(): Block[] {
  const file = "docs/site/src/components/home/FactoryCodeExplorer.tsx"
  const text = readFileSync(join(REPO, file), "utf8")
  return [...text.matchAll(/ id: "(\w+)",[\s\S]*?code: `([\s\S]*?)`/g)].map((match) => ({
    where: `${file} (${match[1]})`,
    text: match[2] ?? "",
  }))
}

const root = await mkdtemp(join(tmpdir(), "ql-documented-yaml-"))
const ctx = realCtx({
  cwd: root,
  env: { HOME: root, QUALITYLAYER_HOME: join(root, "home"), PATH: process.env.PATH },
})
afterAll(() => rm(root, { recursive: true, force: true }))

async function validate(files: Record<string, { content: string }>) {
  const { spec, diagnostics } = await validateFactoryDraftPayload(ctx, root, {
    ref: { projectId: "docs", checkoutId: "docs", factoryId: "delivery" },
    baseTreeDigest: "",
    files: Object.entries(files).map(([relPath, file]) => ({
      relPath,
      expectedDigest: null,
      content: file.content,
    })),
  })
  const errors = diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => `${d.file}: ${d.message}`)
  return { spec, errors }
}

/** YAML 1.1 output quotes `off` and `on`, as the validator asks for. */
const yaml = (value: unknown) => stringify(value, { version: "1.1" })

async function factoryErrors(block: Block, tree: Tree): Promise<string[]> {
  if ("schemaVersion" in tree)
    return (await validate({ "factory.yaml": { content: block.text } })).errors
  const settings = isTree(tree["x-qualitylayer"]) ? tree["x-qualitylayer"] : {}
  const stages = Object.keys(
    ((tree.blueprint as Tree | undefined)?.stages as Tree | undefined) ?? {},
  )
  const automation = stages.includes("triage") ? "watcher" : "continuous-pr-maintainer"
  const base = readBuiltinBlueprintFiles(
    settings.kind === "automation" ? automation : "delivery",
  ).files
  const pasted = paste(parse(base["factory.yaml"]?.content ?? ""), tree)
  const { spec, errors } = await validate({ ...base, "factory.yaml": { content: yaml(pasted) } })
  // A review no stage lists validates but never runs, so an example has to list it too.
  const listed = Object.values(spec?.blueprint.stages ?? {}).flatMap((s) => s.parallel ?? [])
  const idle = Object.keys(isTree(settings.reviews) ? settings.reviews : {}).filter(
    (id) => !listed.includes(id),
  )
  return [...errors, ...idle.map((id) => `no stage runs the review "${id}"`)]
}

/** The frontmatter excerpt of an automation file, pasted over the built-in maintainer's own. */
async function automationErrors(tree: Tree): Promise<string[]> {
  const base = readBuiltinBlueprintFiles("continuous-pr-maintainer").files
  const path = "automations/maintain/automation.md"
  const [, front = "", body = ""] =
    /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(base[path]?.content ?? "") ?? []
  const content = `---\n${yaml(paste(parse(front), tree))}---\n${body}`
  return (await validate({ ...base, [path]: { content } })).errors
}

/** An excerpt is pasted over a scaffolded component of its kind; a full manifest replaces it. */
async function componentErrors(block: Block, tree: Tree): Promise<string[]> {
  const kind = tree.kind as "plan-block" | "check" | "review" | "stage"
  const name = typeof tree.name === "string" ? tree.name : "documented"
  const draft = await scaffoldComponentDraft(ctx, root, {
    scope: { projectId: "docs", checkoutId: "docs" },
    kind,
    name,
  })
  // Printed example data replaces the scaffold's, whose schema describes other fields.
  const files = draft.files.filter((f) => !(block.json && f.relPath === "data.schema.json"))
  const rawFiles = Object.fromEntries(
    files.map((f) => {
      let content = f.content
      if (f.relPath === "component.yaml")
        content = "protocol" in tree ? block.text : yaml(paste(parse(f.content), tree))
      if (f.relPath === "example.json" && block.json) content = block.json
      return [f.relPath, { content, sha256: sha256Text(content) }]
    }),
  )
  return validateComponentTree({
    ref: `local/${name}`,
    origin: "local",
    folderName: name,
    relDir: null,
    rawFiles,
  })
    .descriptor.diagnostics.filter((d) => d.severity === "error")
    .map((d) => `${basename(d.file)}: ${d.message}`)
}

function errorsOf(block: Block): Promise<string[]> {
  const value: unknown = parse(block.text)
  // A check's README prints the step to add to a suite.
  if (Array.isArray(value) && /^factory\/checks\//.test(block.where))
    return factoryErrors(block, {
      "x-qualitylayer": { checks: { suites: { "pre-pr": { steps: value } } } },
    })
  if (isTree(value) && "kind" in value) return componentErrors(block, value)
  if (isTree(value) && Array.isArray(value.triggers)) return automationErrors(value)
  if (isTree(value) && Object.keys(value).every((key) => FACTORY_KEYS.includes(key)))
    return factoryErrors(block, value)
  return Promise.resolve(["the block does not start at the root of a factory.yaml"])
}

describe("documented factory YAML validates as printed", () => {
  const blocks = [
    ...markdownBlocks("docs/docusaurus/docs/factories"),
    ...markdownBlocks("docs/docusaurus/docs/reference"),
    ...markdownBlocks("factory"),
    ...homepageBlocks(),
  ]
  test("finds the printed blocks", () => {
    expect(blocks.length).toBeGreaterThan(15)
    expect(blocks.some((b) => b.where.includes("FactoryCodeExplorer"))).toBe(true)
  })
  for (const block of blocks)
    test(block.where, async () => {
      expect(await errorsOf(block)).toEqual([])
    })
})

test("the blog's Bugfix picture shows only what the Bugfix factory says", () => {
  const picture = readFileSync(join(REPO, "docs/docusaurus/src/components/blog/index.tsx"), "utf8")
  const excerpts = [...picture.matchAll(/ yaml: `([\s\S]*?)`/g)].map((match) => match[1] ?? "")
  const blueprint = readFileSync(join(REPO, "factory/blueprints/bugfix/factory.yaml"), "utf8")
  expect(excerpts).toHaveLength(4)
  expect(parse(blueprint).blueprint.stages).toMatchObject(parse(excerpts.join("\n")))
})

test("the schema reference lists every built-in block, and only those", () => {
  const page = readFileSync(join(REPO, "docs/docusaurus/docs/reference/factory-schema.mdx"), "utf8")
  const index = JSON.parse(readFileSync(join(REPO, "factory/index.json"), "utf8"))
  const rows = [...page.matchAll(/^\| \w+ \(`ql\/(\w+)\/\*`\) \| (.+) \|$/gm)]
  const listed = rows.flatMap(([, family, names = ""]) =>
    [...names.matchAll(/`([^`]+)`/g)].map(([, name]) => `ql/${family}/${name}`),
  )
  const shipped = Object.keys(index.components).filter((ref) => !ref.startsWith("ql/skill/"))
  expect(listed.sort()).toEqual(shipped.sort())
})
