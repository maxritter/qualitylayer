// Every file a permission request would change: in its fields, in the edits and files it lists, in its patch.

import { isApprovalObject } from "./approvals-viewing.ts"

/** The files a patch names: changed, added, deleted and moved ones. */
function patchPaths(patch: string): string[] {
  const own = [
    ...patch.matchAll(/^\*\*\* (Update|Add|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm),
  ]
  if (own.length > 0)
    return own.map(([, verb, path, moved]) => {
      if (moved !== undefined) return `Move to: ${moved.trim()}`
      return verb === "Delete" ? `Delete: ${path?.trim()}` : `${path?.trim()}`
    })
  return [...patch.matchAll(/^(?:(?:---|\+\+\+) (?:[ab]\/)?|rename (?:from|to) )(.+)$/gm)]
    .map(([, path]) => `${path?.trim()}`)
    .filter((path) => path !== "/dev/null")
}

const NAMES_A_PATH = /path|^files?$|file_?name|^(?:from|to|source|target|destination)$/i
const PATCH_KEYS = new Set(["command", "patch", "patchText", "input"])
/** The words of a change; the paths inside them are listed. */
export const CHANGE_KEYS = new Set([
  ...["content", "old_string", "new_string", "oldString", "newString", "new_source"],
  ...["edits", "files", "diff"],
])

/** Every path a file tool's input holds, at any depth. */
export function pathsIn(value: unknown, key = ""): string[] {
  if (typeof value === "string") {
    if (PATCH_KEYS.has(key)) return patchPaths(value)
    return value !== "" && NAMES_A_PATH.test(key) ? [value] : []
  }
  if (Array.isArray(value)) return value.flatMap((each) => pathsIn(each, key))
  if (!isApprovalObject(value)) return []
  const paths = Object.entries(value).flatMap(([name, each]) => pathsIn(each, name))
  return /^(?:delet|remov)/i.test(`${value.status ?? value.type}`)
    ? paths.map((path) => `Delete: ${path}`)
    : paths
}
