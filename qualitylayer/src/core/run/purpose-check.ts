// Whether a value from a request or a stored record is a run's purpose or a terminal's context.

import { isNativeAgent } from "../agents/ids.ts"
import { readCanvasRequest, sameCanvas } from "../artifact/canvas-assignment.ts"
import type { RunPurpose, TerminalContext } from "./contracts.ts"

type Fields = Record<string, unknown>
/** Whether a field holds words. */
type HasText = (key: string) => boolean

function isArtifactPurpose(v: Fields, text: HasText): boolean {
  const validScope = v.scope === "task" || v.scope === "project"
  const validText = text("id") && text("file") && text("revision")
  if (v.canvas !== undefined) {
    const canvas = readCanvasRequest(v.canvas)
    if (
      !canvas ||
      !validScope ||
      !sameCanvas(canvas, {
        scope: v.scope as "task" | "project",
        owner: v.id as string,
        file: v.file as string,
      })
    )
      return false
  }
  return validScope && validText && text("request")
}

const isNewTaskPurpose = (v: Fields, text: HasText): boolean =>
  // A review's request may be empty: it then reviews the current branch. A ticket link carries its own.
  v.type === "review" || v.from !== undefined ? typeof v.request === "string" : text("request")

function isTerminalPurpose(v: Fields): boolean {
  const validShell = v.shell === undefined || v.shell === true
  return validShell && (v.context === undefined || isTerminalContext(v.context))
}

function isFactoryPurpose(v: Fields, text: HasText): boolean {
  const named = text("project") && text("checkout") && text("factory") && text("request")
  return named && (v.stage === undefined || text("stage"))
}

const PURPOSE_CHECKS = new Map<unknown, (v: Fields, text: HasText) => boolean>([
  ["task", (_v, text) => text("task")],
  ["new-task", isNewTaskPurpose],
  ["terminal", isTerminalPurpose],
  ["factory", isFactoryPurpose],
  ["artifact", isArtifactPurpose],
])

export function isRunPurpose(value: unknown): value is RunPurpose {
  if (!value || typeof value !== "object") return false
  const v = value as Fields
  const text: HasText = (key) => typeof v[key] === "string" && (v[key] as string).length > 0
  return PURPOSE_CHECKS.get(v.kind)?.(v, text) ?? false
}

function isArtifactTerminalContext(v: Fields, bounded: HasText): boolean {
  const validScope = v.scope === "task" || v.scope === "project"
  const validRevision = typeof v.revision === "string" && /^[a-f0-9]{64}$/.test(v.revision)
  const validFields = bounded("id") && bounded("file") && validRevision
  return v.kind === "artifact" && validScope && validFields
}

export function isTerminalContext(value: unknown): value is TerminalContext {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const v = value as Fields
  if (v.kind === "agent-setup")
    return (
      Object.keys(v).every((key) => ["kind", "agent", "operation"].includes(key)) &&
      isNativeAgent(v.agent) &&
      (v.operation === "install" || v.operation === "sign-in")
    )
  const bounded = (key: string) =>
    typeof v[key] === "string" &&
    (v[key] as string).length > 0 &&
    (v[key] as string).length <= 4096 &&
    !(v[key] as string).includes("\0")
  const fields = v.kind === "task" ? ["kind", "task"] : ["kind", "scope", "id", "file", "revision"]
  if (!Object.keys(v).every((key) => fields.includes(key))) return false
  return v.kind === "task" ? bounded("task") : isArtifactTerminalContext(v, bounded)
}
