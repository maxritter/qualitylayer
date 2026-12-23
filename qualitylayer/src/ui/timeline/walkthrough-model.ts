import { LASTING_ARTIFACTS } from "../../core/artifact/format.ts"
import { parseArtifactReference } from "../../core/artifact/reference.ts"
import { screenSize, type WalkScreen } from "../../core/review/screen-pairs.ts"
import type { WalkFile, Walkthrough as WalkthroughView } from "../../core/review/walkthrough.ts"
import type { LoadEvidence } from "./parts.tsx"

/** One row of the change: a step of the build, or what stands outside the steps. */
export type Row = {
  key: string
  /** The step's number; null for a row of its own kind. */
  n: number | null
  title: string
  summary: string
  tasks: WalkthroughView["slices"][number]["tasks"]
  decisions: string[]
  files: WalkFile[]
}

/** The change's groups as Built reads them: the slices, then the rows of their own kind. */
export type ReviewFileGroups = Pick<
  WalkthroughView,
  "slices" | "planDecisions" | "decided" | "fixes" | "untraced" | "changeScope" | "documents"
>

/** The files no edit record names, beside the slices: a command of the agent's often wrote them. */
export const UNTRACED_TITLE = "Other changes"
export const UNTRACED_WHY = "Changed while this task was built, for example by a command."

export function rowsOf(view: ReviewFileGroups, owner?: string): Row[] {
  const rows: Row[] = view.slices.map((s) => ({
    key: String(s.n),
    n: s.n,
    title: s.title,
    summary: s.summary,
    tasks: s.tasks,
    decisions: s.decisions,
    files: s.files,
  }))
  if (view.planDecisions.length > 0 || view.decided.length > 0)
    rows.push({
      key: "plan",
      n: null,
      title: view.slices.length === 0 ? "Changed files" : "Outside the steps",
      summary: "",
      tasks: [],
      decisions: view.planDecisions,
      files: view.decided,
    })
  if (view.fixes.length > 0)
    rows.push({
      key: "fixes",
      n: null,
      title: owner !== undefined ? "Changed after the review" : "Changed after your review",
      summary:
        owner !== undefined
          ? "To make the changes the review asked for."
          : "To make the changes you asked for.",
      tasks: [],
      decisions: [],
      files: view.fixes,
    })
  if (view.untraced?.length)
    rows.push({
      key: "untraced",
      n: null,
      title: UNTRACED_TITLE,
      summary: UNTRACED_WHY,
      tasks: [],
      decisions: [],
      files: view.untraced,
    })
  return rows
}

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

/** The words under a surface's picture: its size and theme, and what is wrong with it if anything. */
export const captionOf = (screen: WalkScreen): string =>
  [
    screenSize(screen),
    screen.theme,
    screen.outcome === "captured" ? "captured by the independent review" : screen.outcome,
  ].join(" · ")
