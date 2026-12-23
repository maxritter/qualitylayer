// The pictures a task's verdicts cite, as Files lists them: a picture is named by the scenario it
// shows ("Scenario 5") or its acceptance step, never by the Done means points it proves. That mapping
// stays in the record.

import type { VerificationRun } from "../../../core/review/screen-evidence.ts"
import type { Picture } from "../../step-page/kit/PictureViewer.tsx"
import { BLANK } from "../evidence-pictures.ts"

/** "Second review" for the latest of two, "First review" for the earlier: the runs in the order they were taken. */
const ORDINALS = ["First", "Second", "Third", "Fourth", "Fifth"]

/** The run's heading in the index: its ordinal among the runs, oldest first. */
export const runLabel = (index: number): string => `${ORDINALS[index] ?? `Run ${index + 1}`} review`

/**
 * What a picture is called: the scenario (or task) its verdicts cite, without the Done means points, or
 * its acceptance step when only points cite it.
 */
export function pictureLabel(cites: string | undefined, step: string | undefined): string {
  const kept = (cites ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "" && !/^done means\b/i.test(part))
  if (kept.length > 0) return kept.join(", ")
  return step !== undefined && step !== "" ? `Acceptance step ${step}` : "Picture"
}

/** The cited pictures, oldest run first (the viewer lists the latest run first), without text outputs. */
export function picturesOf(
  runs: readonly VerificationRun[],
  sources: ReadonlyMap<string, string>,
): { pictures: Picture[]; files: string[] } {
  const oldestFirst = [...runs].reverse()
  const pictures: Picture[] = []
  const files: string[] = []
  oldestFirst.forEach((run, index) => {
    for (const file of run.files) {
      if (file.kind !== "picture") continue
      files.push(file.file)
      pictures.push({
        src: sources.get(file.file) ?? BLANK,
        caption: pictureLabel(file.cites, file.step),
        run: run.run,
        runLabel: runLabel(index),
        mode: run.mode,
        ...(file.step !== undefined ? { step: file.step } : {}),
      })
    }
  })
  return { pictures, files }
}
