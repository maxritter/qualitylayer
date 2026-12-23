// The changes of a large build stay quick to read: files are diffed one by one and kept, a name
// with other than plain ASCII is no reason to diff everything at once, binary files are counted
// without their bytes, and the preview stops reading once it has what it shows.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"
import { join } from "node:path"
import { changedPaths, changes, fileDiff } from "../../src/core/git/changes.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
beforeEach(async () => {
  repo = await tmpRepo()
})
afterEach(() => repo.cleanup())

/** A real context whose git calls are written down. */
function recording(): { ctx: Ctx; calls: string[][]; outBytes: number[] } {
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const calls: string[][] = []
  const outBytes: number[] = []
  const run = ctx.git.run
  ctx.git.run = async (cwd, args) => {
    calls.push(args)
    const result = await run(cwd, args)
    outBytes.push(result.stdout.length)
    return result
  }
  return { ctx, calls, outBytes }
}

/** A diff of file content, as either command the reader asks it with. */
const isDiff = (args: string[]) => args[0] === "diff" || args[0] === "diff-index"

const wholeDiff = (base: string) =>
  Promise.all([
    repo.git(["diff", "--no-ext-diff", "--binary", base, "--", ".", ":(exclude)docs/plans"]),
    repo.git(["diff", "--no-ext-diff", "--binary", base, "--", "docs/plans"]),
  ])

test("file-name projection never runs a text conversion driver", async () => {
  const base = await repo.git(["rev-parse", "HEAD"])
  const log = join(repo.root, "driver.log")
  const driver = join(repo.root, "driver.sh")
  await Bun.write(driver, `#!/bin/sh\necho called >> '${log}'\ntr -d '\\000' < "$1"\n`)
  await repo.git(["config", "diff.names.textconv", `sh ${driver}`])
  await Bun.write(join(repo.repo, ".gitattributes"), "*.asset diff=names\n")
  await Bun.write(join(repo.repo, "picture.asset"), "binary\0bytes\n")
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "add a driver-backed file"])
  const { ctx } = recording()
  const result = await changedPaths(ctx, repo.repo, base)
  expect(result).toContain("picture.asset")
  expect(await Bun.file(log).exists()).toBe(false)
})

test("proof paths include both sides of a rename without requesting similarity detection", async () => {
  await Bun.write(join(repo.repo, "src", "before.ts"), "export const value = 1\n")
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "add original"])
  const base = await repo.git(["rev-parse", "HEAD"])
  await repo.git(["mv", "src/before.ts", "src/after.ts"])
  const { ctx, calls } = recording()
  expect(await changedPaths(ctx, repo.repo, base)).toEqual(["src/after.ts", "src/before.ts"])
  expect(calls.find((args) => args[0] === "diff" && args.includes("--name-only"))).toContain(
    "--no-renames",
  )
  const review = await changes(ctx, repo.repo, base)
  expect(review.files.find((file) => file.path === "src/after.ts")?.from).toBe("src/before.ts")
})

test("oversized textconv patches are counted and previewed once per request without global retention", async () => {
  const base = await repo.git(["rev-parse", "HEAD"])
  const reads = join(repo.root, "textconv-reads.log")
  await Bun.write(reads, "")
  const driver = fakeExecutable(
    repo.root,
    "textconv",
    `
    import { appendFileSync, readFileSync } from "node:fs";
    appendFileSync(${JSON.stringify(reads)}, "read\\n");
    process.stdout.write(readFileSync(process.argv[2], "utf8").replaceAll("\\0", ""));
  `,
  )
  await repo.git(["config", "diff.fixture.textconv", driver])
  await Bun.write(join(repo.repo, ".gitattributes"), "*.asset diff=fixture\n")
  for (const name of ["a", "b"])
    await Bun.write(
      join(repo.repo, `${name}.asset`),
      Array.from({ length: 60_000 }, (_, n) => `export const value${n} = "${name}"\0\n`).join(""),
    )
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "large textconv files"])
  const { ctx } = recording()
  const readCount = async () => (await Bun.file(reads).text()).split("\n").filter(Boolean).length
  const first = await changes(ctx, repo.repo, base, { withDiff: true })
  expect(await readCount()).toBe(2)
  expect(
    first.files.filter((file) => file.path.endsWith(".asset")).map((file) => file.additions),
  ).toEqual([60_000, 60_000])
  expect(first.truncated).toBe(true)
  expect(first.diff).toEndWith("\n… diff truncated …\n")
  const second = await changes(ctx, repo.repo, base, { withDiff: true })
  expect(await readCount()).toBe(4)
  expect(second.diff).toBe(first.diff)
  const full = await fileDiff(ctx, repo.repo, base, "b.asset")
  expect(full.ok && full.data).toContain('export const value59999 = "b"')
  expect(full.ok && full.data).not.toContain("diff truncated")
  await Bun.write(join(repo.repo, "a.asset"), "export const replacement = true\0\n")
  const changed = await changes(ctx, repo.repo, base, { withDiff: true })
  expect(changed.files.find((file) => file.path === "a.asset")?.additions).toBe(1)
  expect(changed.diff).toContain("export const replacement = true")
  expect(changed.revision).not.toBe(first.revision)
})

test("names with umlauts are diffed file by file, and the preview is the diff git writes", async () => {
  const base = await repo.git(["rev-parse", "HEAD"])
  await Bun.write(join(repo.repo, "artifacts", "Länder-Tickets.html"), "<p>Länder</p>\n")
  await Bun.write(join(repo.repo, "src", "zuverlässig.ts"), "export const ok = true\n")
  await Bun.write(join(repo.repo, "src", "plain.ts"), "export const plain = 1\n")
  await Bun.write(join(repo.repo, "docs", "plans", "t", "01-discuss.md"), "# Frame\n")
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "build"])

  const { ctx, calls } = recording()
  const result = await changes(ctx, repo.repo, base, { withDiff: true })
  const [code, plan] = await wholeDiff(base)
  // repo.git trims its output; the preview keeps git's last newline.
  expect(result.diff.trimEnd()).toBe(`${code}\n${plan}`.trimEnd())
  expect(result.truncated).toBe(false)
  const umlaut = result.files.find((f) => f.path.includes("nder-Tickets"))
  expect(umlaut).toMatchObject({ status: "A", additions: 1 })
  // No git was asked for the whole tree at once: every diff names its files.
  const whole = calls.filter((a) => isDiff(a) && a.includes("--binary") && a.includes("."))
  expect(whole).toEqual([])

  // Read again with nothing changed: no file is diffed a second time.
  calls.length = 0
  await changes(ctx, repo.repo, base, { withDiff: true })
  expect(calls.filter((a) => isDiff(a) && a.some((x) => x.startsWith(":(literal)")))).toEqual([])
})

test("a change of many large binary files is not read whole for its preview", async () => {
  const base = await repo.git(["rev-parse", "HEAD"])
  await Bun.write(join(repo.repo, "src", "app.ts"), "export const app = 1\n")
  // 40 MB of screenshots: git's --binary patch for them is over 50 MB.
  for (let i = 0; i < 40; i++)
    await Bun.write(
      join(repo.repo, "docs", "plans", "t", "evidence", `shot-${i}.png`),
      randomBytes(1_000_000),
    )
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "build"])

  const { ctx, outBytes } = recording()
  const result = await changes(ctx, repo.repo, base, { withDiff: true })
  expect(result.truncated).toBe(true)
  expect(result.diff.startsWith("diff --git a/src/app.ts b/src/app.ts")).toBe(true)
  // The pictures count as binary, without their bytes being read into a patch.
  expect(result.files.find((f) => f.path.endsWith("shot-0.png"))).toMatchObject({
    additions: 0,
    deletions: 0,
  })
  // Everything git wrote for this read: a few windows of the preview, far from the whole change.
  const read = outBytes.reduce((sum, n) => sum + n, 0)
  expect(read).toBeLessThan(20_000_000)
})

test("binary bytes emitted by a textconv driver count no lines and never reach the preview or file drawer", async () => {
  const base = await repo.git(["rev-parse", "HEAD"])
  await Bun.write(join(repo.repo, ".gitattributes"), "*.asset diff=raw\n")
  await repo.git(["config", "diff.raw.textconv", "cat"])
  await Bun.write(join(repo.repo, "sound.asset"), "audio\0bytes\n+not a source line\n")
  await Bun.write(join(repo.repo, "src", "text.ts"), "export const ok = true\n")
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "add binary and source"])
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const result = await changes(ctx, repo.repo, base, { withDiff: true })
  expect(result.files.find((f) => f.path === "sound.asset")).toMatchObject({
    additions: 0,
    deletions: 0,
  })
  expect(result.files.find((f) => f.path === "src/text.ts")?.additions).toBe(1)
  expect(result.diff).toContain("Binary files /dev/null and b/sound.asset differ")
  expect(result.diff).not.toContain("\0")
  const selected = await fileDiff(ctx, repo.repo, base, "sound.asset")
  expect(selected.ok && selected.data).toContain("Binary files")
  expect(selected.ok && selected.data).not.toContain("audio\0bytes")

  // Deleting the same encrypted-media case must not produce fake removed source lines either.
  const head = await repo.git(["rev-parse", "HEAD"])
  await repo.git(["rm", "sound.asset"])
  const removed = await changes(ctx, repo.repo, head, { withDiff: true })
  expect(removed.files.find((f) => f.path === "sound.asset")).toMatchObject({
    status: "D",
    additions: 0,
    deletions: 0,
  })
  expect(removed.diff).toContain("Binary files a/sound.asset and /dev/null differ")
  expect(removed.diff).not.toContain("\0")
})

test("a rename in a large textconv change is diffed by its two paths, never as one whole diff", async () => {
  await Bun.write(join(repo.repo, "scripts", "check.sh"), "#!/bin/sh\necho one\necho two\n")
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "a script"])
  const base = await repo.git(["rev-parse", "HEAD"])
  const reads = join(repo.root, "textconv-reads.log")
  await Bun.write(reads, "")
  const driver = fakeExecutable(
    repo.root,
    "textconv",
    `
    import { appendFileSync, readFileSync } from "node:fs";
    appendFileSync(${JSON.stringify(reads)}, "read\\n");
    const text = readFileSync(process.argv[2], "utf8");
    process.stdout.write(text.startsWith("value") ? text.replaceAll("\\0", "") : text);
  `,
  )
  await repo.git(["config", "diff.fixture.textconv", driver])
  await Bun.write(join(repo.repo, ".gitattributes"), "*.asset diff=fixture\n*.png diff=fixture\n")
  for (let n = 0; n < 30; n++)
    await Bun.write(join(repo.repo, "data", `f${n}.asset`), `value ${n}\0\n`.repeat(200))
  // Pictures behind the driver are never decrypted only to be counted.
  await Bun.write(join(repo.repo, "data", "shot.png.asset"), "png\0bytes\n")
  await Bun.write(join(repo.repo, "data", "shot.png"), "\x89PNG\0\0bytes")
  await repo.git(["rm", "--quiet", "scripts/check.sh"])
  await Bun.write(join(repo.repo, "tools", "check.sh"), "#!/bin/sh\necho one\necho two\necho 3\n")
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "data and a moved script"])
  const { ctx, calls } = recording()
  const result = await changes(ctx, repo.repo, base, { withDiff: true })
  const whole = calls.filter(
    (args) => isDiff(args) && args.includes("--binary") && args.includes("."),
  )
  expect(whole).toEqual([])
  expect(calls.some((args) => args.includes(":(literal)scripts/check.sh"))).toBe(true)
  expect(result.diff).toContain("rename to tools/check.sh")
  expect(result.diff).toContain("+echo 3")
  expect(result.truncated).toBe(false)
  expect(result.files.find((f) => f.path === "data/f3.asset")?.additions).toBe(200)
  expect(result.files.find((f) => f.path === "tools/check.sh")?.from).toBe("scripts/check.sh")
  expect(result.files.find((f) => f.path === "data/shot.png")).toMatchObject({
    additions: 0,
    deletions: 0,
  })
  // Counting diffs every text file through the driver; the picture behind it never.
  const counted = calls.filter((args) => args.includes("--full-index")).flat()
  expect(counted).toContain(":(literal)data/f3.asset")
  expect(counted).not.toContain(":(literal)data/shot.png")
})
