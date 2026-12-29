// Sorts a factory's files into the tree the rules read, by the place each kind of file has.
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { extensionOf, recordOf } from "../document-values.ts"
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
  /^skills\//,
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

const emptyTree = (
  files: TreeFiles,
  overlayFactoryParsed: ParsedYamlDocument | null,
): LoadedFactoryTree => ({
  factory: null,
  factoryParsed: null,
  overlayFactoryParsed,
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

export function readFactoryTree(
  files: TreeFiles,
  overlayFactoryParsed: ParsedYamlDocument | null,
  diagnostics: FactoryDiagnostic[],
): { model: LoadedFactoryTree; preservedFiles: string[] } {
  const model = emptyTree(files, overlayFactoryParsed)
  const factoryYaml = files["factory.yaml"]
  if (factoryYaml) {
    model.factoryParsed = parseYamlCst(factoryYaml.content, "factory.yaml", diagnostics)
    model.factory = recordOf(model.factoryParsed.value) ?? null
  }
  const preservedFiles = Object.entries(files)
    .filter(([relPath]) => relPath !== "factory.yaml")
    .filter(([relPath, { content }]) => !readFile({ model, relPath, content, diagnostics }))
    .map(([relPath]) => relPath)
  return { model, preservedFiles }
}
