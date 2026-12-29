import { LASTING_ARTIFACTS } from "../../core/artifact/format.ts"
import { parseArtifactReference } from "../../core/artifact/reference.ts"
import type { WalkScreen } from "../../core/review/screen-pairs.ts"
import type { LoadEvidence } from "./parts.tsx"

/** Screen keys omit a single page's extension and normalize project artifacts to `project/`. */
export function artifactReferenceForScreen(key: string): string | null {
  const hash = key.indexOf("#")
  const page = hash === -1 ? key : key.slice(0, hash)
  const section = hash === -1 ? "" : key.slice(hash)
  const lasting = key.startsWith("project/")
    ? parseArtifactReference(`${LASTING_ARTIFACTS}/${key.slice("project/".length)}`)
    : null
  const reference =
    lasting ??
    parseArtifactReference(
      page.includes("/") ? `artifacts/${key}` : `artifacts/${page}.html${section}`,
    )
  return reference === null
    ? null
    : reference.file + (reference.section ? `#${reference.section}` : "")
}

const hasStoredPicture = (screen: WalkScreen, loadEvidence: LoadEvidence | undefined): boolean =>
  screen.file != null && screen.file !== "" && loadEvidence !== undefined

/** Whether a screen has a built picture to show: inline in a shared copy, or kept evidence to read. */
const hasPicture = (screen: WalkScreen, loadEvidence: LoadEvidence | undefined): boolean =>
  screen.outcome === "captured" &&
  (screen.built !== undefined || hasStoredPicture(screen, loadEvidence))

/**
 * One screen for each changed surface, the lead capture: a captured picture over none, a current one
 * over a stale one, light over dark, the widest. The rest of the surface's sizes and themes are the
 * matrix under it.
 */
export function leadScreens(
  screens: readonly WalkScreen[],
  loadEvidence?: LoadEvidence,
): { key: string; lead: WalkScreen }[] {
  const rank = (screen: WalkScreen) => [
    hasPicture(screen, loadEvidence) ? 0 : 1,
    screen.outcome === "captured" ? 0 : 1,
    screen.stale ? 1 : 0,
    screen.theme === "light" ? 0 : 1,
    -screen.width,
  ]
  const better = (a: WalkScreen, b: WalkScreen) => {
    const [x, y] = [rank(a), rank(b)]
    for (const [index, value] of x.entries()) if (value !== y[index]) return value - (y[index] ?? 0)
    return 0
  }
  return [...new Set(screens.map((screen) => screen.key))].flatMap((key) => {
    const lead = screens.filter((screen) => screen.key === key).sort(better)[0]
    return lead === undefined ? [] : [{ key, lead }]
  })
}
