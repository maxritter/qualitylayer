import { afterEach, expect, test } from "bun:test"
import { mkdir, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { openRegisteredRoot, pinNativeRoot } from "../../src/core/filesystem/anchored-root.ts"
import { archivePath } from "../../src/core/records/contract.ts"
import { writeRecordText } from "../../src/core/records/files.ts"
import { validateRecordOwner } from "../../src/core/records/owner.ts"
import { annotationHome } from "../helpers/annotation-home.ts"

let world: Awaited<ReturnType<typeof annotationHome>>
afterEach(async () => world?.cleanup())

test("registered roots pin before validation, enumerate within a cap and move original inodes exclusively", async () => {
  world = await annotationHome()
  const w = world
  await mkdir(join(w.root, "old"))
  await writeFile(join(w.root, "old", "original.md"), "PRIVATE SOURCE")
  const before = await stat(join(w.root, "old", "original.md"))
  const pinned = await openRegisteredRoot(w.root, async (root) => {
    expect(new TextDecoder().decode(root.read("old/original.md", 100) ?? undefined)).toBe(
      "PRIVATE SOURCE",
    )
  })
  try {
    expect(pinned.entries("old", 1)).toEqual([{ name: "original.md", kind: "file" }])
    expect(pinned.entries("", 20)).toEqual(pinned.entries("", 20))
    expect(() => pinned.entries("old", 0)).toThrow("cap")
    pinned.moveExclusive("old/original.md", "history/original.md")
    expect((await stat(join(w.root, "history", "original.md"))).ino).toBe(before.ino)
    pinned.write("old/original.md", new TextEncoder().encode("NEW SOURCE"), false)
    expect(() => pinned.moveExclusive("old/original.md", "history/original.md")).toThrow()
    expect(new TextDecoder().decode(pinned.read("old/original.md", 100) ?? undefined)).toBe(
      "NEW SOURCE",
    )
    expect(() => pinned.write("../unrelated", new Uint8Array([1]), false)).toThrow("relative")
    expect(() => pinned.removeEmptyDirectory("history")).toThrow()
    pinned.unlinkFile("old/original.md")
    pinned.removeEmptyDirectory("old")
    expect(pinned.entries("old", 10)).toBeNull()
    const contender = await openRegisteredRoot(w.root, async () => {})
    try {
      expect(pinned.tryLock(".qualitylayer/memory-export.lock")).toBe(true)
      expect(contender.tryLock(".qualitylayer/memory-export.lock")).toBe(false)
    } finally {
      contender.close()
    }
  } finally {
    pinned.close()
  }
})

test("root replacement during trusted registration fails before native write capability escapes", async () => {
  world = await annotationHome()
  const w = world
  const retained = `${w.root}.retained`
  if (process.platform === "win32") {
    const pinned = await openRegisteredRoot(w.root, async () => {
      await expect(rename(w.root, retained)).rejects.toMatchObject({
        code: expect.stringMatching(/^(EPERM|EACCES|EBUSY)$/),
      })
    })
    try {
      pinned.assertCurrentRoot()
      pinned.write("owned.txt", new TextEncoder().encode("OWNED"), false)
      expect(await readFile(join(w.root, "owned.txt"), "utf8")).toBe("OWNED")
      await expect(readdir(retained)).rejects.toMatchObject({ code: "ENOENT" })
    } finally {
      pinned.close()
    }
    return
  }
  await expect(
    openRegisteredRoot(w.root, async () => {
      await rename(w.root, retained)
      await mkdir(w.root)
    }),
  ).rejects.toThrow("identity changed")
  expect(await readdir(w.root)).toEqual([])
  await rm(w.root, { recursive: true })
  await rename(retained, w.root)
})

test("the real context seals its home identity before a replacement can receive record bytes", async () => {
  world = await annotationHome()
  const w = world
  await validateRecordOwner(w.ctx, w.owner)
  const retained = `${w.home}.retained`
  await rename(w.home, retained)
  await mkdir(w.home)
  try {
    await expect(writeRecordText(w.ctx, w.owner, "private.json", "PRIVATE")).rejects.toThrow(
      "home identity",
    )
    expect(await readdir(w.home)).toEqual([])
  } finally {
    await rm(w.home, { recursive: true })
    await rename(retained, w.home)
  }
})

test("native snapshots distinguish equal-content objects and recover the original inode after a lost move response", async () => {
  world = await annotationHome()
  const w = world
  await writeFile(join(w.root, "source.txt"), "SAME PRIVATE CONTENT")
  await writeFile(join(w.root, "different.txt"), "SAME PRIVATE CONTENT")
  const pinned = await openRegisteredRoot(w.root, async () => {})
  const original = pinned.snapshot("source.txt", 100)
  const different = pinned.snapshot("different.txt", 100)
  if (!original || !different) throw new Error("Missing real file snapshot")
  expect(original.bytes).toEqual(different.bytes)
  expect(original.identity).not.toBe(different.identity)
  expect(() => pinned.moveExclusive("source.txt", "different.txt", original.version)).toThrow()
  expect(pinned.snapshot("source.txt", 100)?.identity).toBe(original.identity)
  try {
    expect(() => {
      pinned.moveExclusive("source.txt", "history/moved.txt", original.version)
      throw new Error("Lost response after actual native move")
    }).toThrow("actual native move")
  } finally {
    pinned.close()
  }
  const restarted = await openRegisteredRoot(w.root, async () => {})
  try {
    expect(restarted.snapshot("source.txt", 100)).toBeNull()
    const moved = restarted.snapshot("history/moved.txt", 100)
    expect(moved?.identity).toBe(original.identity)
    expect(moved?.bytes).toEqual(original.bytes)
    expect(restarted.snapshot("different.txt", 100)?.identity).toBe(different.identity)
    expect(() => restarted.snapshot("history/moved.txt", 1)).toThrow("oversized")
    expect(() => restarted.snapshot("../outside", 100)).toThrow("relative")
  } finally {
    restarted.close()
  }
})

test("an expected native version refuses late content or inode replacement before creating the target", async () => {
  world = await annotationHome()
  const w = world
  await writeFile(join(w.root, "source.txt"), "ORIGINAL")
  const pinned = await openRegisteredRoot(w.root, async () => {})
  try {
    const before = pinned.snapshot("source.txt", 100)
    if (!before) throw new Error("Missing original native snapshot")
    await writeFile(join(w.root, "source.txt"), "LATE WRITER CONTENT")
    expect(() => pinned.moveExclusive("source.txt", "uncreated/moved.txt", before.version)).toThrow(
      "version changed",
    )
    expect(pinned.entries("uncreated", 10)).toBeNull()
    expect(new TextDecoder().decode(pinned.read("source.txt", 100) ?? undefined)).toBe(
      "LATE WRITER CONTENT",
    )
    const changed = pinned.snapshot("source.txt", 100)
    if (!changed) throw new Error("Missing changed native snapshot")
    await rename(join(w.root, "source.txt"), join(w.root, "retained.txt"))
    await writeFile(join(w.root, "source.txt"), "LATE WRITER CONTENT")
    expect(pinned.snapshot("source.txt", 100)?.identity).not.toBe(changed.identity)
    expect(() =>
      pinned.moveExclusive("source.txt", "uncreated/moved.txt", changed.version),
    ).toThrow("version changed")
    expect(pinned.entries("uncreated", 10)).toBeNull()
    expect(await readFile(join(w.root, "retained.txt"), "utf8")).toBe("LATE WRITER CONTENT")
  } finally {
    pinned.close()
  }
})

test("a pinned write cannot follow an ancestor swapped outside and back", async () => {
  const file = archivePath("assets/private-asset")
  world = await annotationHome()
  const w = world
  const target = join(w.owner.runtimeDir, file)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, "original owner marker")
  const outside = join(w.directory, "unrelated")
  const retained = `${w.owner.runtimeDir}.retained`
  await mkdir(outside)
  const anchored = await pinNativeRoot(w.owner.runtimeDir)
  let swapped = false
  try {
    try {
      await rename(w.owner.runtimeDir, retained)
      swapped = true
    } catch (cause) {
      // A future qualified Windows adapter may refuse rename; this does not qualify reparse safety.
      if (process.platform !== "win32") throw cause
      expect(["EPERM", "EACCES", "EBUSY"]).toContain(String((cause as NodeJS.ErrnoException).code))
    }
    if (swapped) await symlink(outside, w.owner.runtimeDir, "dir")
    anchored.write(file, new TextEncoder().encode("PRIVATE NEW MARKER"), true)
  } finally {
    if (swapped) {
      await rm(w.owner.runtimeDir)
      await rename(retained, w.owner.runtimeDir)
    }
    anchored.close()
  }
  expect(await readdir(outside)).toEqual([])
  expect(await readFile(target, "utf8")).toBe("PRIVATE NEW MARKER")
  if (process.platform !== "win32") expect((await stat(target)).mode & 0o777).toBe(0o600)
})

test("a swapped owner refuses a record write outside the owner", async () => {
  world = await annotationHome()
  const w = world
  await validateRecordOwner(w.ctx, w.owner)
  const outside = join(w.directory, "unrelated")
  const retained = `${w.owner.runtimeDir}.retained`
  await mkdir(outside)
  await rename(w.owner.runtimeDir, retained)
  await symlink(outside, w.owner.runtimeDir, "dir")
  try {
    await expect(
      writeRecordText(w.ctx, w.owner, "annotation-migration.json", "PRIVATE"),
    ).rejects.toThrow()
    expect(await readdir(outside)).toEqual([])
  } finally {
    await rm(w.owner.runtimeDir)
    await rename(retained, w.owner.runtimeDir)
  }
})

test("a pinned read never reads an unrelated replacement directory and read-only lookup creates nothing", async () => {
  world = await annotationHome()
  const w = world
  await writeFile(join(w.owner.runtimeDir, "source.json"), "OWNED RECORD")
  const outside = join(w.directory, "unrelated")
  const retained = `${w.owner.runtimeDir}.retained`
  await mkdir(outside)
  await writeFile(join(outside, "source.json"), "UNRELATED HOME CONTENT")
  const anchored = await pinNativeRoot(w.owner.runtimeDir)
  let swapped = false
  try {
    try {
      await rename(w.owner.runtimeDir, retained)
      swapped = true
    } catch (cause) {
      if (process.platform !== "win32") throw cause
      expect(["EPERM", "EACCES", "EBUSY"]).toContain(String((cause as NodeJS.ErrnoException).code))
    }
    if (swapped) await symlink(outside, w.owner.runtimeDir, "dir")
    expect(new TextDecoder().decode(anchored.read("source.json", 100) ?? undefined)).toBe(
      "OWNED RECORD",
    )
    expect(() => anchored.read("source.json", 1)).toThrow()
  } finally {
    if (swapped) {
      await rm(w.owner.runtimeDir)
      await rename(retained, w.owner.runtimeDir)
    }
    expect(anchored.read("missing/child.json", 100)).toBeNull()
    anchored.close()
  }
  expect(await readFile(join(outside, "source.json"), "utf8")).toBe("UNRELATED HOME CONTENT")
  expect(await readdir(w.owner.runtimeDir)).toEqual(["source.json"])
})
