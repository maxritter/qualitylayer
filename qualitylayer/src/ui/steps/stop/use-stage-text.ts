// What a stage wrote down, where no page and no step document holds it: a factory's own stage by its
// output, else by the sections its factory added to the Plan; a review by the file it saved.

import { useEffect, useState } from "react"
import { REVIEW_FILE } from "../../../core/review/review-only.ts"
import { withoutNotes } from "../../../core/spans.ts"
import type { ResolvedFactoryRun } from "../../../factory-contracts.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { useQuery } from "../../hooks.ts"
import { fileOf } from "../../model-core.ts"
import type { StageView } from "../stage-view.ts"

/** The sections the factory adds to the Plan (Bugfix's Reproduction): where its own stages record. */
function recordTitles(run: ResolvedFactoryRun): string[] {
  return Object.values(run.pinnedSpec.blueprint.stages).flatMap((stage) =>
    (stage.planSections ?? []).flatMap((edit) => (edit.op === "add" ? [edit.title] : [])),
  )
}

const written = (markdown: string) =>
  withoutNotes(markdown)
    .replace(/^##[^\n]*\n?/, "")
    .trim() !== ""

function useStageRecord(
  task: TaskDetail,
  run: ResolvedFactoryRun | null,
  api: Api | undefined,
): string {
  const [record, setRecord] = useState("")
  const planDoc = fileOf(task, "plan")
  const titles = run === null ? "" : recordTitles(run).join("\n")
  const read = api?.sections
  useEffect(() => {
    setRecord("")
    if (!read || !planDoc || titles === "") return
    let live = true
    const wanted = titles.split("\n")
    read(task.id, planDoc).then(
      (doc) => {
        if (!live) return
        setRecord(
          doc.sections
            .filter((s) => wanted.includes(s.title) && written(s.markdown))
            .map((s) => s.markdown)
            .join("\n\n"),
        )
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [read, task.id, planDoc, titles])
  return record
}

/** The stage's own words; null while they are being read. */
export function useStageText(
  task: TaskDetail,
  { surface, stage, run, attempt, body, hold }: StageView,
  api: Api | undefined,
): string | null {
  const own = surface === "stage" && body === "document"
  const output = attempt?.output ?? ""
  const record = useStageRecord(task, own && output === "" && hold !== null ? run : null, api)
  const { data: review, error } = useQuery(
    () =>
      surface === "review" && body === "document" && api !== undefined
        ? api.doc(task.id, REVIEW_FILE).then((doc) => doc.markdown)
        : Promise.resolve(""),
    [api, task.id, surface, body, task.reviewOnly?.record?.head, task.reviewOnly?.record?.took],
  )
  if (surface === "review") return error === null ? review : ""
  if (!own) return ""
  return [output, record, attempt?.error, stage?.outputs].find(Boolean) ?? ""
}
