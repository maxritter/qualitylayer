// Sorts a factory's files into the tree the rules read, by the place each kind of file has.
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { extensionOf, type Fields, recordOf } from "../document-values.ts"
import { type DefinitionFile, withoutRetiredKeys } from "../retired-keys.ts"
import { type ParsedYamlDocument, parseYamlCst, splitFrontmatterCst } from "../yaml-cst.ts"
import type { LoadedFactoryTree } from "./tree.ts"

type TreeFiles = Readonly<Record<string, { content: string }>>

type FoundFile = {
  model: LoadedFactoryTree
  relPath: string
  content: string
  diagnostics: FactoryDiagnostic[]
}

const parsedYaml = ({ content, relPath, diagnostics }: FoundFile) => {
  const parsed = parseYamlCst(content, relPath, diagnostics)
  return { parsed, value: recordOf(parsed.value) ?? null }
}

const frontmatterOf = ({ content, relPath, diagnostics }: FoundFile, required: boolean) =>
  splitFrontmatterCst(content, relPath, diagnostics, required)

/**
 * An automation without the trigger keys nothing acted on.
 * Until version 18: automations written for 16.0 still hold them, and they load as if they did not.
 */
function automationOf(file: FoundFile) {
  const document = frontmatterOf(file, true)
  const ext = extensionOf(document.frontmatter ?? {})
  for (const key of ["events", "task", "grants", "cleanup"]) delete ext[key]
  delete recordOf(ext.dedupe)?.key
  return document
}

/** The place of each kind of file, and how it enters the tree under the names its path holds. */
const FILE_KINDS: readonly {
  pattern: RegExp
  read: (file: FoundFile, name: string, inner: string) => void
}[] = [
  {
    pattern: /^workers\/([^/]+)\/worker\.md$/,
    read: (file, name) => {
      file.model.workers[name] = frontmatterOf(file, true)
    },
  },
  {
    pattern: /^automations\/([^/]+)\/automation\.md$/,
    read: (file, name) => {
      file.model.automations[name] = automationOf(file)
    },
  },
  {
    pattern: /^runners\/([^/]+)\.yaml$/,
    read: (file, name) => {
      const { parsed, value } = parsedYaml(file)
      file.model.runners[name] = value
      file.model.runnersParsed[name] = parsed
    },
  },
  {
    pattern: /^webhooks\/([^/]+)\.yaml$/,
    read: (file, name) => {
      const { parsed, value } = parsedYaml(file)
      file.model.webhooks[name] = value
      file.model.webhooksParsed[name] = parsed
    },
  },
  {
    pattern: /^imports\/([^/]+)\.ya?ml$/,
    read: (file, name) => {
      const { parsed, value } = parsedYaml(file)
      file.model.imports[name] = value
      file.model.importsParsed[name] = parsed
    },
  },
  {
    pattern: /^(stages\/[^/]+\.md)$/,
    read: (file, path) => {
      file.model.prompts[path] = frontmatterOf(file, false)
    },
  },
  {
    pattern: /^(pages\/[^/]+\.md)$/,
    read: ({ model, content }, path) => {
      model.pages[path] = content
    },
  },
  {
    pattern: /^skills\/([^/]+)\/SKILL\.md$/,
    read: (file, name) => {
      const { description } = frontmatterOf(file, true).frontmatter ?? {}
      file.model.skills.push({ name, description: String(description ?? ""), file: file.relPath })
    },
  },
  {
    pattern: /^scorers\/([^/]+)\/scorer\.md$/,
    read: (file, name) => {
      file.model.scorers[name] = { file: file.relPath, doc: frontmatterOf(file, true) }
    },
  },
  {
    pattern: /^benchmarks\/([^/]+)\/suite\.yaml$/,
    read: (file, name) => {
      file.model.benchmarkSuites[name] = { file: file.relPath, ...parsedYaml(file) }
    },
  },
  {
    pattern: /^benchmarks\/([^/]+)\/tasks\/([^/]+)\.yaml$/,
    read: (file, suite, task) => {
      file.model.benchmarkTasks[`${suite}/${task}`] = { file: file.relPath, ...parsedYaml(file) }
    },
  },
]

/** Files the engine reads elsewhere, as text; any other file is preserved without being read. */
const TEXT_FILES: readonly RegExp[] = [
  /^prompts\/[^/]+\.md$/,
  /^(?:scripts|skills)\//,
  /^workers\/[^/]+\/skills\//,
]

/** Whether the file has a place in the tree. */
function readFile(file: FoundFile): boolean {
  for (const { pattern, read } of FILE_KINDS) {
    const match = pattern.exec(file.relPath)
    if (!match) continue
    read(file, match[1] ?? "", match[2] ?? "")
    return true
  }
  return TEXT_FILES.some((pattern) => pattern.test(file.relPath))
}

const emptyTree = ({ files, doc, parsed, written, parts }: ReadDefinition): LoadedFactoryTree => ({
  factory: doc,
  factoryParsed: parsed,
  written,
  parts,
  skills: [],
  skillFolders: [
    ...new Set(Object.keys(files).flatMap((path) => /^skills\/([^/]+)\//.exec(path)?.[1] ?? [])),
  ],
  scripts: Object.keys(files).filter((path) => path.startsWith("scripts/")),
  workers: {},
  automations: {},
  runners: {},
  runnersParsed: {},
  webhooks: {},
  webhooksParsed: {},
  imports: {},
  importsParsed: {},
  prompts: {},
  pages: {},
  scorers: {},
  benchmarkSuites: {},
  benchmarkTasks: {},
  has: (relPath: string) => Object.hasOwn(files, relPath),
})

export type ReadDefinition = Pick<LoadedFactoryTree, "written" | "parts"> & {
  files: TreeFiles
  doc: LoadedFactoryTree["factory"]
  parsed: ParsedYamlDocument | null
}

/** Until version 17: workers, automations and runners saved by 16.2 lose the keys nothing reads. */
function withoutRetired(
  model: LoadedFactoryTree,
  { saved, builtIn }: { saved: boolean; builtIn: boolean },
  out: FactoryDiagnostic[],
): void {
  const clean = (
    kind: DefinitionFile,
    file: string,
    value: Fields,
    parsed: ParsedYamlDocument | null,
  ) => withoutRetiredKeys(value, kind, builtIn ? undefined : { file, parsed, saved, out })
  for (const [name, doc] of Object.entries(model.workers))
    if (doc.frontmatter)
      doc.frontmatter = clean("worker", `workers/${name}/worker.md`, doc.frontmatter, doc.parsed)
  for (const [name, doc] of Object.entries(model.automations))
    if (doc.frontmatter)
      doc.frontmatter = clean(
        "automation",
        `automations/${name}/automation.md`,
        doc.frontmatter,
        doc.parsed,
      )
  for (const [name, value] of Object.entries(model.runners))
    if (value)
      model.runners[name] = clean(
        "runner",
        `runners/${name}.yaml`,
        value,
        model.runnersParsed[name] ?? null,
      )
}

export function readFactoryTree(
  definition: ReadDefinition,
  input: { saved: boolean; builtIn: boolean },
  diagnostics: FactoryDiagnostic[],
): { model: LoadedFactoryTree; preservedFiles: string[] } {
  const { files } = definition
  const model = emptyTree(definition)
  const preservedFiles = Object.entries(files)
    .filter(([relPath]) => relPath !== "factory.yaml")
    .filter(([relPath, { content }]) => !readFile({ model, relPath, content, diagnostics }))
    .map(([relPath]) => relPath)
  withoutRetired(model, input, diagnostics)
  return { model, preservedFiles }
}
