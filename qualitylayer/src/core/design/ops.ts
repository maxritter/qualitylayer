// Pure atomic DesignOp application against a cloned DesignModel.
// Any invalid op or post-batch validation issue rejects the whole batch cleanly.

import { err, ok, type Result } from "../../ctx.ts"
import { applyOneOp } from "./op-appliers.ts"
import { childNodesOf, type DesignModel, type DesignOp, type ScreenNode } from "./schema.ts"
import { validateDesignModel } from "./validate-model.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

function referencesDeleted(node: ScreenNode, deleted: Set<string>): string | undefined {
  if (node.componentId && deleted.has(node.componentId)) return node.componentId
  for (const child of childNodesOf(node)) {
    const reference = referencesDeleted(child, deleted)
    if (reference) return reference
  }
}

function findDeletedReference(model: DesignModel, deleted: Set<string>) {
  for (const component of Object.values(model.components)) {
    const absent = component.body && referencesDeleted(component.body, deleted)
    if (absent) return absent
  }
  for (const screen of Object.values(model.screens)) {
    const roots = [screen.root, ...(screen.variants ?? []).map(({ root }) => root)]
    for (const root of roots) {
      const absent = root && referencesDeleted(root, deleted)
      if (absent) return absent
    }
  }
}

/** Apply a batch of DesignOps onto a cloned model and validate the result atomically. */
export function applyDesignOps(base: DesignModel, ops: readonly DesignOp[]): Result<DesignModel> {
  if (!Array.isArray(ops) || ops.length === 0) return bad("ops must be a non-empty array")
  const draft = structuredClone(base)
  for (const [idx, op] of ops.entries()) {
    const res = applyOneOp(draft, op)
    if (!res.ok) return bad(`op[${idx}] (${op?.op ?? "unknown"}): ${res.error.message}`)
  }
  const deleted = new Set(
    ops.flatMap((op) =>
      op.op === "deleteComponent" && !Object.hasOwn(draft.components, op.id) ? [op.id] : [],
    ),
  )
  const survivingReference = deleted.size && findDeletedReference(draft, deleted)
  if (survivingReference) return bad(`component "${survivingReference}" is still used`)
  const issues = validateDesignModel(draft)
  if (issues.length > 0) {
    const first = issues[0]
    return bad(`design validation failed (${issues.length}): ${first?.path}: ${first?.message}`)
  }
  return ok(draft)
}
