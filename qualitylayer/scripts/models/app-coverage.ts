// The coverage manifests of the two models that draw App screens: the App Model
// (artifacts/app/app-model/coverage.json) and the Workflow model (artifacts/app/workflow/coverage.json,
// the pages of the stages). Each lists every preview page with its status, the App source that draws it and
// a demo URL where the App shows that state. Both have the same format and the same check.
//
//   built        the App matches the page; `files` names the source that renders it
//   planned      the page is the agreed design and the App does not match yet; `gap` says how
//   exploration  a study sheet or superseded page with no App counterpart to keep in step
//
// The check: every top-level page in the folder is listed, every listed page exists, a built page maps
// at least one file and every file it maps exists, a planned page says what is missing (and may name
// files that do not exist yet).

import type { Finding, ModelName } from "./finding.ts"
import type { Tree } from "./tree.ts"

export const APP_MODEL = "qualitylayer/artifacts/app/app-model/"
export const COVERAGE = `${APP_MODEL}coverage.json`
export const WORKFLOW_MODEL = "qualitylayer/artifacts/app/workflow/"
export const WORKFLOW_COVERAGE = `${WORKFLOW_MODEL}coverage.json`
export const APP_SOURCE = "qualitylayer/src/ui/"

/** A model whose pages map App source: where its pages and its coverage manifest are. */
export type CoverageSpec = { model: ModelName; title: string; dir: string; file: string }
export const APP_SPEC: CoverageSpec = {
  model: "app",
  title: "App Model",
  dir: APP_MODEL,
  file: COVERAGE,
}
export const WORKFLOW_SPEC: CoverageSpec = {
  model: "workflow",
  title: "Workflow model",
  dir: WORKFLOW_MODEL,
  file: WORKFLOW_COVERAGE,
}
export const COVERAGE_SPECS: readonly CoverageSpec[] = [APP_SPEC, WORKFLOW_SPEC]
const STATUSES = ["built", "planned", "exploration"] as const

export type PageStatus = (typeof STATUSES)[number]
export type CoverageEntry = {
  status: PageStatus
  /** Repository-relative App source files that render the page's distinctive UI. */
  files: string[]
  /** `/app-demo/?…` showing that state in the App, or null when the demo has none. */
  demo: string | null
  /** What a planned page still lacks in the App, in one line. */
  gap?: string
  /** Why an exploration page has no App counterpart, or anything else worth a line. */
  note?: string
}
export type Coverage = { pages: Record<string, CoverageEntry> }

/** The pages the Artifacts library shows for the model: the `.html` files at the top of the folder. */
export function modelPages(tree: Tree, dir = APP_MODEL): string[] {
  return tree
    .list(dir)
    .map((path) => path.slice(dir.length))
    .filter((name) => !name.includes("/") && name.endsWith(".html"))
    .sort()
}

export function parseCoverage(text: string | undefined): Coverage | string {
  if (text === undefined) return "coverage.json is missing"
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return `coverage.json is not valid JSON (${(error as Error).message})`
  }
  const pages = (raw as { pages?: unknown })?.pages
  if (!pages || typeof pages !== "object" || Array.isArray(pages))
    return "coverage.json has no pages object"
  return raw as Coverage
}

export function readCoverage(tree: Tree, spec: CoverageSpec = APP_SPEC): Coverage | string {
  return parseCoverage(tree.read(spec.file))
}

/**
 * Every model's coverage that exists in the tree. The Workflow model's is skipped when the file is
 * absent (a commit made before it had one).
 */
export function readCoverages(tree: Tree): { spec: CoverageSpec; coverage: Coverage }[] {
  const out: { spec: CoverageSpec; coverage: Coverage }[] = []
  for (const spec of COVERAGE_SPECS) {
    if (spec !== APP_SPEC && tree.read(spec.file) === undefined) continue
    const coverage = readCoverage(tree, spec)
    if (typeof coverage !== "string") out.push({ spec, coverage })
  }
  return out
}

export function checkAppCoverage(tree: Tree): Finding[] {
  return checkCoverage(tree, APP_SPEC)
}

type CoverageError = (id: string, message: string, fix?: string) => Finding

type CoverageCheckContext = {
  tree: Tree
  spec: CoverageSpec
  pages: Set<string>
  prefix: string
  err: CoverageError
  findings: Finding[]
}

function validateMappedFiles(ctx: CoverageCheckContext, page: string, entry: CoverageEntry): void {
  const { tree, err, findings } = ctx
  const files = Array.isArray(entry.files) ? entry.files : []
  if (!Array.isArray(entry.files))
    findings.push(err(`files/${page}`, `${page} has no files list`, `add "files": [...]`))
  for (const file of files) {
    if (typeof file !== "string" || !isAppFile(file)) {
      findings.push(
        err(
          `file-path/${page}/${file}`,
          `${page} maps ${JSON.stringify(file)}, which is not App source (qualitylayer/src/ or qualitylayer/app/frontend/)`,
          `use a repository-relative path such as ${APP_SOURCE}Home.tsx`,
        ),
      )
      continue
    }
    if (entry.status === "built" && !tree.has(file))
      // A planned page may name the files that will implement it before they exist.
      findings.push(
        err(
          `deleted-file/${page}/${file}`,
          `${page} is built but maps ${file}, which does not exist`,
          `point the entry at the file that renders it now, or mark the page planned with its gap`,
        ),
      )
  }
  if (entry.status === "built" && files.length === 0)
    findings.push(
      err(
        `built-without-files/${page}`,
        `${page} is built but maps no App source`,
        `list the component files that render it`,
      ),
    )
}

function validateCoverageEntry(
  ctx: CoverageCheckContext,
  page: string,
  entry: CoverageEntry,
): void {
  const { spec, pages, prefix, err, findings } = ctx
  if (!pages.has(page)) {
    // A planned page can be listed by one session while another is still drawing it.
    findings.push({
      ...err(
        `missing-page/${page}`,
        `coverage.json lists ${page}, which is not in the ${spec.title} folder`,
        `remove its entry from ${spec.file}, or restore the page`,
      ),
      level: entry?.status === "built" ? "error" : "warn",
    })
    return
  }
  if (!STATUSES.includes(entry?.status as PageStatus)) {
    findings.push(
      err(
        `status/${page}`,
        `${page} has status ${JSON.stringify(entry?.status)}`,
        `set it to built, planned or exploration`,
      ),
    )
    return
  }
  validateMappedFiles(ctx, page, entry)
  if (entry.status === "planned" && !entry.gap?.trim())
    findings.push(
      err(
        `planned-without-gap/${page}`,
        `${page} is planned but says nothing about what is missing`,
        `add a one-line "gap"`,
      ),
    )
  const validDemo =
    entry.demo === null || (typeof entry.demo === "string" && entry.demo.startsWith("/app-demo/"))
  if (!validDemo)
    findings.push(
      err(
        `demo/${page}`,
        `${page} has demo ${JSON.stringify(entry.demo)}`,
        `use "/app-demo/?…#/…" or null when the demo cannot show it`,
      ),
    )
  if (entry.status === "planned")
    findings.push({
      model: spec.model,
      level: "planned",
      id: `${prefix}/planned/${page}`,
      message: `${page}: ${entry.gap}`,
    })
}

export function checkCoverage(tree: Tree, spec: CoverageSpec): Finding[] {
  // The App Model's ids stay `app/<kind>/<page>`; the Workflow model's are `workflow/coverage/<kind>/<page>`.
  const prefix = spec.model === "app" ? "app" : "workflow/coverage"
  const err: CoverageError = (id, message, fix) => ({
    model: spec.model,
    level: "error",
    id: `${prefix}/${id}`,
    message,
    fix,
  })
  const coverage = readCoverage(tree, spec)
  if (typeof coverage === "string")
    return [
      err("coverage", coverage, `restore ${spec.file} (one entry per page: status, files, demo)`),
    ]
  const findings: Finding[] = []
  const pages = modelPages(tree, spec.dir)
  const ctx: CoverageCheckContext = {
    tree,
    spec,
    pages: new Set(pages),
    prefix,
    err,
    findings,
  }
  const listed = coverage.pages
  const article = /^[aeiou]/i.test(spec.title) ? "an" : "a"
  for (const page of pages) {
    if (!(page in listed))
      findings.push(
        err(
          `unlisted/${page}`,
          `${page} is ${article} ${spec.title} page with no coverage entry`,
          `add "${page}": { "status": "built" | "planned" | "exploration", "files": [...], "demo": "/app-demo/?…" | null } to ${spec.file}`,
        ),
      )
  }
  for (const [page, entry] of Object.entries(listed)) validateCoverageEntry(ctx, page, entry)
  return findings
}

/** The pages that map `file`. */
export function pagesForFile(coverage: Coverage, file: string): string[] {
  return Object.entries(coverage.pages)
    .filter(([, entry]) => Array.isArray(entry.files) && entry.files.includes(file))
    .map(([page]) => page)
}

/** The model files a page loads (its local scripts and stylesheets), repository-relative. */
export function pageDependencies(tree: Tree, page: string, dir = APP_MODEL): string[] {
  const html = tree.read(`${dir}${page}`) ?? ""
  const found = new Set<string>()
  for (const match of html.matchAll(/\b(?:src|href)\s*=\s*"([^"#?]+)"/g)) {
    const ref = match[1] as string
    if (/^[a-z]+:/i.test(ref) || ref.startsWith("/") || ref.startsWith("..")) continue
    found.add(`${dir}${ref.replace(/^\.\//, "")}`)
  }
  return [...found].sort()
}

/** App source a page may map: the App's TypeScript and styles, and the native window's first page. */
export const isAppFile = (path: string): boolean =>
  path.startsWith("qualitylayer/src/") || path.startsWith("qualitylayer/app/frontend/")

export const isTestFile = (path: string): boolean =>
  /\.(test|spec)\.[cm]?[jt]sx?$/.test(path) || /(^|\/)__tests__\//.test(path)
