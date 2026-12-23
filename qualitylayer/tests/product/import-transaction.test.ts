import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { hasPendingImport, managedPath } from "../../src/core/product/import-files.ts"
import { recoverImportWithinLock } from "../../src/core/product/import-recovery.ts"
import { writeImportTransaction } from "../../src/core/product/import-transaction.ts"

const checksum = (value: string) => createHash("sha256").update(value).digest("hex")
const token = "38a094f3-2165-4c33-87d7-476aa0fce40e"
const journal = (root: string) => join(root, ".qualitylayer", "product-import-transaction.json")

async function withRoot(work: (root: string, product: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "ql-import-transaction-"))
  const product = join(root, ".qualitylayer", "product")
  await mkdir(product, { recursive: true })
  try {
    await work(root, product)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test("managed paths cover the Product and its Design records only", () => {
  for (const path of [
    ".qualitylayer/product/product.json",
    ".qualitylayer/product/research-links.json",
    ".qualitylayer/product/initiatives/ini_1.json",
    ".qualitylayer/product/agent/brief.md",
    ".qualitylayer/artifacts/booking/tokens.json",
    ".qualitylayer/artifacts/booking/screens/scr_1.json",
  ])
    expect(managedPath(path)).toBe(true)
  for (const path of [
    ".qualitylayer/product/other.json",
    ".qualitylayer/product/initiatives/ini_1.json/extra",
    ".qualitylayer/product/initiatives/notes.md",
    ".qualitylayer/product/agent/other.md",
    ".qualitylayer/product/product.json/x",
    ".qualitylayer/artifacts/Booking/tokens.json",
    ".qualitylayer/artifacts/booking/other.json",
    ".qualitylayer/artifacts/booking/notes/scr_1.json",
    ".qualitylayer/artifacts/booking/screens/scr_1.md",
    ".qualitylayer/artifacts/booking/screens/a/b.json",
    ".qualitylayer//product.json",
    "product/product.json",
    ".qualitylayer/other/product.json",
  ])
    expect(managedPath(path)).toBe(false)
})

test("recovery finishes an interrupted removal from its rollback copy", async () => {
  await withRoot(async (root, product) => {
    const text = "# Principles\n"
    await writeFile(join(product, "principles.md"), text)
    await writeFile(join(product, `principles.md.backup-${token}`), text)
    const entry = { path: ".qualitylayer/product/principles.md", before: checksum(text) }
    await writeFile(
      journal(root),
      JSON.stringify({ v: 1, token, entries: [{ ...entry, checksum: null }] }),
    )
    await recoverImportWithinLock(root)
    expect(await readdir(product)).toEqual([])
    expect(await hasPendingImport(root)).toBe(false)
  })
})

test("recovery refuses a removal without its rollback copy", async () => {
  await withRoot(async (root, product) => {
    const text = "# Principles\n"
    await writeFile(join(product, "principles.md"), text)
    const entry = { path: ".qualitylayer/product/principles.md", before: checksum(text) }
    await writeFile(
      journal(root),
      JSON.stringify({ v: 1, token, entries: [{ ...entry, checksum: null }] }),
    )
    await expect(recoverImportWithinLock(root)).rejects.toThrow("rollback copy")
  })
})

test("recovery refuses invalid, duplicate or changed transactions", async () => {
  await withRoot(async (root, product) => {
    const path = ".qualitylayer/product/product.json"
    const cases: [unknown, string][] = [
      [{ v: 2, token, entries: [] }, "invalid"],
      [{ v: 1, token: "nope", entries: [] }, "invalid"],
      [{ v: 1, token, entries: [{ path: "../x", before: null, checksum: null }] }, "invalid"],
      [{ v: 1, token, entries: [{ path, before: "bad", checksum: null }] }, "invalid"],
      [
        {
          v: 1,
          token,
          entries: [
            { path, before: null, checksum: null },
            { path, before: null, checksum: null },
          ],
        },
        "duplicate paths",
      ],
      [{ v: 1, token, entries: [{ path, before: null, checksum: checksum("new") }] }, "changed"],
    ]
    await writeFile(join(product, "product.json"), "live")
    for (const [transaction, message] of cases) {
      await writeFile(journal(root), JSON.stringify(transaction))
      await expect(recoverImportWithinLock(root)).rejects.toThrow(message)
    }
  })
})

test("a write installs every file, and a failed validation leaves the workspace untouched", async () => {
  await withRoot(async (root, product) => {
    await writeFile(join(product, "prd.json"), "old")
    const replacements = new Map<string, string | null>([
      [join(product, "product.json"), "{}"],
      [join(product, "prd.json"), null],
    ])
    await expect(
      writeImportTransaction(root, replacements, async () => {
        throw new Error("stop")
      }),
    ).rejects.toThrow("stop")
    expect((await readdir(product)).sort()).toEqual(["prd.json"])
    await writeImportTransaction(root, replacements)
    expect((await readdir(product)).sort()).toEqual(["product.json"])
    expect(await hasPendingImport(root)).toBe(false)
    await expect(
      writeImportTransaction(root, new Map([[join(product, "other.json"), "x"]])),
    ).rejects.toThrow("Unexpected MakeKit import output")
  })
})
