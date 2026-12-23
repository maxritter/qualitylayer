import { expect, test } from "bun:test"
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { realCtx } from "../../src/ctx.ts"

test("bounded regular reads refuse links, directories, excess bytes and named pipes", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-regular-read-"))
  try {
    const ctx = realCtx({
      cwd: root,
      env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer") },
    })
    const read = ctx.fs.readRegularFile
    if (!read) throw new Error("Missing safe regular reader")
    const file = join(root, "receipt.json")
    await writeFile(file, "exact bytes")
    expect(Buffer.from(await read(file, 11)).toString()).toBe("exact bytes")
    await expect(read(file, 10)).rejects.toThrow()
    await expect(read(root, 100)).rejects.toThrow()
    await expect(read(file, -1)).rejects.toThrow()
    if (process.platform !== "win32") {
      const link = join(root, "link.json")
      await symlink(file, link)
      await expect(read(link, 100)).rejects.toThrow()
      const fifo = join(root, "pipe.json")
      const made = Bun.spawnSync(["mkfifo", fifo])
      expect(made.exitCode).toBe(0)
      await expect(read(fifo, 100)).rejects.toThrow()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("Git source reads preserve an initial UTF-8 BOM for byte-bound source witnesses", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-git-bytes-"))
  try {
    const ctx = realCtx({
      cwd: root,
      env: {
        HOME: root,
        QUALITYLAYER_HOME: join(root, ".qualitylayer"),
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      },
    })
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("HEAD")])
    await writeFile(join(root, "source.txt"), bytes)
    for (const args of [
      ["init", "-q"],
      ["add", "source.txt"],
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        "source",
      ],
    ])
      expect((await ctx.git.run(root, args)).code).toBe(0)
    const source = await ctx.git.run(root, ["cat-file", "--filters", "HEAD:source.txt"])
    expect(source.code).toBe(0)
    expect(Buffer.from(source.stdout)).toEqual(bytes)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
