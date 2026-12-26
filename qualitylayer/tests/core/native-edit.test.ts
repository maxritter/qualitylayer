import { expect, test } from "bun:test"
import { type NativeEdit, nativeEdits, replayNativeEdit } from "../../src/core/git/native-edit.ts"
import { present } from "../helpers/present.ts"

test("native argument aliases preserve ordered edits while shell commands grant no receipt", () => {
  const expected: NativeEdit[] = [
    { path: "file.txt", kind: "edit", replacements: [{ before: "old", after: "new", all: true }] },
  ]
  for (const input of [
    { file_path: "file.txt", old_string: "old", new_string: "new", replace_all: true },
    { filePath: "file.txt", oldText: "old", newText: "new", replaceAll: true },
    { path: "file.txt", edits: [{ oldString: "old", newString: "new", replaceAll: true }] },
  ])
    expect(nativeEdits("tools.MultiEdit", input)).toEqual(expected)
  expect(nativeEdits("exec_command", { command: "echo new > file.txt", path: "file.txt" })).toEqual(
    [],
  )
  expect(nativeEdits("Edit", { path: "file.txt", old_string: "", new_string: "new" })).toEqual([])
})

test("a patch retains Add/Delete/Move order and replays exact renamed-file hunks", () => {
  const patch =
    "*** Begin Patch\n*** Add File: added.txt\n+added\n*** Delete File: removed.txt\n*** Update File: old.txt\n*** Move to: new.txt\n@@\n first\n-old\n+new\n*** End of File\n*** End Patch\n"
  const edits = nativeEdits("functions.apply_patch", { command: patch })
  expect(edits.map(({ path, from, kind }) => ({ path, from, kind }))).toEqual([
    { path: "added.txt", kind: "write", from: undefined },
    { path: "removed.txt", kind: "delete", from: undefined },
    { path: "new.txt", from: "old.txt", kind: "edit" },
  ])
  expect(replayNativeEdit(present(edits[0], "edits[0]"), null)).toBe("added\n")
  expect(replayNativeEdit(present(edits[1], "edits[1]"), "removed\n")).toBeNull()
  expect(replayNativeEdit(present(edits[2], "edits[2]"), "first\nold\n")).toBe("first\nnew\n")
  expect(nativeEdits("patch", patch)).toEqual(edits)
})

test("malformed patch content rejects the complete receipt including earlier valid files", () => {
  for (const tail of ["unexpected text", "*** Move to: other.txt", "@@\n-old\n+new"])
    expect(
      nativeEdits(
        "apply_patch",
        `*** Begin Patch\n*** Add File: one.txt\n+one\n${tail}\n*** End Patch\n`,
      ),
    ).toEqual([])
  expect(nativeEdits("apply_patch", "*** Begin Patch\n*** Add File: one.txt\n+one\n")).toEqual([])
})

test("exact replay refuses absent and ambiguous preimages and respects replace-all", () => {
  const edit: NativeEdit = {
    path: "file.txt",
    kind: "edit",
    replacements: [{ before: "old", after: "new" }],
  }
  expect(replayNativeEdit(edit, null)).toBeUndefined()
  expect(replayNativeEdit(edit, "missing")).toBeUndefined()
  expect(replayNativeEdit(edit, "old old")).toBeUndefined()
  expect(
    replayNativeEdit(
      { ...edit, replacements: [{ before: "old", after: "new", all: true }] },
      "old old",
    ),
  ).toBe("new new")
  expect(replayNativeEdit({ path: "file.txt", kind: "delete" }, null)).toBeUndefined()
  expect(
    replayNativeEdit({ ...edit, replacements: [], hunks: [{ before: [], after: ["new"] }] }, "old"),
  ).toBeUndefined()
})

test("ordered hunks search after the prior hunk and apply after string replacements", () => {
  const edit: NativeEdit = {
    path: "file.txt",
    kind: "edit",
    replacements: [{ before: "original", after: "head" }],
    hunks: [
      { before: ["head"], after: ["one"] },
      { before: ["one"], after: ["two"] },
    ],
  }
  expect(replayNativeEdit(edit, "original\none\ntail\n")).toBe("one\ntwo\ntail\n")
  expect(
    replayNativeEdit(
      { ...edit, replacements: [], hunks: [{ before: ["one"], after: ["two"] }] },
      "one\none\n",
    ),
  ).toBeUndefined()
})
