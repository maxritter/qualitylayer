// Built-in blueprint loader reading directly from `#factory-components` (`blueprints/*`).
// Zero duplicated YAML or prompt strings: the open catalog is the single source of truth.
import { catalog } from "#factory-components"
import { computeRecordTreeDigest, type RawTreeFile } from "./components/digest.ts"

/** The blueprints of the open gallery (`factory/blueprints/<name>/`). */
export const BUILTIN_BLUEPRINT_NAMES = [
  "standard",
  "hotfix",
  "delivery",
  "security-hardening",
  "migration-zero-downtime",
  "data-logic-change",
  "pr-review-triage",
  "ci-flake-healer",
  "version-upgrade",
  "performance-fix",
  "docs-and-release",
  "watcher",
  "quick-change",
  "health-check",
  "bugfix",
  "continuous-pr-maintainer",
  "missing-tests",
  "small-cleanups",
  "security-review",
  "browser-walkthrough",
  "docs-keep-up",
  "dependency-updates",
  "issue-sorting",
  "red-check",
  "large-change",
] as const
export type BuiltinBlueprintName = (typeof BUILTIN_BLUEPRINT_NAMES)[number]

export const STANDARD_BLUEPRINT_VERSION = "1.0.0"

/** Extracts all files of one built-in blueprint from `#factory-components`, excluding `component.yaml`. */
export function readBuiltinBlueprintFiles(name: BuiltinBlueprintName = "standard"): {
  files: Record<string, RawTreeFile>
  treeDigest: string
} {
  const prefix = `blueprints/${name}/`
  const files: Record<string, RawTreeFile> = {}
  for (const entry of catalog.files) {
    if (!entry.path.startsWith(prefix)) continue
    const relPath = entry.path.slice(prefix.length)
    if (relPath === "component.yaml") continue
    files[relPath] = { content: entry.text, sha256: entry.sha256 }
  }
  if (!files["factory.yaml"]) {
    throw new Error(`Built-in blueprint "${name}" is missing factory.yaml in #factory-components`)
  }
  return { files, treeDigest: computeRecordTreeDigest(files) }
}
