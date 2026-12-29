// What tells two versions of a factory apart: its own files, and the components it runs with them.

import type { FactorySpec } from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { computeRecordTreeDigest, sha256Text } from "./components/digest.ts"
import type { FactoryFolder } from "./personal.ts"
import { personalDir } from "./personal-dir.ts"

/** The same for two copies with the same files that use the same components, wherever these lie. */
export function contentDigestOf(
  { files }: FactoryFolder,
  { relDir, components }: FactorySpec,
): string {
  const personal = personalDir(relDir) !== undefined
  const own = Object.entries(files).filter(([path]) => !personal || !path.startsWith("components/"))
  return withComponents(computeRecordTreeDigest(Object.fromEntries(own)), components)
}

/**
 * The digest with the repository's or the person's own components the factory runs: a trigger that is
 * on, and a start form, hold for these as for its own files.
 */
export function withComponents(digest: string, components: FactorySpec["components"]): string {
  const local = Object.entries(components)
    .filter(([ref]) => ref.startsWith("local/"))
    .map(([ref, component]) => `${ref} ${component.digest}`)
  return local.length === 0 ? digest : sha256Text([digest, ...local.sort(byCode)].join("\n"))
}
