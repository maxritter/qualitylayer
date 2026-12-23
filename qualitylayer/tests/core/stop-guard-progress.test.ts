// The Stop hook has 10 s, so what it reads of a changed tree is bounded, whatever lies in it.

import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { hashChangedFiles } from "../../src/core/run/stop-guard-progress.ts"

const MB = 1024 * 1024

test("a few thousand changed files are read up to a bound; the rest counts by size and time", () => {
  const dir = mkdtempSync(join(tmpdir(), "ql-progress-"))
  try {
    const hash = (paths: string[]) => {
      const digest = createHash("sha256")
      const read: string[] = []
      hashChangedFiles(paths, digest, (path) => {
        read.push(path)
        return readFileSync(path)
      })
      return { digest: digest.digest("hex"), read: read.length }
    }
    const many = Array.from({ length: 3000 }, (_, n) => join(dir, `data-${n}.csv`))
    for (const path of many) writeFileSync(path, "1\n")
    const before = hash(many)
    expect(before.read).toBe(200)
    expect(hash(many).digest).toBe(before.digest)
    // A file past the bound still counts.
    writeFileSync(many[2500] as string, "1\n2\n")
    const grown = hash(many)
    expect(grown.digest).not.toBe(before.digest)
    expect(grown.read).toBe(200)

    const large = Array.from({ length: 6 }, (_, n) => join(dir, `large-${n}.bin`))
    for (const path of large) {
      writeFileSync(path, "")
      truncateSync(path, 5 * MB)
    }
    // Three of 5 MB fit into 16 MB; a small one after them still does.
    expect(hash([...large, many[0] as string]).read).toBe(4)
    expect(hash([dir, join(dir, "missing")]).read).toBe(0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
