// Canonical evidence targets for kept phase runs. The runner checks once that the folder is a task
// (its Plan document records a current layout). A role names its step: the people's file
// (`NN-step.md`) and the agents' file (`agents/NN-step.md`) are one document, and a section is
// found in whichever of the two holds it. `artifacts` and `research` are the task's drawn artifacts
// and its research helpers' reports, one document each; `plan-page` is the page drawn for the Plan.
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import {
  ARTIFACT_DIR,
  agentFileOf,
  type DocRole,
  FACTORY_LAYOUT,
  folderDoc,
  isTaskFrontmatter,
  LAYOUT,
  NAMES,
  RESEARCH_DIR,
} from "../../src/core/docs/names.ts"
import { stopPageName } from "../../src/core/stop/names.ts"

export const DOCUMENT_TARGETS = [...Object.keys(NAMES), "artifacts", "plan-page", "research"] as (
  | DocRole
  | "artifacts"
  | "plan-page"
  | "research"
)[]
export type DocumentTarget = (typeof DOCUMENT_TARGETS)[number]
export type EvidenceRun = {
  repo: string
  state: string
  slug: string
}
export type DocumentCheck = {
  file?: string
  target?: DocumentTarget
  section?: string
  count?: number
}

/** The files of a task folder kept one per document: the drawn artifacts and the helpers' reports. */
const FOLDERS = {
  artifacts: { dir: ARTIFACT_DIR, glob: "*.html" },
  research: { dir: RESEARCH_DIR, glob: "*.md" },
} as const

/** A page is one file, or a folder's index. */
const PLAN_PAGE = [".html", "/index.html"].map((end) =>
  join(ARTIFACT_DIR, `${stopPageName("plan")}${end}`),
)

/** A missing required heading fails even when its only assertion is negative. */
function section(markdown: string, heading: string): string {
  const lines = markdown.split(/\r?\n/)
  // Headings inside literal examples do not prove a real document section.
  let fence: { char: string; length: number } | null = null
  let start = -1
  let end = lines.length
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ""
    const delimiter = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (fence !== null) {
      if (
        delimiter?.[1]?.[0] === fence.char &&
        delimiter[1].length >= fence.length &&
        delimiter[2]?.trim() === ""
      )
        fence = null
      continue
    }
    if (delimiter?.[1]) {
      fence = { char: delimiter[1][0] as string, length: delimiter[1].length }
      continue
    }
    if (start !== -1 && end === lines.length && /^##\s+/.test(line)) end = i
    if (line.trimEnd() === `## ${heading}`) {
      if (start !== -1) throw new Error(`duplicate section ${heading}`)
      start = i
    }
  }
  if (start === -1) throw new Error(`missing section ${heading}`)
  return lines.slice(start + 1, end).join("\n")
}

export class EvalDocuments {
  private tasks = new WeakSet<EvidenceRun>()

  /** Throws unless the run's folder is a task with a current Plan layout. */
  task(run: EvidenceRun): void {
    if (this.tasks.has(run)) return
    const path = join(run.repo, "docs/plans", run.slug, NAMES.plan)
    const { frontmatter } = existsSync(path)
      ? parseDoc(readFileSync(path, "utf8"))
      : { frontmatter: null }
    if (!isTaskFrontmatter(frontmatter))
      throw new Error(
        `${run.slug} is not a task: its identity document does not record layout: ${LAYOUT} or ${FACTORY_LAYOUT}`,
      )
    this.tasks.add(run)
  }

  read(check: DocumentCheck, run: EvidenceRun): { label: string; texts: string[] } {
    const fill = (text: string) =>
      text.replaceAll("{slug}", run.slug).replaceAll("{state}", run.state)
    // The files that hold the evidence; `documents` counts the documents they make: a role is one,
    // whether or not its agents' file is there.
    let paths: string[]
    let documents: number
    let label: string
    let role: DocRole | null = null
    if (check.target !== undefined) {
      this.task(run)
      const target = check.target
      const dir = join(run.repo, "docs/plans", run.slug)
      label = target
      if (target === "plan-page") {
        paths = PLAN_PAGE.map((file) => join(dir, file)).filter((path) => existsSync(path))
        documents = paths.length
      } else if (target === "artifacts" || target === "research") {
        const folder = join(dir, FOLDERS[target].dir)
        paths = existsSync(folder)
          ? [...new Bun.Glob(FOLDERS[target].glob).scanSync({ cwd: folder, onlyFiles: true })].map(
              (file) => join(folder, file),
            )
          : []
        paths.sort()
        documents = paths.length
      } else {
        role = target
        const name = folderDoc(role)
        documents = existsSync(join(dir, name)) ? 1 : 0
        paths = [name, agentFileOf(role)]
          .map((file) => join(dir, file))
          .filter((path) => existsSync(path))
      }
    } else {
      const file = check.file as string
      const inState = file.startsWith("{state}/")
      const base = inState ? run.state : run.repo
      const pattern = fill(inState ? file.slice("{state}/".length) : file)
      // Literal repository/runtime checks preserve the runner's existing glob semantics.
      const matches = [...new Bun.Glob(pattern).scanSync({ cwd: base, dot: true })]
      paths = [join(base, matches[0] ?? pattern)].filter((path) => existsSync(path))
      documents = paths.length
      label = file
    }
    const count = check.count
    if (count !== undefined && documents !== count)
      throw new Error(`${label}: ${documents} files, expected ${count}`)
    if (count === undefined && documents === 0) throw new Error(`${label}: missing`)
    const heading = check.section
    if (heading !== undefined) label += ` § ${heading}`
    const read = (path: string) => readFileSync(path, "utf8")
    try {
      if (role !== null) {
        const texts = paths.map(read)
        if (heading === undefined) return { label, texts: [texts.join("\n\n")] }
        // The section is in the people's file or the agents' file; in both it is ambiguous.
        const found = texts.flatMap((text) => {
          try {
            return [section(text, heading)]
          } catch (error) {
            if ((error as Error).message === `missing section ${heading}`) return []
            throw error
          }
        })
        if (found.length === 0) throw new Error(`missing section ${heading}`)
        if (found.length > 1) throw new Error(`duplicate section ${heading}`)
        return { label, texts: found }
      }
      return {
        label,
        texts: paths.map((path) =>
          heading === undefined ? read(path) : section(read(path), heading),
        ),
      }
    } catch (error) {
      throw new Error(`${label}: ${(error as Error).message}`)
    }
  }
}
