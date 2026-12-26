import { expect, test } from "bun:test"
import { mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type AnchoredRoot, pinNativeRoot } from "../../src/core/filesystem/anchored-root.ts"
import {
  closeSourceAnchors,
  registerSourceAnchor,
} from "../../src/core/memory/pilot-source/anchor.ts"
import { readSource, sourceDirectory } from "../../src/core/memory/pilot-source/files.ts"
import { scanPilotSource } from "../../src/core/memory/pilot-source/scan.ts"
import { streamSource } from "../../src/core/memory/pilot-source/snapshot.ts"
import { sourceData } from "../../src/core/memory/pilot-source/types.ts"
import { present } from "../helpers/present.ts"
import { fixture } from "./memory-fixture.ts"

test.skipIf(process.platform !== "darwin" && process.platform !== "linux")(
  "descriptor-bound source reads and listings reject an actual ancestor-to-outside symlink replacement",
  async () => {
    const f = await fixture(),
      selected = join(f.temp, "selected"),
      moved = join(f.temp, "held-selected"),
      outside = join(f.temp, "outside")
    mkdirSync(selected)
    mkdirSync(outside)
    writeFileSync(join(selected, "memory.md"), "authorized-memory")
    writeFileSync(join(outside, "memory.md"), "outside-secret")
    const held = await pinNativeRoot(selected),
      prototype = Object.getPrototypeOf(held) as AnchoredRoot
    held.close()
    const snapshot = prototype.snapshot,
      entries = prototype.entries,
      stream = present(prototype.stream, "prototype.stream")
    let swapped = false
    const scopes: ReturnType<typeof sourceData>[] = []
    const scope = async () => {
      const data = sourceData()
      scopes.push(data)
      await registerSourceAnchor(data, selected)
      return data
    }
    const replace = () => {
      if (!swapped) {
        renameSync(selected, moved)
        symlinkSync(outside, selected, "dir")
        swapped = true
      }
    }
    const restore = () => {
      if (swapped) {
        rmSync(selected)
        renameSync(moved, selected)
        swapped = false
      }
    }
    try {
      prototype.snapshot = function (path, maximum) {
        replace()
        return snapshot.call(this, path, maximum)
      }
      const read = await scope()
      await expect(readSource(read, join(selected, "memory.md"))).rejects.toThrow()
      expect(read.stamps.size).toBe(0)
      expect(read.bytes).toBe(0)
      prototype.snapshot = snapshot
      restore()

      prototype.entries = function (path, maximum) {
        replace()
        return entries.call(this, path, maximum)
      }
      const directory = await scope()
      await expect(sourceDirectory(directory, selected)).rejects.toThrow()
      expect(directory.stamps.size).toBe(0)
      restore()
      await expect(scanPilotSource({ kind: "folder", path: selected })).rejects.toThrow()
      prototype.entries = entries
      restore()

      let consumed = ""
      prototype.stream = async function (path, maximum, consume) {
        replace()
        return await stream.call(this, path, maximum, async (bytes) => {
          consumed += Buffer.from(bytes).toString()
          await consume(bytes)
        })
      }
      const streamed = await scope()
      await expect(streamSource(streamed, join(selected, "memory.md"))).rejects.toThrow()
      expect(streamed.stamps.size).toBe(0)
      expect(consumed).toBe("authorized-memory")
      expect(consumed).not.toContain("outside-secret")
    } finally {
      for (const data of scopes) closeSourceAnchors(data)
      prototype.snapshot = snapshot
      prototype.entries = entries
      prototype.stream = stream
      restore()
    }
  },
)
