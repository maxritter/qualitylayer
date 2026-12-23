// The pictures a task made, in its Files tab: the diagrams of the Plan and of Verify, each opening the
// page it stands on, and the screenshots of the latest check, which open large.

import {
  BlocksIcon,
  Columns2Icon,
  ListOrderedIcon,
  type LucideIcon,
  WorkflowIcon,
} from "lucide-react"
import { useCallback, useMemo } from "react"
import type { VerificationScreens } from "../../../core/review/screen-evidence.ts"
import type { TaskDetail } from "../../api.ts"
import { useSeenOnScreen } from "../../files/seen-on-screen.ts"
import { useQuery } from "../../hooks.ts"
import { stepLabel, stepView } from "../../model.ts"
import { stepDocumentOf } from "../../step-page/document.ts"
import { jumpTo } from "../../step-page/jump.ts"
import { type Picture, PictureViewer } from "../../step-page/kit/PictureViewer.tsx"
import { BLANK, useEvidenceSources } from "../../steps/evidence-pictures.ts"
import { type DiagramKind, diagramsOf as planDiagrams } from "../../steps/plan/plan-diagrams.ts"
import { picturesOf } from "../../steps/verify/Pictures.tsx"
import { cut } from "../../steps/verify/pull-request-view.ts"
import { diagramsOf as verifyDiagrams } from "../../steps/verify/record.ts"
import { loadVerificationScreens, type ScreenEvidenceApi } from "../../steps/verify/screens-api.ts"

const DIAGRAM_ICONS: Record<DiagramKind, LucideIcon> = {
  "before-after": Columns2Icon,
  flow: WorkflowIcon,
  sequence: ListOrderedIcon,
  state: BlocksIcon,
}

type MadeDiagram = {
  step: "plan" | "verify"
  id: string
  title: string
  kind: DiagramKind
  code: string
}

const sectionOf = (task: Pick<TaskDetail, "pages">, step: MadeDiagram["step"]): string =>
  cut(stepDocumentOf(task, step)?.markdown ?? "").find(({ heading }) => heading === "Diagrams")
    ?.text ?? ""

/** The diagrams written into the Plan and Verify; one drawn in both is listed where it came first. */
export function diagramsMade(task: Pick<TaskDetail, "pages">): MadeDiagram[] {
  const drawn = new Set<string>()
  return [
    ...planDiagrams(sectionOf(task, "plan")).map((item) => ({ ...item, step: "plan" as const })),
    // Verify writes the sentence before its diagram: that says more than its kind.
    ...verifyDiagrams(sectionOf(task, "verify")).map((item) => ({
      ...item,
      title: item.caption || item.title,
      step: "verify" as const,
    })),
  ].filter(({ code }) => !drawn.has(code) && drawn.add(code))
}

export function FilesDiagrams({
  task,
  onOpen,
}: {
  task: TaskDetail
  onOpen: (view: string) => void
}) {
  const diagrams = useMemo(() => diagramsMade(task), [task])
  if (diagrams.length === 0) return null
  const open = ({ step, id }: MadeDiagram) => {
    onOpen(stepView(task, step))
    // The page draws first; then its Diagrams section comes into view, at this diagram's tab.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const heading = document.querySelector<HTMLElement>('[data-passage-section="diagrams"]')
        if (heading === null) return
        heading
          .closest("section")
          ?.querySelector<HTMLElement>(`[role="tab"][id$="-t-${id}"]`)
          ?.click()
        jumpTo(heading)
      }),
    )
  }
  return (
    <section aria-label="Diagrams" data-testid="files-diagrams">
      <h3>
        <span>Diagrams</span>
        <span>{diagrams.length}</span>
      </h3>
      {diagrams.map((diagram) => {
        const Icon = DIAGRAM_ICONS[diagram.kind]
        return (
          <button
            key={`${diagram.step}:${diagram.id}`}
            type="button"
            className="ir-file-row ir-words-row"
            title={diagram.title}
            onClick={() => open(diagram)}
          >
            <Icon size={13} aria-hidden="true" />
            <span>{diagram.title}</span>
            <small>{stepLabel(diagram.step)}</small>
          </button>
        )
      })}
    </section>
  )
}

/** The screens captured for the Interface, then the pictures the latest check cites, each file once. */
export function screenshotsOf(
  found: VerificationScreens | null,
  sources: ReadonlyMap<string, string>,
): { pictures: Picture[]; files: string[] } {
  const cited = picturesOf((found?.runs ?? []).slice(0, 1), sources)
  const captured = (found?.screens ?? []).flatMap((screen) =>
    screen.file !== null && !screen.stale ? [{ file: screen.file, screen }] : [],
  )
  const shown = new Set(captured.map(({ file }) => file))
  const rest = cited.files.flatMap((file, at) =>
    shown.has(file) ? [] : [{ file, picture: cited.pictures[at] as Picture }],
  )
  return {
    files: [...captured.map(({ file }) => file), ...rest.map(({ file }) => file)],
    pictures: [
      ...captured.map(({ file, screen }) => ({
        src: sources.get(file) ?? BLANK,
        caption: `${screen.title} · ${screen.width} · ${screen.theme}`,
        run: "interface",
        runLabel: "Interface",
        mode: "scripted" as const,
      })),
      ...rest.map(({ picture }) => picture),
    ],
  }
}

/** Pictures in the strip before "+N": two rows of a sidebar. */
const STRIP = 5

export function FilesScreenshots({ task, api }: { task: TaskDetail; api: ScreenEvidenceApi }) {
  const { ref, seen } = useSeenOnScreen()
  const stamp = task.evidence.filter((file) => /\.png$/i.test(file)).join("\n")
  const found = useQuery(
    (signal) =>
      seen && stamp !== "" ? loadVerificationScreens(api, task.id, signal) : Promise.resolve(null),
    [api, task.id, seen, stamp],
  )
  const files = useMemo(() => screenshotsOf(found.data, new Map()).files, [found.data])
  const load = useCallback((name: string) => api.evidence(task.id, name), [api, task.id])
  const sources = useEvidenceSources(files, load)
  const { pictures } = useMemo(() => screenshotsOf(found.data, sources), [found.data, sources])
  // Nothing captured, or read and found empty: no heading over nothing.
  if (stamp === "" || (found.data !== null && pictures.length === 0)) return null
  return (
    <section ref={ref} aria-label="Screenshots" data-testid="files-screenshots">
      <h3>
        <span>Screenshots</span>
        <span>{pictures.length > 0 ? pictures.length : null}</span>
      </h3>
      {found.error !== null ? (
        <p className="ir-doc-note" role="status">
          Could not read the screenshots.{" "}
          <button type="button" className="q-link" onClick={found.reload}>
            Try again
          </button>
        </p>
      ) : (
        <PictureViewer
          pictures={pictures}
          show={pictures.slice(0, STRIP).map((_, index) => index)}
          more
          latestFirst
        />
      )}
    </section>
  )
}
