import { expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { gitObjectId } from "../../src/core/git/object-id.ts"
import { MACOS_LSOF, systemPs } from "../../src/core/system-programs.ts"

test("a content's id is the one git gives it, in both object formats", () => {
  const bytes = new TextEncoder().encode("hello\n")
  expect(gitObjectId("blob", bytes, "sha1")).toBe("ce013625030ba8dba906f756967f9e9ca394464a")
  expect(gitObjectId("blob", bytes, "sha256")).toBe(
    "2cf8d83d9ee29543b34a87727421fdecb7e3f3a183d337639025de576db9ebb4",
  )
  expect(gitObjectId("tree", new Uint8Array(), "sha1")).toBe(
    "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
  )
})

test.skipIf(process.platform === "win32")("the process tools are the system's own", () => {
  const ps = systemPs()
  expect(ps).toStartWith("/")
  expect(existsSync(String(ps))).toBe(true)
  if (process.platform === "darwin") expect(existsSync(MACOS_LSOF)).toBe(true)
})
