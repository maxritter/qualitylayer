import { titleOfName } from "./format-html.ts"

/** A document can show a task artifact or a page registered in its own project's Library. */
export type ArtifactReference = {
  file: string
  scope: "task" | "project"
  section?: string
  /** Bounded review identity; a focused section remains part of the surface. */
  key: string
}

export const ARTIFACT_REFERENCE =
  /^(?=.{1,500}$)(?:[a-z0-9][a-z0-9-]*|(?:artifacts|design)\/(?:[a-z0-9][a-z0-9-]*\/)?[A-Za-z0-9_][A-Za-z0-9._-]*\.html|\.qualitylayer\/(?:artifacts|designs)\/[a-z0-9][a-z0-9-]*\/[A-Za-z0-9_][A-Za-z0-9._-]*\.html)(?:#[A-Za-z][A-Za-z0-9_-]{0,159})?$/

export function parseArtifactReference(value: string): ArtifactReference | null {
  if (value.length > 500 || !ARTIFACT_REFERENCE.test(value)) return null
  const [path = "", section] = value.split("#")
  if (path.split("/").some((part) => part === "." || part === "..")) return null
  const file = path.includes("/") ? path : `artifacts/${path}.html`
  const scope = file.startsWith(".qualitylayer/") ? "project" : "task"
  const key = file
    .replace(/^(?:artifacts|design)\//, "")
    .replace(/^\.qualitylayer\/(?:artifacts|designs)\//, "project/")
  const surface = key.includes("/") ? key : key.replace(/\.html$/, "")
  return {
    file,
    scope,
    ...(section ? { section } : {}),
    key: section ? `${surface}#${section}` : surface,
  }
}

/**
 * A reference in words, for a tab or a heading when nothing names it better: its section, else its
 * page, else its artifact ("plan-reviewers" → "Plan reviewers"). Never the path.
 */
export function referenceName(value: string): string {
  const [path = "", section] = value.split("#")
  const page = path.split("/").pop() ?? ""
  const target = section || page || value
  return target.trim() === "" ? value : titleOfName(target)
}
