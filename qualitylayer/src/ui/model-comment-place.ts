import { COMMENTABLE_FILES } from "../core/docs/names.ts"
import { type Filed, viewedStep } from "./model-core.ts"

export function commentTarget(view: string, task?: Filed): string | null {
  const step = viewedStep(view)
  const document = step === null ? undefined : task?.files.find((file) => file.role === step)
  if (document) return document.name
  if (view === "verify") return "final"
  if (view === "checkpoint") return "build"
  return COMMENTABLE_FILES.includes(view) ? view : null
}
